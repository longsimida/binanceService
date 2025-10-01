import { BinanceService } from './BinanceService';
import { OrderModel, UserModel } from '../models';
import { 
  Order, 
  SubOrder, 
  OrderSide, 
  OrderType, 
  OrderStatus, 
  TradingConfig,
  User,
  TradeRequest,
  ApiResponse
} from '@/types';
import { logger } from '../utils/logger';
import { config } from '../config';

/**
 * 交易服务类 - 核心交易逻辑
 */
export class TradingService {
  private static instances: Map<string, TradingService> = new Map();
  private binanceService: BinanceService;
  private activeOrders: Map<string, Order> = new Map();
  private orderTimers: Map<string, NodeJS.Timeout> = new Map();
  private user: User;

  private constructor(user: User) {
    this.user = user;
    this.binanceService = new BinanceService(user.apiKey, user.apiSecret);
  }

  /**
   * 获取交易服务实例（单例模式，每个用户一个实例）
   */
  static getInstance(user: User): TradingService {
    const key = user.id;
    if (!this.instances.has(key)) {
      this.instances.set(key, new TradingService(user));
    }
    return this.instances.get(key)!;
  }

  /**
   * 获取默认实例（用于不需要特定用户的操作）
   */
  static getDefaultInstance(): TradingService {
    // 创建一个临时用户对象用于默认实例
    const defaultUser: User = {
      id: 'default',
      username: 'default',
      apiKey: config.binance.apiKey,
      apiSecret: config.binance.apiSecret,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    return this.getInstance(defaultUser);
  }

  /**
   * 初始化交易服务
   */
  async initialize(): Promise<boolean> {
    try {
      const connected = await this.binanceService.initialize();
      if (!connected) {
        logger.error('币安服务初始化失败');
        return false;
      }

      logger.info('交易服务初始化成功');
      return true;
    } catch (error) {
      logger.error('交易服务初始化失败', error);
      return false;
    }
  }

  /**
   * 开多仓位
   */
  async openLongPosition(request: TradeRequest): Promise<ApiResponse<Order>> {
    try {
      logger.logTrade('开始开多操作', {
        userId: request.userId,
        symbol: request.symbol,
        totalValue: request.totalValue,
        splitCount: request.splitCount,
        orderType: request.orderType
      });

      // 验证用户和配置
      const user = await UserModel.findById(request.userId);
      if (!user) {
        return {
          success: false,
          message: '用户不存在',
          data: null
        };
      }

      // 获取交易配置
      const configs = await UserModel.getTradingConfigs(request.userId);
      const config = configs.find(c => c.symbol === request.symbol);
      if (!config) {
        return {
          success: false,
          message: '未找到交易配置',
          data: null
        };
      }

      // 风险检查
      const riskCheck = await this.performRiskCheck(request, config);
      if (!riskCheck.passed) {
        return {
          success: false,
          message: riskCheck.reason,
          data: null
        };
      }

      // 创建主订单
      const order = await OrderModel.create({
        userId: request.userId,
        symbol: request.symbol,
        side: 'buy',
        type: request.orderType,
        totalValue: request.totalValue,
        splitCount: request.splitCount
      });

      // 添加到活跃订单
      this.activeOrders.set(order.id, order);

      // 开始执行订单拆分
      await this.executeOrderSplitting(order, config);

      logger.logTrade('开多操作创建成功', {
        orderId: order.id,
        userId: request.userId,
        symbol: request.symbol
      });

      return {
        success: true,
        message: '开多订单创建成功',
        data: order
      };
    } catch (error) {
      logger.error('开多操作失败', { request, error });
      return {
        success: false,
        message: '开多操作失败: ' + (error as Error).message,
        data: null
      };
    }
  }

  /**
   * 平多仓位
   */
  async closeLongPosition(request: {
    userId: string;
    symbol: string;
    quantity?: number; // 如果不指定，则全部平仓
    orderType: OrderType;
  }): Promise<ApiResponse<Order>> {
    try {
      logger.logTrade('开始平多操作', {
        userId: request.userId,
        symbol: request.symbol,
        quantity: request.quantity,
        orderType: request.orderType
      });

      // 获取当前持仓
      const positions = await this.binanceService.getPositions(request.symbol);
      const longPosition = positions.find(p => p.side === 'long' && parseFloat(p.size) > 0);
      
      if (!longPosition) {
        return {
          success: false,
          message: '没有多仓持仓',
          data: null
        };
      }

      const closeQuantity = request.quantity || parseFloat(longPosition.size);
      
      // 创建平仓订单
      const order = await OrderModel.create({
        userId: request.userId,
        symbol: request.symbol,
        side: 'sell',
        type: request.orderType,
        totalValue: closeQuantity * parseFloat(longPosition.markPrice),
        splitCount: 1 // 平仓通常不拆分
      });

      // 执行平仓
      let result;
      if (request.orderType === 'market') {
        result = await this.binanceService.marketSell(request.symbol, closeQuantity);
      } else {
        // 限价平仓，使用当前价格
        const ticker = await this.binanceService.getTicker(request.symbol);
        const price = parseFloat(ticker.bid); // 使用买一价
        result = await this.binanceService.limitSell(request.symbol, closeQuantity, price);
      }

      if (result.success) {
        await OrderModel.updateStatus(order.id, 'filled');
        logger.logTrade('平多操作成功', {
          orderId: order.id,
          exchangeOrderId: result.data?.id,
          quantity: closeQuantity
        });
      } else {
        await OrderModel.updateStatus(order.id, 'failed');
        logger.error('平多操作失败', { orderId: order.id, error: result.message });
      }

      return {
        success: result.success,
        message: result.success ? '平多操作成功' : result.message,
        data: order
      };
    } catch (error) {
      logger.error('平多操作失败', { request, error });
      return {
        success: false,
        message: '平多操作失败: ' + (error as Error).message,
        data: null
      };
    }
  }

  /**
   * 执行订单拆分逻辑
   */
  private async executeOrderSplitting(order: Order, config: TradingConfig): Promise<void> {
    try {
      const splitValue = order.totalValue / order.splitCount;
      const intervalMs = config.orderIntervalSeconds * 1000;

      logger.logOrder('开始执行订单拆分', {
        orderId: order.id,
        totalValue: order.totalValue,
        splitCount: order.splitCount,
        splitValue,
        intervalMs
      });

      // 创建所有子订单
      for (let i = 0; i < order.splitCount; i++) {
        // 获取当前价格用于计算数量
        const ticker = await this.binanceService.getTicker(order.symbol);
        const currentPrice = parseFloat(ticker.last);
        const quantity = splitValue / currentPrice;

        const subOrder = await OrderModel.createSubOrder({
          parentOrderId: order.id,
          quantity,
          price: order.type === 'limit' ? undefined : currentPrice
        });

        // 设置定时器执行子订单
        const timer = setTimeout(async () => {
          await this.executeSubOrder(subOrder, order, config);
        }, i * intervalMs);

        this.orderTimers.set(subOrder.id, timer);
      }
    } catch (error) {
      logger.error('订单拆分执行失败', { orderId: order.id, error });
      await OrderModel.updateStatus(order.id, 'failed');
    }
  }

  /**
   * 执行单个子订单
   */
  private async executeSubOrder(
    subOrder: SubOrder, 
    parentOrder: Order, 
    config: TradingConfig
  ): Promise<void> {
    try {
      logger.logOrder('执行子订单', {
        subOrderId: subOrder.id,
        parentOrderId: parentOrder.id,
        quantity: subOrder.quantity,
        type: parentOrder.type
      });

      let result;
      let price: number | undefined;

      if (parentOrder.type === 'market') {
        // 市价单
        result = await this.binanceService.marketBuy(parentOrder.symbol, subOrder.quantity);
      } else {
        // 限价单 - 获取买2或买3价格
        const orderBook = await this.binanceService.getOrderBook(parentOrder.symbol, 5);
        price = this.calculateLimitPrice(orderBook, 'buy', 2); // 默认买2位置
        result = await this.binanceService.limitBuy(parentOrder.symbol, subOrder.quantity, price);
      }

      if (result.success && result.data) {
        // 更新子订单状态
        await OrderModel.updateSubOrder(subOrder.id, {
          exchangeOrderId: result.data.id,
          status: 'submitted',
          submittedAt: new Date()
        });

        // 设置10秒后检查订单状态
        setTimeout(async () => {
          await this.checkAndCancelOrder(subOrder.id, result.data!.id, parentOrder.symbol);
        }, 10000);

        logger.logOrder('子订单提交成功', {
          subOrderId: subOrder.id,
          exchangeOrderId: result.data.id,
          price
        });
      } else {
        await OrderModel.updateSubOrder(subOrder.id, {
          status: 'failed'
        });
        logger.error('子订单提交失败', {
          subOrderId: subOrder.id,
          error: result.message
        });
      }
    } catch (error) {
      logger.error('执行子订单失败', {
        subOrderId: subOrder.id,
        error
      });
      await OrderModel.updateSubOrder(subOrder.id, {
        status: 'failed'
      });
    }
  }

  /**
   * 检查并取消未成交订单
   */
  private async checkAndCancelOrder(
    subOrderId: string, 
    exchangeOrderId: string, 
    symbol: string
  ): Promise<void> {
    try {
      // 检查订单状态
      const orderStatus = await this.binanceService.getOrderStatus(symbol, exchangeOrderId);
      
      if (orderStatus && orderStatus.status === 'open') {
        // 订单仍未成交，取消订单
        const cancelResult = await this.binanceService.cancelOrder(symbol, exchangeOrderId);
        
        if (cancelResult.success) {
          await OrderModel.updateSubOrder(subOrderId, {
            status: 'cancelled',
            cancelledAt: new Date()
          });
          
          logger.logOrder('子订单自动取消成功', {
            subOrderId,
            exchangeOrderId
          });
          
          // 重新提交订单
          await this.resubmitSubOrder(subOrderId);
        } else {
          logger.error('取消子订单失败', {
            subOrderId,
            exchangeOrderId,
            error: cancelResult.message
          });
        }
      } else if (orderStatus && orderStatus.status === 'filled') {
        // 订单已成交
        await OrderModel.updateSubOrder(subOrderId, {
          status: 'filled',
          filledAt: new Date()
        });
        
        logger.logOrder('子订单已成交', {
          subOrderId,
          exchangeOrderId
        });
      }
    } catch (error) {
      logger.error('检查订单状态失败', {
        subOrderId,
        exchangeOrderId,
        error
      });
    }
  }

  /**
   * 重新提交子订单
   */
  private async resubmitSubOrder(subOrderId: string): Promise<void> {
    try {
      // 获取子订单信息
      const subOrder = await this.getSubOrderById(subOrderId);
      if (!subOrder) {
        logger.error('重新提交订单失败：子订单不存在', { subOrderId });
        return;
      }

      // 获取父订单信息
      const parentOrder = await OrderModel.findById(subOrder.parentOrderId);
      if (!parentOrder) {
        logger.error('重新提交订单失败：父订单不存在', { 
          subOrderId, 
          parentOrderId: subOrder.parentOrderId 
        });
        return;
      }

      // 重新执行子订单
      logger.logOrder('重新提交子订单', { subOrderId });
      
      // 重置子订单状态
      await OrderModel.updateSubOrder(subOrderId, {
        status: 'pending',
        exchangeOrderId: undefined,
        submittedAt: undefined,
        cancelledAt: undefined
      });

      // 延迟重新执行（避免频繁重试）
      setTimeout(async () => {
        const config = await this.getTradingConfig(parentOrder.userId, parentOrder.symbol);
        if (config) {
          await this.executeSubOrder(subOrder, parentOrder, config);
        }
      }, 1000);
    } catch (error) {
      logger.error('重新提交子订单失败', { subOrderId, error });
    }
  }

  /**
   * 计算限价单价格（买2/买3位置）
   */
  private calculateLimitPrice(
    orderBook: any, 
    side: 'buy' | 'sell', 
    position: number = 2
  ): number {
    try {
      const orders = side === 'buy' ? orderBook.bids : orderBook.asks;
      
      if (orders.length >= position) {
        return parseFloat(orders[position - 1][0]);
      } else {
        // 如果订单薄深度不够，使用最佳价格
        return parseFloat(orders[0][0]);
      }
    } catch (error) {
      logger.error('计算限价单价格失败', { orderBook, side, position, error });
      throw error;
    }
  }

  /**
   * 风险检查
   */
  private async performRiskCheck(
    request: TradeRequest, 
    config: TradingConfig
  ): Promise<{ passed: boolean; reason?: string }> {
    try {
      // 检查最大持仓价值
      if (request.totalValue > config.maxPositionValue) {
        return {
          passed: false,
          reason: `交易价值超过最大限制: ${request.totalValue} > ${config.maxPositionValue}`
        };
      }

      // 检查账户余额
      const balance = await this.binanceService.getBalance();
      const usdtBalance = balance.find(b => b.asset === 'USDT');
      
      if (!usdtBalance || parseFloat(usdtBalance.free) < request.totalValue) {
        return {
          passed: false,
          reason: '账户余额不足'
        };
      }

      // 检查风险规则
      for (const rule of config.riskRules) {
        if (!rule.enabled) continue;
        
        const riskCheck = await this.checkRiskRule(rule, request);
        if (!riskCheck.passed) {
          return riskCheck;
        }
      }

      return { passed: true };
    } catch (error) {
      logger.error('风险检查失败', { request, error });
      return {
        passed: false,
        reason: '风险检查失败: ' + (error as Error).message
      };
    }
  }

  /**
   * 检查单个风险规则
   */
  private async checkRiskRule(
    rule: any, 
    request: TradeRequest
  ): Promise<{ passed: boolean; reason?: string }> {
    // 这里可以根据不同的风险规则类型实现具体的检查逻辑
    // 例如：最大日交易量、最大持仓比例、价格波动限制等
    return { passed: true };
  }

  /**
   * 获取子订单信息
   */
  private async getSubOrderById(subOrderId: string): Promise<SubOrder | null> {
    // 这里需要实现从数据库获取子订单的逻辑
    // 暂时返回null，实际实现时需要查询数据库
    return null;
  }

  /**
   * 获取交易配置
   */
  private async getTradingConfig(userId: string, symbol: string): Promise<TradingConfig | null> {
    try {
      const configs = await UserModel.getTradingConfigs(userId);
      return configs.find(c => c.symbol === symbol) || null;
    } catch (error) {
      logger.error('获取交易配置失败', { userId, symbol, error });
      return null;
    }
  }

  /**
   * 获取活跃订单
   */
  getActiveOrders(): Order[] {
    return Array.from(this.activeOrders.values());
  }

  /**
   * 停止所有订单定时器
   */
  stopAllTimers(): void {
    for (const timer of this.orderTimers.values()) {
      clearTimeout(timer);
    }
    this.orderTimers.clear();
    logger.info('所有订单定时器已停止');
  }

  /**
   * 清理资源
   */
  async cleanup(): Promise<void> {
    this.stopAllTimers();
    this.activeOrders.clear();
    logger.info('交易服务资源清理完成');
  }
}

export default TradingService;