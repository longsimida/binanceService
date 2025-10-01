import { BinanceService } from './BinanceService';
import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';
import {
  Order,
  OrderSide,
  OrderType,
  TimeInForce,
  PositionSide
} from '../types/trading';

interface SplitOrderConfig {
  symbol: string;
  side: OrderSide;
  totalAmount: number;
  splitCount: number;
  priceRange: {
    min: number;
    max: number;
  };
  timeInterval: number; // 下单间隔时间（毫秒）
  positionSide?: PositionSide;
  reduceOnly?: boolean;
}

interface ScheduledOrder {
  id: string;
  symbol: string;
  side: OrderSide;
  amount: number;
  price: number;
  scheduledTime: number;
  status: 'pending' | 'placed' | 'filled' | 'canceled' | 'failed';
  orderId?: string;
  retryCount: number;
  maxRetries: number;
  positionSide?: PositionSide;
  reduceOnly?: boolean;
}

interface AutoCancelConfig {
  enabled: boolean;
  timeoutMs: number; // 10秒 = 10000ms
  maxRetries: number;
  retryInterval: number; // 重下间隔
}

export class OrderSplitService {
  private binanceService: BinanceService;
  private redisService: RedisService;
  private databaseService: DatabaseService;
  private scheduledOrders: Map<string, ScheduledOrder> = new Map();
  private timers: Map<string, NodeJS.Timeout> = new Map();
  private autoCancelConfig: AutoCancelConfig = {
    enabled: true,
    timeoutMs: 10000, // 10秒
    maxRetries: 3,
    retryInterval: 1000 // 1秒
  };

  constructor(binanceService: BinanceService, redisService: RedisService, databaseService: DatabaseService) {
    this.binanceService = binanceService;
    this.redisService = redisService;
    this.databaseService = databaseService;
  }

  /**
   * 启动服务
   */
  public async start(): Promise<void> {
    console.log('启动订单拆分服务...');
    // 启动定时任务
    this.startScheduler();
    this.startAutoCancelMonitor();
  }

  /**
   * 停止服务
   */
  public async stop(): Promise<void> {
    console.log('停止订单拆分服务...');
    // 清理所有定时器
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  /**
   * 拆分订单
   */
  public async splitOrder(config: SplitOrderConfig): Promise<string[]> {
    try {
      const orderIds: string[] = [];
      const amountPerOrder = config.totalAmount / config.splitCount;
      const priceStep = (config.priceRange.max - config.priceRange.min) / (config.splitCount - 1);
      
      for (let i = 0; i < config.splitCount; i++) {
        const orderId = this.generateOrderId();
        const price = config.priceRange.min + (priceStep * i);
        const scheduledTime = Date.now() + (config.timeInterval * i);
        
        const scheduledOrder: ScheduledOrder = {
          id: orderId,
          symbol: config.symbol,
          side: config.side,
          amount: amountPerOrder,
          price: price,
          scheduledTime: scheduledTime,
          status: 'pending',
          retryCount: 0,
          maxRetries: 3,
          positionSide: config.positionSide,
          reduceOnly: config.reduceOnly
        };
        
        this.scheduledOrders.set(orderId, scheduledOrder);
        orderIds.push(orderId);
        
        // 缓存到Redis
        await this.redisService.set(
          `scheduled_order:${orderId}`,
          JSON.stringify(scheduledOrder),
          3600
        );
      }
      
      console.log(`创建了 ${config.splitCount} 个拆分订单`);
      return orderIds;
    } catch (error) {
      console.error('拆分订单失败:', error);
      throw error;
    }
  }

  /**
   * 创建限价单（买2/买3位置）
   */
  public async createLimitOrderAtLevel(symbol: string, side: OrderSide, amount: number, level: number = 2): Promise<string> {
    try {
      // 获取订单簿
      const orderBook = await this.binanceService.getOrderBook(symbol, 10);
      
      let targetPrice: number;
      
      if (side === 'BUY') {
        // 买单：在买2或买3位置下单
        if (orderBook.bids.length >= level) {
          targetPrice = orderBook.bids[level - 1][0]; // level-1 因为数组从0开始
        } else {
          // 如果没有足够的买单层级，使用最高买价
          targetPrice = orderBook.bids[0][0];
        }
      } else {
        // 卖单：在卖2或卖3位置下单
        if (orderBook.asks.length >= level) {
          targetPrice = orderBook.asks[level - 1][0];
        } else {
          // 如果没有足够的卖单层级，使用最低卖价
          targetPrice = orderBook.asks[0][0];
        }
      }
      
      const orderId = this.generateOrderId();
      const scheduledOrder: ScheduledOrder = {
        id: orderId,
        symbol: symbol,
        side: side,
        amount: amount,
        price: targetPrice,
        scheduledTime: Date.now(),
        status: 'pending',
        retryCount: 0,
        maxRetries: 3
      };
      
      this.scheduledOrders.set(orderId, scheduledOrder);
      
      // 立即执行订单
      await this.executeScheduledOrder(orderId);
      
      return orderId;
    } catch (error) {
      console.error('创建限价单失败:', error);
      throw error;
    }
  }

  /**
   * 创建市价单
   */
  public async createMarketOrder(symbol: string, side: OrderSide, amount: number, positionSide?: PositionSide): Promise<string> {
    try {
      const order = await this.binanceService.createOrder({
        symbol: symbol,
        side: side,
        type: 'MARKET',
        amount: amount,
        positionSide: positionSide
      });
      
      console.log(`市价单创建成功: ${order.orderId}`);
      return order.orderId;
    } catch (error) {
      console.error('创建市价单失败:', error);
      throw error;
    }
  }

  /**
   * 开多仓
   */
  public async openLongPosition(symbol: string, amount: number, price?: number): Promise<string> {
    try {
      const orderType: OrderType = price ? 'LIMIT' : 'MARKET';
      
      const order = await this.binanceService.createOrder({
        symbol: symbol,
        side: 'BUY',
        type: orderType,
        amount: amount,
        price: price,
        positionSide: 'LONG'
      });
      
      // 如果是限价单，启动自动撤单监控
      if (orderType === 'LIMIT') {
        this.startAutoCancelTimer(order.orderId, symbol);
      }
      
      console.log(`开多仓成功: ${order.orderId}`);
      return order.orderId;
    } catch (error) {
      console.error('开多仓失败:', error);
      throw error;
    }
  }

  /**
   * 平多仓
   */
  public async closeLongPosition(symbol: string, amount: number, price?: number): Promise<string> {
    try {
      const orderType: OrderType = price ? 'LIMIT' : 'MARKET';
      
      const order = await this.binanceService.createOrder({
        symbol: symbol,
        side: 'SELL',
        type: orderType,
        amount: amount,
        price: price,
        positionSide: 'LONG',
        reduceOnly: true
      });
      
      // 如果是限价单，启动自动撤单监控
      if (orderType === 'LIMIT') {
        this.startAutoCancelTimer(order.orderId, symbol);
      }
      
      console.log(`平多仓成功: ${order.orderId}`);
      return order.orderId;
    } catch (error) {
      console.error('平多仓失败:', error);
      throw error;
    }
  }

  /**
   * 取消拆分订单
   */
  public async cancelSplitOrder(orderId: string): Promise<void> {
    try {
      const scheduledOrder = this.scheduledOrders.get(orderId);
      if (!scheduledOrder) {
        throw new Error('订单不存在');
      }
      
      // 如果订单已经下单，取消交易所订单
      if (scheduledOrder.orderId && scheduledOrder.status === 'placed') {
        await this.binanceService.cancelOrder(scheduledOrder.symbol, scheduledOrder.orderId);
      }
      
      // 更新状态
      scheduledOrder.status = 'canceled';
      this.scheduledOrders.set(orderId, scheduledOrder);
      
      // 清除定时器
      const timer = this.timers.get(orderId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(orderId);
      }
      
      // 更新Redis缓存
      await this.redisService.set(
        `scheduled_order:${orderId}`,
        JSON.stringify(scheduledOrder),
        3600
      );
      
      console.log(`取消拆分订单成功: ${orderId}`);
    } catch (error) {
      console.error('取消拆分订单失败:', error);
      throw error;
    }
  }

  /**
   * 获取拆分订单状态
   */
  public getScheduledOrderStatus(orderId: string): ScheduledOrder | undefined {
    return this.scheduledOrders.get(orderId);
  }

  /**
   * 获取所有拆分订单
   */
  public getAllScheduledOrders(): ScheduledOrder[] {
    return Array.from(this.scheduledOrders.values());
  }

  /**
   * 启动定时调度器
   */
  private startScheduler(): void {
    setInterval(async () => {
      const now = Date.now();
      
      for (const [orderId, scheduledOrder] of this.scheduledOrders) {
        if (scheduledOrder.status === 'pending' && scheduledOrder.scheduledTime <= now) {
          await this.executeScheduledOrder(orderId);
        }
      }
    }, 1000); // 每秒检查一次
  }

  /**
   * 执行定时订单
   */
  private async executeScheduledOrder(orderId: string): Promise<void> {
    try {
      const scheduledOrder = this.scheduledOrders.get(orderId);
      if (!scheduledOrder || scheduledOrder.status !== 'pending') {
        return;
      }
      
      const order = await this.binanceService.createOrder({
        symbol: scheduledOrder.symbol,
        side: scheduledOrder.side,
        type: 'LIMIT',
        amount: scheduledOrder.amount,
        price: scheduledOrder.price,
        timeInForce: 'GTC',
        positionSide: scheduledOrder.positionSide,
        reduceOnly: scheduledOrder.reduceOnly
      });
      
      // 更新状态
      scheduledOrder.status = 'placed';
      scheduledOrder.orderId = order.orderId;
      this.scheduledOrders.set(orderId, scheduledOrder);
      
      // 启动自动撤单监控
      this.startAutoCancelTimer(order.orderId, scheduledOrder.symbol);
      
      // 更新Redis缓存
      await this.redisService.set(
        `scheduled_order:${orderId}`,
        JSON.stringify(scheduledOrder),
        3600
      );
      
      console.log(`定时订单执行成功: ${orderId} -> ${order.orderId}`);
    } catch (error) {
      console.error(`定时订单执行失败: ${orderId}`, error);
      
      // 重试逻辑
      const scheduledOrder = this.scheduledOrders.get(orderId);
      if (scheduledOrder && scheduledOrder.retryCount < scheduledOrder.maxRetries) {
        scheduledOrder.retryCount++;
        scheduledOrder.scheduledTime = Date.now() + 5000; // 5秒后重试
        this.scheduledOrders.set(orderId, scheduledOrder);
      } else if (scheduledOrder) {
        scheduledOrder.status = 'failed';
        this.scheduledOrders.set(orderId, scheduledOrder);
      }
    }
  }

  /**
   * 启动自动撤单定时器
   */
  private startAutoCancelTimer(orderId: string, symbol: string): void {
    if (!this.autoCancelConfig.enabled) {
      return;
    }
    
    const timer = setTimeout(async () => {
      try {
        // 检查订单状态
        const orders = await this.binanceService.getActiveOrders(symbol);
        const order = orders.find(o => o.orderId === orderId);
        
        if (order && order.status === 'NEW') {
          // 订单仍然未成交，取消并重新下单
          await this.cancelAndReplace(orderId, symbol);
        }
      } catch (error) {
        console.error(`自动撤单检查失败: ${orderId}`, error);
      }
    }, this.autoCancelConfig.timeoutMs);
    
    this.timers.set(orderId, timer);
  }

  /**
   * 取消并重新下单
   */
  private async cancelAndReplace(orderId: string, symbol: string): Promise<void> {
    try {
      // 取消原订单
      await this.binanceService.cancelOrder(symbol, orderId);
      
      // 等待一段时间后重新下单
      setTimeout(async () => {
        try {
          // 重新获取订单簿，更新价格
          const orderBook = await this.binanceService.getOrderBook(symbol, 5);
          
          // 找到对应的拆分订单
          let scheduledOrder: ScheduledOrder | undefined;
          for (const [id, order] of this.scheduledOrders) {
            if (order.orderId === orderId) {
              scheduledOrder = order;
              break;
            }
          }
          
          if (scheduledOrder) {
            // 更新价格到买2/买3位置
            let newPrice: number;
            if (scheduledOrder.side === 'BUY') {
              newPrice = orderBook.bids.length >= 2 ? orderBook.bids[1][0] : orderBook.bids[0][0];
            } else {
              newPrice = orderBook.asks.length >= 2 ? orderBook.asks[1][0] : orderBook.asks[0][0];
            }
            
            // 重新下单
            const newOrder = await this.binanceService.createOrder({
              symbol: scheduledOrder.symbol,
              side: scheduledOrder.side,
              type: 'LIMIT',
              amount: scheduledOrder.amount,
              price: newPrice,
              timeInForce: 'GTC',
              positionSide: scheduledOrder.positionSide,
              reduceOnly: scheduledOrder.reduceOnly
            });
            
            // 更新订单ID
            scheduledOrder.orderId = newOrder.orderId;
            
            // 重新启动自动撤单监控
            this.startAutoCancelTimer(newOrder.orderId, symbol);
            
            console.log(`订单重新下单成功: ${orderId} -> ${newOrder.orderId}`);
          }
        } catch (error) {
          console.error(`重新下单失败: ${orderId}`, error);
        }
      }, this.autoCancelConfig.retryInterval);
      
    } catch (error) {
      console.error(`取消并重新下单失败: ${orderId}`, error);
    }
  }

  /**
   * 启动自动撤单监控
   */
  private startAutoCancelMonitor(): void {
    setInterval(async () => {
      // 清理过期的定时器
      for (const [orderId, timer] of this.timers) {
        const scheduledOrder = this.scheduledOrders.get(orderId);
        if (!scheduledOrder || scheduledOrder.status !== 'placed') {
          clearTimeout(timer);
          this.timers.delete(orderId);
        }
      }
    }, 30000); // 每30秒清理一次
  }

  /**
   * 生成订单ID
   */
  private generateOrderId(): string {
    return `split_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * 更新自动撤单配置
   */
  public updateAutoCancelConfig(config: Partial<AutoCancelConfig>): void {
    this.autoCancelConfig = { ...this.autoCancelConfig, ...config };
  }

  /**
   * 获取自动撤单配置
   */
  public getAutoCancelConfig(): AutoCancelConfig {
    return { ...this.autoCancelConfig };
  }

  /**
   * 清理已完成的订单
   */
  public async cleanupCompletedOrders(): Promise<void> {
    const completedStatuses = ['filled', 'canceled', 'failed'];
    const toDelete: string[] = [];
    
    for (const [orderId, order] of this.scheduledOrders) {
      if (completedStatuses.includes(order.status)) {
        toDelete.push(orderId);
      }
    }
    
    for (const orderId of toDelete) {
      this.scheduledOrders.delete(orderId);
      await this.redisService.del(`scheduled_order:${orderId}`);
      
      const timer = this.timers.get(orderId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(orderId);
      }
    }
    
    console.log(`清理了 ${toDelete.length} 个已完成的订单`);
  }
}