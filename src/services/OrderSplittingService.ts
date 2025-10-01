import { EventEmitter } from 'events';
import { BinanceService } from './BinanceService';
import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';
import {
  Order,
  SubOrder,
  OrderStatus,
  OrderSide,
  OrderType,
  TradingConfig,
  User,
  OrderBook,
  Ticker
} from '@/types';
import { logger } from '../utils/logger';
import Big from 'big.js';

/**
 * 订单拆分服务类
 * 负责将大订单拆分成多个小订单，并管理执行逻辑
 */
export class OrderSplittingService extends EventEmitter {
  private binanceService: BinanceService;
  private redisService: RedisService;
  private databaseService: DatabaseService;
  private user: User;
  private isRunning: boolean = false;
  private processingOrders: Map<string, Order> = new Map();
  private subOrderTimers: Map<string, NodeJS.Timeout> = new Map();

  constructor(user: User) {
    super();
    this.user = user;
    this.binanceService = new BinanceService(user.apiKey, user.apiSecret);
    this.redisService = new RedisService();
    this.databaseService = new DatabaseService();
  }

  /**
   * 启动订单拆分服务
   */
  async start(): Promise<boolean> {
    try {
      logger.info('启动订单拆分服务');
      
      // 初始化服务
      await this.binanceService.initialize();
      await this.redisService.connect();
      await this.databaseService.connect();
      
      this.isRunning = true;
      
      // 恢复未完成的订单
      await this.recoverPendingOrders();
      
      logger.info('订单拆分服务启动成功');
      return true;
    } catch (error) {
      logger.error('订单拆分服务启动失败', error);
      return false;
    }
  }

  /**
   * 停止订单拆分服务
   */
  async stop(): Promise<void> {
    try {
      this.isRunning = false;
      
      // 清理所有定时器
      this.subOrderTimers.forEach(timer => clearTimeout(timer));
      this.subOrderTimers.clear();
      
      // 保存处理中的订单状态
      await this.savePendingOrders();
      
      logger.info('订单拆分服务已停止');
    } catch (error) {
      logger.error('停止订单拆分服务失败', error);
    }
  }

  /**
   * 拆分订单
   */
  async splitOrder(
    order: Order,
    config: TradingConfig
  ): Promise<{
    success: boolean;
    message: string;
    subOrders?: SubOrder[];
  }> {
    try {
      logger.info('开始拆分订单', {
        orderId: order.id,
        symbol: order.symbol,
        totalValue: order.totalValue,
        splitCount: order.splitCount
      });

      // 获取当前市场价格
      const ticker = await this.binanceService.getTicker(order.symbol);
      if (!ticker) {
        return { success: false, message: '无法获取市场价格' };
      }

      // 计算子订单参数
      const subOrderParams = this.calculateSubOrderParams(
        order,
        ticker,
        config
      );

      // 创建子订单
      const subOrders: SubOrder[] = [];
      for (let i = 0; i < subOrderParams.length; i++) {
        const params = subOrderParams[i];
        const subOrder: SubOrder = {
          id: `${order.id}_${i + 1}`,
          parentOrderId: order.id,
          exchangeOrderId: '',
          quantity: params.quantity,
          price: params.price,
          status: 'pending',
          submittedAt: null,
          filledAt: null,
          cancelledAt: null
        };
        
        subOrders.push(subOrder);
      }

      // 保存子订单到数据库
      await this.saveSubOrders(order.id, subOrders);
      
      // 添加到处理队列
      this.processingOrders.set(order.id, order);
      
      // 开始执行子订单
      this.executeSubOrders(order, subOrders, config);
      
      return {
        success: true,
        message: '订单拆分成功',
        subOrders
      };
    } catch (error) {
      logger.error('订单拆分失败', { orderId: order.id, error });
      return {
        success: false,
        message: `订单拆分失败: ${error.message}`
      };
    }
  }

  /**
   * 计算子订单参数
   */
  private calculateSubOrderParams(
    order: Order,
    ticker: Ticker,
    config: TradingConfig
  ): Array<{ quantity: number; price?: number }> {
    const params: Array<{ quantity: number; price?: number }> = [];
    const totalValue = new Big(order.totalValue);
    const splitCount = order.splitCount || 1;
    const currentPrice = new Big(ticker.price);
    
    // 计算每个子订单的价值
    const valuePerOrder = totalValue.div(splitCount);
    
    for (let i = 0; i < splitCount; i++) {
      if (order.type === 'market') {
        // 市价单：直接按价值计算数量
        const quantity = valuePerOrder.div(currentPrice).toNumber();
        params.push({ quantity });
      } else {
        // 限价单：需要计算合适的价格
        const priceOffset = this.calculatePriceOffset(i, splitCount, order.side);
        const price = currentPrice.mul(new Big(1).plus(priceOffset)).toNumber();
        const quantity = valuePerOrder.div(price).toNumber();
        
        params.push({ quantity, price });
      }
    }
    
    return params;
  }

  /**
   * 计算价格偏移
   */
  private calculatePriceOffset(index: number, total: number, side: OrderSide): number {
    // 基础偏移量（0.1%）
    const baseOffset = 0.001;
    
    if (side === 'buy') {
      // 买单：价格递减（更容易成交）
      return -baseOffset * (index + 1) / total;
    } else {
      // 卖单：价格递增（更容易成交）
      return baseOffset * (index + 1) / total;
    }
  }

  /**
   * 执行子订单
   */
  private async executeSubOrders(
    order: Order,
    subOrders: SubOrder[],
    config: TradingConfig
  ): Promise<void> {
    try {
      const intervalMs = config.orderIntervalSeconds * 1000;
      
      for (let i = 0; i < subOrders.length; i++) {
        const subOrder = subOrders[i];
        
        // 设置延迟执行
        const delay = i * intervalMs;
        const timer = setTimeout(async () => {
          await this.submitSubOrder(order, subOrder);
        }, delay);
        
        this.subOrderTimers.set(subOrder.id, timer);
      }
    } catch (error) {
      logger.error('执行子订单失败', { orderId: order.id, error });
    }
  }

  /**
   * 提交子订单
   */
  private async submitSubOrder(order: Order, subOrder: SubOrder): Promise<void> {
    try {
      logger.info('提交子订单', {
        orderId: order.id,
        subOrderId: subOrder.id,
        quantity: subOrder.quantity,
        price: subOrder.price
      });

      // 提交到交易所
      const result = await this.binanceService.createOrder({
        symbol: order.symbol,
        side: order.side,
        type: order.type as OrderType,
        quantity: subOrder.quantity,
        price: subOrder.price
      });

      if (result.success && result.data) {
        // 更新子订单状态
        subOrder.exchangeOrderId = result.data.id;
        subOrder.status = 'submitted';
        subOrder.submittedAt = new Date();
        
        await this.updateSubOrder(subOrder);
        
        // 设置自动撤单定时器（10秒）
        this.setAutoCancelTimer(order, subOrder);
        
        this.emit('subOrderSubmitted', {
          order,
          subOrder,
          exchangeOrderId: result.data.id
        });
        
        logger.info('子订单提交成功', {
          subOrderId: subOrder.id,
          exchangeOrderId: result.data.id
        });
      } else {
        // 提交失败
        subOrder.status = 'failed';
        await this.updateSubOrder(subOrder);
        
        logger.error('子订单提交失败', {
          subOrderId: subOrder.id,
          error: result.message
        });
      }
    } catch (error) {
      logger.error('提交子订单异常', {
        subOrderId: subOrder.id,
        error
      });
      
      subOrder.status = 'failed';
      await this.updateSubOrder(subOrder);
    }
  }

  /**
   * 设置自动撤单定时器
   */
  private setAutoCancelTimer(order: Order, subOrder: SubOrder): void {
    const timer = setTimeout(async () => {
      await this.handleAutoCancelSubOrder(order, subOrder);
    }, 10000); // 10秒后自动撤单
    
    this.subOrderTimers.set(`cancel_${subOrder.id}`, timer);
  }

  /**
   * 处理自动撤单
   */
  private async handleAutoCancelSubOrder(order: Order, subOrder: SubOrder): Promise<void> {
    try {
      // 检查订单状态
      if (subOrder.status === 'filled' || subOrder.status === 'cancelled') {
        return;
      }

      // 获取订单最新状态
      const orderStatus = await this.binanceService.getOrderStatus(
        order.symbol,
        subOrder.exchangeOrderId
      );

      if (orderStatus && orderStatus.status === 'FILLED') {
        // 订单已成交
        subOrder.status = 'filled';
        subOrder.filledAt = new Date();
        await this.updateSubOrder(subOrder);
        
        this.emit('subOrderFilled', { order, subOrder });
        return;
      }

      // 撤销订单
      const cancelResult = await this.binanceService.cancelOrder(
        order.symbol,
        subOrder.exchangeOrderId
      );

      if (cancelResult.success) {
        subOrder.status = 'cancelled';
        subOrder.cancelledAt = new Date();
        await this.updateSubOrder(subOrder);
        
        // 重新下单（价格调整）
        await this.resubmitSubOrder(order, subOrder);
        
        this.emit('subOrderCancelled', { order, subOrder });
        
        logger.info('子订单自动撤单成功', {
          subOrderId: subOrder.id,
          exchangeOrderId: subOrder.exchangeOrderId
        });
      } else {
        logger.error('子订单自动撤单失败', {
          subOrderId: subOrder.id,
          error: cancelResult.message
        });
      }
    } catch (error) {
      logger.error('处理自动撤单异常', {
        subOrderId: subOrder.id,
        error
      });
    }
  }

  /**
   * 重新提交子订单
   */
  private async resubmitSubOrder(order: Order, cancelledSubOrder: SubOrder): Promise<void> {
    try {
      // 获取最新市场价格
      const ticker = await this.binanceService.getTicker(order.symbol);
      if (!ticker) {
        logger.error('无法获取市场价格，跳过重新下单');
        return;
      }

      // 调整价格（更激进的价格以提高成交率）
      const currentPrice = new Big(ticker.price);
      let newPrice: number;
      
      if (order.side === 'buy') {
        // 买单：提高价格
        newPrice = currentPrice.mul(1.002).toNumber(); // 提高0.2%
      } else {
        // 卖单：降低价格
        newPrice = currentPrice.mul(0.998).toNumber(); // 降低0.2%
      }

      // 创建新的子订单
      const newSubOrder: SubOrder = {
        id: `${cancelledSubOrder.id}_retry`,
        parentOrderId: order.id,
        exchangeOrderId: '',
        quantity: cancelledSubOrder.quantity,
        price: newPrice,
        status: 'pending',
        submittedAt: null,
        filledAt: null,
        cancelledAt: null
      };

      // 提交新订单
      await this.submitSubOrder(order, newSubOrder);
      
      logger.info('子订单重新提交', {
        originalSubOrderId: cancelledSubOrder.id,
        newSubOrderId: newSubOrder.id,
        newPrice
      });
    } catch (error) {
      logger.error('重新提交子订单失败', {
        subOrderId: cancelledSubOrder.id,
        error
      });
    }
  }

  /**
   * 保存子订单
   */
  private async saveSubOrders(orderId: string, subOrders: SubOrder[]): Promise<void> {
    try {
      const query = `
        INSERT INTO sub_orders (
          id, parent_order_id, exchange_order_id, quantity, price, status,
          submitted_at, filled_at, cancelled_at, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
      `;
      
      for (const subOrder of subOrders) {
        await this.databaseService.query(query, [
          subOrder.id,
          subOrder.parentOrderId,
          subOrder.exchangeOrderId,
          subOrder.quantity,
          subOrder.price,
          subOrder.status,
          subOrder.submittedAt,
          subOrder.filledAt,
          subOrder.cancelledAt
        ]);
      }
    } catch (error) {
      logger.error('保存子订单失败', { orderId, error });
      throw error;
    }
  }

  /**
   * 更新子订单
   */
  private async updateSubOrder(subOrder: SubOrder): Promise<void> {
    try {
      const query = `
        UPDATE sub_orders SET
          exchange_order_id = $1,
          status = $2,
          submitted_at = $3,
          filled_at = $4,
          cancelled_at = $5,
          updated_at = NOW()
        WHERE id = $6
      `;
      
      await this.databaseService.query(query, [
        subOrder.exchangeOrderId,
        subOrder.status,
        subOrder.submittedAt,
        subOrder.filledAt,
        subOrder.cancelledAt,
        subOrder.id
      ]);
    } catch (error) {
      logger.error('更新子订单失败', { subOrderId: subOrder.id, error });
      throw error;
    }
  }

  /**
   * 恢复未完成的订单
   */
  private async recoverPendingOrders(): Promise<void> {
    try {
      // 从数据库获取未完成的订单
      const query = `
        SELECT * FROM orders 
        WHERE user_id = $1 AND status IN ('pending', 'processing')
        ORDER BY created_at DESC
      `;
      
      const result = await this.databaseService.query(query, [this.user.id]);
      
      for (const row of result.rows) {
        const order: Order = {
          id: row.id,
          userId: row.user_id,
          symbol: row.symbol,
          side: row.side,
          type: row.type,
          totalValue: parseFloat(row.total_value),
          splitCount: row.split_count,
          status: row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        };
        
        this.processingOrders.set(order.id, order);
      }
      
      logger.info('恢复未完成订单', {
        count: result.rows.length
      });
    } catch (error) {
      logger.error('恢复未完成订单失败', error);
    }
  }

  /**
   * 保存处理中的订单状态
   */
  private async savePendingOrders(): Promise<void> {
    try {
      const orders = Array.from(this.processingOrders.values());
      
      for (const order of orders) {
        await this.redisService.set(
          `pending_order:${order.id}`,
          JSON.stringify(order),
          3600 // 1小时过期
        );
      }
      
      logger.info('保存处理中订单状态', {
        count: orders.length
      });
    } catch (error) {
      logger.error('保存处理中订单状态失败', error);
    }
  }

  /**
   * 获取订单状态
   */
  async getOrderStatus(orderId: string): Promise<Order | null> {
    try {
      const query = `
        SELECT o.*, 
               json_agg(
                 json_build_object(
                   'id', so.id,
                   'exchangeOrderId', so.exchange_order_id,
                   'quantity', so.quantity,
                   'price', so.price,
                   'status', so.status,
                   'submittedAt', so.submitted_at,
                   'filledAt', so.filled_at,
                   'cancelledAt', so.cancelled_at
                 )
               ) as sub_orders
        FROM orders o
        LEFT JOIN sub_orders so ON o.id = so.parent_order_id
        WHERE o.id = $1 AND o.user_id = $2
        GROUP BY o.id
      `;
      
      const result = await this.databaseService.query(query, [orderId, this.user.id]);
      
      if (result.rows.length === 0) {
        return null;
      }
      
      const row = result.rows[0];
      return {
        id: row.id,
        userId: row.user_id,
        symbol: row.symbol,
        side: row.side,
        type: row.type,
        totalValue: parseFloat(row.total_value),
        splitCount: row.split_count,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        subOrders: row.sub_orders.filter((so: any) => so.id !== null)
      };
    } catch (error) {
      logger.error('获取订单状态失败', { orderId, error });
      return null;
    }
  }

  /**
   * 取消订单
   */
  async cancelOrder(orderId: string): Promise<{ success: boolean; message: string }> {
    try {
      const order = this.processingOrders.get(orderId);
      if (!order) {
        return { success: false, message: '订单不存在或已完成' };
      }

      // 获取所有子订单
      const orderStatus = await this.getOrderStatus(orderId);
      if (!orderStatus || !orderStatus.subOrders) {
        return { success: false, message: '无法获取订单详情' };
      }

      // 取消所有活跃的子订单
      let cancelledCount = 0;
      for (const subOrder of orderStatus.subOrders) {
        if (subOrder.status === 'submitted' && subOrder.exchangeOrderId) {
          const cancelResult = await this.binanceService.cancelOrder(
            order.symbol,
            subOrder.exchangeOrderId
          );
          
          if (cancelResult.success) {
            subOrder.status = 'cancelled';
            subOrder.cancelledAt = new Date();
            await this.updateSubOrder(subOrder);
            cancelledCount++;
          }
        }
      }

      // 更新主订单状态
      await this.databaseService.query(
        'UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2',
        ['cancelled', orderId]
      );

      // 清理定时器和处理队列
      this.clearOrderTimers(orderId);
      this.processingOrders.delete(orderId);

      return {
        success: true,
        message: `订单已取消，共取消 ${cancelledCount} 个子订单`
      };
    } catch (error) {
      logger.error('取消订单失败', { orderId, error });
      return {
        success: false,
        message: `取消订单失败: ${error.message}`
      };
    }
  }

  /**
   * 清理订单相关的定时器
   */
  private clearOrderTimers(orderId: string): void {
    const timersToRemove: string[] = [];
    
    this.subOrderTimers.forEach((timer, key) => {
      if (key.includes(orderId)) {
        clearTimeout(timer);
        timersToRemove.push(key);
      }
    });
    
    timersToRemove.forEach(key => {
      this.subOrderTimers.delete(key);
    });
  }

  /**
   * 获取服务状态
   */
  getStatus(): {
    isRunning: boolean;
    processingOrdersCount: number;
    activeTimersCount: number;
  } {
    return {
      isRunning: this.isRunning,
      processingOrdersCount: this.processingOrders.size,
      activeTimersCount: this.subOrderTimers.size
    };
  }
}

export default OrderSplittingService;