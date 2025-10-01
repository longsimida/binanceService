import { BinanceService } from './BinanceService';
import { OrderSplittingService } from './OrderSplittingService';
import { WebSocketService } from './WebSocketService';
import { OrderModel, UserModel } from '../models';
import { 
  Order, 
  SubOrder, 
  OrderStatus, 
  TradingConfig,
  User,
  OrderBook,
  Ticker,
  OrderType,
  OrderSide
} from '@/types';
import { logger } from '../utils/logger';
import { EventEmitter } from 'events';

/**
 * 订单管理服务类
 * 负责处理限价单和市价单的完整管理逻辑
 */
export class OrderManagementService extends EventEmitter {
  private static instances: Map<string, OrderManagementService> = new Map();
  private binanceService: BinanceService;
  private orderSplittingService: OrderSplittingService;
  private webSocketService: WebSocketService;
  private user: User;
  private isRunning: boolean = false;
  private orderCheckTimers: Map<string, NodeJS.Timeout> = new Map();
  private priceMonitorTimers: Map<string, NodeJS.Timeout> = new Map();

  private constructor(user: User) {
    super();
    this.user = user;
    this.binanceService = new BinanceService(user.apiKey, user.apiSecret);
    this.orderSplittingService = new OrderSplittingService(user);
    this.webSocketService = new WebSocketService();
    
    this.setupEventHandlers();
  }

  /**
   * 获取订单管理服务实例（单例模式，每个用户一个实例）
   */
  static getInstance(user?: User): OrderManagementService {
    const key = user?.id || 'default';
    if (!this.instances.has(key)) {
      // 如果没有提供用户，创建默认用户
      const defaultUser: User = user || {
        id: 'default',
        username: 'default',
        apiKey: '',
        apiSecret: '',
        createdAt: new Date(),
        updatedAt: new Date()
      };
      this.instances.set(key, new OrderManagementService(defaultUser));
    }
    return this.instances.get(key)!;
  }

  /**
   * 设置事件处理器
   */
  private setupEventHandlers(): void {
    // 监听订单拆分服务事件
    this.orderSplittingService.on('subOrderSubmitted', (data) => {
      this.handleSubOrderSubmitted(data);
    });

    this.orderSplittingService.on('subOrderFilled', (data) => {
      this.handleSubOrderFilled(data);
    });

    this.orderSplittingService.on('subOrderCancelled', (data) => {
      this.handleSubOrderCancelled(data);
    });

    // 监听WebSocket市场数据更新
    this.webSocketService.on('marketData', (data) => {
      this.handleMarketDataUpdate(data);
    });
  }

  /**
   * 启动订单管理服务
   */
  async start(): Promise<boolean> {
    try {
      logger.info('启动订单管理服务');

      // 初始化币安服务
      const binanceConnected = await this.binanceService.initialize();
      if (!binanceConnected) {
        logger.error('币安服务连接失败');
        return false;
      }

      // 启动订单拆分服务
      const splittingStarted = await this.orderSplittingService.start();
      if (!splittingStarted) {
        logger.error('订单拆分服务启动失败');
        return false;
      }

      // 启动WebSocket服务
      const wsConnected = await this.webSocketService.connect();
      if (!wsConnected) {
        logger.error('WebSocket服务连接失败');
        return false;
      }

      this.isRunning = true;
      
      // 启动定期任务
      this.startPeriodicTasks();
      
      logger.info('订单管理服务启动成功');
      return true;
    } catch (error) {
      logger.error('订单管理服务启动失败', error);
      return false;
    }
  }

  /**
   * 停止订单管理服务
   */
  async stop(): Promise<void> {
    try {
      this.isRunning = false;
      
      // 停止所有服务
      await this.orderSplittingService.stop();
      await this.webSocketService.disconnect();
      
      // 清理所有定时器
      this.clearAllTimers();
      
      logger.info('订单管理服务已停止');
    } catch (error) {
      logger.error('停止订单管理服务失败', error);
    }
  }

  /**
   * 创建市价单
   */
  async createMarketOrder(
    symbol: string,
    side: OrderSide,
    totalValue: number,
    splitCount: number = 1
  ): Promise<{ success: boolean; message: string; order?: Order }> {
    try {
      logger.logOrder('创建市价单', {
        symbol,
        side,
        totalValue,
        splitCount
      });

      // 获取交易配置
      const config = await this.getTradingConfig();
      if (!config) {
        return { success: false, message: '无法获取交易配置' };
      }

      // 执行风险检查
      const riskCheck = await this.performRiskCheck(symbol, totalValue, side);
      if (!riskCheck.passed) {
        return { success: false, message: riskCheck.message };
      }

      // 创建主订单记录
      const order = await OrderModel.create({
        userId: this.user.id,
        symbol,
        side,
        type: 'market',
        totalValue,
        splitCount,
        status: 'pending'
      });

      // 订阅市场数据
      await this.subscribeMarketData(symbol);

      // 执行订单拆分
      const splitResult = await this.orderSplittingService.splitOrder(order, config);
      
      if (splitResult.success) {
        // 更新订单状态
        await OrderModel.updateStatus(order.id, 'processing');
        
        logger.logOrder('市价单创建成功', {
          orderId: order.id,
          subOrderCount: splitResult.subOrders?.length || 0
        });
        
        this.emit('orderCreated', { order, type: 'market' });
        
        return {
          success: true,
          message: '市价单创建成功',
          order
        };
      } else {
        // 订单拆分失败，更新状态
        await OrderModel.updateStatus(order.id, 'failed');
        
        return {
          success: false,
          message: splitResult.message
        };
      }
    } catch (error) {
      logger.error('创建市价单失败', { symbol, side, totalValue, error });
      return {
        success: false,
        message: '创建市价单失败: ' + (error as Error).message
      };
    }
  }

  /**
   * 创建限价单（买2/买3位置）
   */
  async createLimitOrder(
    symbol: string,
    side: OrderSide,
    totalValue: number,
    splitCount: number = 1,
    pricePosition: number = 2 // 2表示买2位置，3表示买3位置
  ): Promise<{ success: boolean; message: string; order?: Order }> {
    try {
      logger.logOrder('创建限价单', {
        symbol,
        side,
        totalValue,
        splitCount,
        pricePosition
      });

      // 获取交易配置
      const config = await this.getTradingConfig();
      if (!config) {
        return { success: false, message: '无法获取交易配置' };
      }

      // 执行风险检查
      const riskCheck = await this.performRiskCheck(symbol, totalValue, side);
      if (!riskCheck.passed) {
        return { success: false, message: riskCheck.message };
      }

      // 获取当前订单薄数据
      const orderBook = await this.getOrderBookData(symbol);
      if (!orderBook) {
        return { success: false, message: '无法获取订单薄数据' };
      }

      // 计算限价单价格
      const limitPrice = this.calculateLimitPrice(orderBook, side, pricePosition);
      if (!limitPrice) {
        return { success: false, message: '无法计算限价单价格' };
      }

      // 创建主订单记录
      const order = await OrderModel.create({
        userId: this.user.id,
        symbol,
        side,
        type: 'limit',
        totalValue,
        splitCount,
        limitPrice,
        pricePosition,
        status: 'pending'
      });

      // 订阅市场数据
      await this.subscribeMarketData(symbol);

      // 启动价格监控（限价单需要根据市场变化调整价格）
      this.startPriceMonitoring(order.id, symbol, side, pricePosition);

      // 执行订单拆分
      const splitResult = await this.orderSplittingService.splitOrder(order, config);
      
      if (splitResult.success) {
        // 更新订单状态
        await OrderModel.updateStatus(order.id, 'processing');
        
        logger.logOrder('限价单创建成功', {
          orderId: order.id,
          limitPrice,
          pricePosition,
          subOrderCount: splitResult.subOrders?.length || 0
        });
        
        this.emit('orderCreated', { order, type: 'limit', limitPrice });
        
        return {
          success: true,
          message: '限价单创建成功',
          order
        };
      } else {
        // 订单拆分失败，更新状态
        await OrderModel.updateStatus(order.id, 'failed');
        
        return {
          success: false,
          message: splitResult.message
        };
      }
    } catch (error) {
      logger.error('创建限价单失败', { symbol, side, totalValue, error });
      return {
        success: false,
        message: '创建限价单失败: ' + (error as Error).message
      };
    }
  }

  /**
   * 取消订单
   */
  async cancelOrder(orderId: string): Promise<{ success: boolean; message: string }> {
    try {
      logger.logOrder('取消订单', { orderId });

      // 获取订单信息
      const order = await OrderModel.findById(orderId);
      if (!order) {
        return { success: false, message: '订单不存在' };
      }

      if (order.status === 'cancelled' || order.status === 'filled') {
        return { success: false, message: '订单已完成或已取消' };
      }

      // 获取所有未完成的子订单
      const activeSubOrders = await OrderModel.getActiveSubOrders(orderId);
      
      let cancelledCount = 0;
      let failedCount = 0;

      // 取消所有活跃的子订单
      for (const subOrder of activeSubOrders) {
        if (subOrder.exchangeOrderId) {
          const cancelResult = await this.binanceService.cancelOrder(
            order.symbol, 
            subOrder.exchangeOrderId
          );
          
          if (cancelResult.success) {
            await OrderModel.updateSubOrder(subOrder.id, {
              status: 'cancelled',
              cancelledAt: new Date()
            });
            cancelledCount++;
          } else {
            failedCount++;
            logger.error('取消子订单失败', {
              subOrderId: subOrder.id,
              exchangeOrderId: subOrder.exchangeOrderId,
              error: cancelResult.message
            });
          }
        }
      }

      // 更新主订单状态
      await OrderModel.updateStatus(orderId, 'cancelled');
      
      // 清理相关定时器
      this.clearOrderTimers(orderId);
      
      logger.logOrder('订单取消完成', {
        orderId,
        cancelledSubOrders: cancelledCount,
        failedCancellations: failedCount
      });
      
      this.emit('orderCancelled', { orderId, cancelledCount, failedCount });
      
      return {
        success: true,
        message: `订单取消成功，已取消${cancelledCount}个子订单${failedCount > 0 ? `，${failedCount}个子订单取消失败` : ''}`
      };
    } catch (error) {
      logger.error('取消订单失败', { orderId, error });
      return {
        success: false,
        message: '取消订单失败: ' + (error as Error).message
      };
    }
  }

  /**
   * 获取订单状态
   */
  async getOrderStatus(orderId: string): Promise<{
    success: boolean;
    order?: Order;
    subOrders?: SubOrder[];
    message?: string;
  }> {
    try {
      const order = await OrderModel.findById(orderId);
      if (!order) {
        return { success: false, message: '订单不存在' };
      }

      const subOrders = await OrderModel.getSubOrdersByParentId(orderId);
      
      return {
        success: true,
        order,
        subOrders
      };
    } catch (error) {
      logger.error('获取订单状态失败', { orderId, error });
      return {
        success: false,
        message: '获取订单状态失败: ' + (error as Error).message
      };
    }
  }

  /**
   * 获取用户所有活跃订单
   */
  async getActiveOrders(): Promise<{
    success: boolean;
    orders?: Order[];
    message?: string;
  }> {
    try {
      const orders = await OrderModel.getActiveOrdersByUserId(this.user.id);
      
      return {
        success: true,
        orders
      };
    } catch (error) {
      logger.error('获取活跃订单失败', error);
      return {
        success: false,
        message: '获取活跃订单失败: ' + (error as Error).message
      };
    }
  }

  /**
   * 计算限价单价格
   */
  private calculateLimitPrice(
    orderBook: OrderBook,
    side: OrderSide,
    position: number
  ): number | null {
    try {
      const orders = side === 'buy' ? orderBook.bids : orderBook.asks;
      
      if (orders.length >= position) {
        return parseFloat(orders[position - 1][0]);
      } else if (orders.length > 0) {
        // 如果订单薄深度不够，使用最佳价格
        return parseFloat(orders[0][0]);
      } else {
        return null;
      }
    } catch (error) {
      logger.error('计算限价单价格失败', { orderBook, side, position, error });
      return null;
    }
  }

  /**
   * 获取订单薄数据
   */
  private async getOrderBookData(symbol: string): Promise<OrderBook | null> {
    try {
      // 首先尝试从WebSocket缓存获取
      let orderBook = this.webSocketService.getOrderBook(symbol);
      
      if (!orderBook) {
        // 如果缓存中没有，直接从API获取
        const apiOrderBook = await this.binanceService.getOrderBook(symbol, 20);
        if (apiOrderBook) {
          orderBook = {
            symbol,
            bids: apiOrderBook.bids,
            asks: apiOrderBook.asks,
            lastUpdateId: 0,
            timestamp: Date.now()
          };
        }
      }
      
      return orderBook;
    } catch (error) {
      logger.error('获取订单薄数据失败', { symbol, error });
      return null;
    }
  }

  /**
   * 订阅市场数据
   */
  private async subscribeMarketData(symbol: string): Promise<void> {
    try {
      await this.webSocketService.subscribeOrderBook(symbol, 20);
      await this.webSocketService.subscribeTicker(symbol);
      
      logger.logWebSocket('已订阅市场数据', { symbol });
    } catch (error) {
      logger.error('订阅市场数据失败', { symbol, error });
    }
  }

  /**
   * 启动价格监控
   */
  private startPriceMonitoring(
    orderId: string,
    symbol: string,
    side: OrderSide,
    pricePosition: number
  ): void {
    // 每5秒检查一次价格变化
    const timer = setInterval(async () => {
      await this.checkPriceUpdate(orderId, symbol, side, pricePosition);
    }, 5000);
    
    this.priceMonitorTimers.set(orderId, timer);
    
    logger.logOrder('价格监控已启动', {
      orderId,
      symbol,
      side,
      pricePosition
    });
  }

  /**
   * 检查价格更新
   */
  private async checkPriceUpdate(
    orderId: string,
    symbol: string,
    side: OrderSide,
    pricePosition: number
  ): Promise<void> {
    try {
      const order = await OrderModel.findById(orderId);
      if (!order || order.status !== 'processing') {
        // 订单已完成或取消，停止监控
        this.stopPriceMonitoring(orderId);
        return;
      }

      const orderBook = await this.getOrderBookData(symbol);
      if (!orderBook) {
        return;
      }

      const newPrice = this.calculateLimitPrice(orderBook, side, pricePosition);
      if (!newPrice || !order.limitPrice) {
        return;
      }

      // 检查价格是否有显著变化（超过0.1%）
      const priceChangePercent = Math.abs((newPrice - order.limitPrice) / order.limitPrice) * 100;
      
      if (priceChangePercent > 0.1) {
        logger.logOrder('检测到价格变化', {
          orderId,
          oldPrice: order.limitPrice,
          newPrice,
          changePercent: priceChangePercent
        });
        
        // 更新订单价格
        await OrderModel.updateLimitPrice(orderId, newPrice);
        
        // 发出价格更新事件
        this.emit('priceUpdated', {
          orderId,
          symbol,
          oldPrice: order.limitPrice,
          newPrice,
          changePercent: priceChangePercent
        });
      }
    } catch (error) {
      logger.error('检查价格更新失败', { orderId, symbol, error });
    }
  }

  /**
   * 停止价格监控
   */
  private stopPriceMonitoring(orderId: string): void {
    const timer = this.priceMonitorTimers.get(orderId);
    if (timer) {
      clearInterval(timer);
      this.priceMonitorTimers.delete(orderId);
      
      logger.logOrder('价格监控已停止', { orderId });
    }
  }

  /**
   * 处理子订单提交事件
   */
  private handleSubOrderSubmitted(data: any): void {
    logger.logOrder('子订单已提交', data);
    this.emit('subOrderSubmitted', data);
  }

  /**
   * 处理子订单成交事件
   */
  private handleSubOrderFilled(data: any): void {
    logger.logOrder('子订单已成交', data);
    this.emit('subOrderFilled', data);
    
    // 检查主订单是否完全成交
    this.checkOrderCompletion(data.subOrder.parentOrderId);
  }

  /**
   * 处理子订单取消事件
   */
  private handleSubOrderCancelled(data: any): void {
    logger.logOrder('子订单已取消', data);
    this.emit('subOrderCancelled', data);
  }

  /**
   * 处理市场数据更新
   */
  private handleMarketDataUpdate(data: any): void {
    // 可以在这里添加基于市场数据的自动调整逻辑
    this.emit('marketDataUpdate', data);
  }

  /**
   * 检查订单完成状态
   */
  private async checkOrderCompletion(orderId: string): Promise<void> {
    try {
      const subOrders = await OrderModel.getSubOrdersByParentId(orderId);
      const filledCount = subOrders.filter(sub => sub.status === 'filled').length;
      
      if (filledCount === subOrders.length) {
        // 所有子订单都已成交，更新主订单状态
        await OrderModel.updateStatus(orderId, 'filled');
        
        // 停止相关监控
        this.stopPriceMonitoring(orderId);
        
        logger.logOrder('订单完全成交', {
          orderId,
          totalSubOrders: subOrders.length,
          filledSubOrders: filledCount
        });
        
        this.emit('orderCompleted', { orderId, subOrders });
      }
    } catch (error) {
      logger.error('检查订单完成状态失败', { orderId, error });
    }
  }

  /**
   * 执行风险检查
   */
  private async performRiskCheck(
    symbol: string,
    totalValue: number,
    side: OrderSide
  ): Promise<{ passed: boolean; message: string }> {
    try {
      // 获取账户余额
      const balance = await this.binanceService.getBalance();
      if (!balance) {
        return { passed: false, message: '无法获取账户余额' };
      }

      // 检查可用余额
      const availableBalance = parseFloat(balance.availableBalance || '0');
      if (availableBalance < totalValue) {
        return {
          passed: false,
          message: `可用余额不足，当前余额: ${availableBalance}, 需要: ${totalValue}`
        };
      }

      // 获取交易配置进行更多风险检查
      const config = await this.getTradingConfig();
      if (config) {
        // 检查单笔订单最大价值
        if (config.maxOrderValue && totalValue > config.maxOrderValue) {
          return {
            passed: false,
            message: `订单价值超过限制，最大允许: ${config.maxOrderValue}, 当前: ${totalValue}`
          };
        }
      }

      return { passed: true, message: '风险检查通过' };
    } catch (error) {
      logger.error('风险检查失败', { symbol, totalValue, side, error });
      return { passed: false, message: '风险检查失败' };
    }
  }

  /**
   * 获取交易配置
   */
  private async getTradingConfig(): Promise<TradingConfig | null> {
    try {
      return await UserModel.getTradingConfig(this.user.id);
    } catch (error) {
      logger.error('获取交易配置失败', error);
      return null;
    }
  }

  /**
   * 启动定期任务
   */
  private startPeriodicTasks(): void {
    // 每分钟检查一次订单状态
    setInterval(async () => {
      if (this.isRunning) {
        await this.performPeriodicOrderCheck();
      }
    }, 60000);
  }

  /**
   * 定期订单检查
   */
  private async performPeriodicOrderCheck(): Promise<void> {
    try {
      const activeOrders = await OrderModel.getActiveOrdersByUserId(this.user.id);
      
      for (const order of activeOrders) {
        await this.checkOrderCompletion(order.id);
      }
    } catch (error) {
      logger.error('定期订单检查失败', error);
    }
  }

  /**
   * 清理订单相关定时器
   */
  private clearOrderTimers(orderId: string): void {
    this.stopPriceMonitoring(orderId);
    
    // 清理其他可能的定时器
    const timer = this.orderCheckTimers.get(orderId);
    if (timer) {
      clearTimeout(timer);
      this.orderCheckTimers.delete(orderId);
    }
  }

  /**
   * 清理所有定时器
   */
  private clearAllTimers(): void {
    // 清理价格监控定时器
    for (const timer of this.priceMonitorTimers.values()) {
      clearInterval(timer);
    }
    this.priceMonitorTimers.clear();

    // 清理订单检查定时器
    for (const timer of this.orderCheckTimers.values()) {
      clearTimeout(timer);
    }
    this.orderCheckTimers.clear();

    logger.info('所有订单管理定时器已清理');
  }

  /**
   * 获取服务状态
   */
  getStatus(): {
    isRunning: boolean;
    binanceConnected: boolean;
    webSocketConnected: boolean;
    activeOrders: number;
    activePriceMonitors: number;
  } {
    return {
      isRunning: this.isRunning,
      binanceConnected: this.binanceService.isConnected(),
      webSocketConnected: this.webSocketService.getConnectionStatus().isConnected,
      activeOrders: this.orderCheckTimers.size,
      activePriceMonitors: this.priceMonitorTimers.size
    };
  }

  /**
   * 清理资源
   */
  async cleanup(): Promise<void> {
    await this.stop();
    await this.webSocketService.cleanup();
    this.removeAllListeners();
    
    logger.info('订单管理服务资源已清理');
  }
}

export default OrderManagementService;