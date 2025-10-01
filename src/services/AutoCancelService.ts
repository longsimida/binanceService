import { EventEmitter } from 'events';
import { BinanceService } from './BinanceService';
import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';
import { Order, OrderStatus, User } from '../types';
import { logger } from '../utils/logger';
import * as cron from 'node-cron';

/**
 * 自动撤单服务类
 * 负责监控订单状态，实现10秒未成交自动撤单重下机制
 */
export class AutoCancelService extends EventEmitter {
  private binanceService: BinanceService;
  private redisService: RedisService;
  private databaseService: DatabaseService;
  private isRunning: boolean = false;
  private monitoringOrders: Map<string, {
    order: Order;
    timer: NodeJS.Timeout;
    retryCount: number;
  }> = new Map();
  private cronJob: cron.ScheduledTask | null = null;
  private readonly AUTO_CANCEL_DELAY = 10000; // 10秒
  private readonly MAX_RETRY_COUNT = 3; // 最大重试次数

  constructor(binanceService: BinanceService, redisService: RedisService, databaseService: DatabaseService) {
    super();
    this.binanceService = binanceService;
    this.redisService = redisService;
    this.databaseService = databaseService;
  }

  /**
   * 启动自动撤单服务
   */
  async start(): Promise<boolean> {
    try {
      logger.info('启动自动撤单服务');
      
      // 初始化服务
      await this.binanceService.initialize();
      await this.redisService.initialize();
      await this.databaseService.initialize();
      
      this.isRunning = true;
      
      // 启动定时任务，每30秒检查一次订单状态
      this.cronJob = cron.schedule('*/30 * * * * *', async () => {
        await this.checkPendingOrders();
      });
      
      // 恢复监控中的订单
      await this.recoverMonitoringOrders();
      
      logger.info('自动撤单服务启动成功');
      return true;
    } catch (error) {
      logger.error('自动撤单服务启动失败', error);
      return false;
    }
  }

  /**
   * 停止自动撤单服务
   */
  async stop(): Promise<void> {
    try {
      this.isRunning = false;
      
      // 停止定时任务
      if (this.cronJob) {
        this.cronJob.destroy();
        this.cronJob = null;
      }
      
      // 清理所有定时器
      this.monitoringOrders.forEach(({ timer }) => {
        clearTimeout(timer);
      });
      this.monitoringOrders.clear();
      
      logger.info('自动撤单服务已停止');
    } catch (error) {
      logger.error('停止自动撤单服务失败', error);
    }
  }

  /**
   * 添加订单到监控列表
   */
  async addOrderToMonitor(
    order: Order,
    exchangeOrderId: string
  ): Promise<void> {
    try {
      if (!this.isRunning) {
        logger.warn('自动撤单服务未运行，跳过添加监控');
        return;
      }

      logger.info('添加订单到自动撤单监控', {
        orderId: order.id,
        exchangeOrderId,
        symbol: order.symbol
      });

      // 设置自动撤单定时器
      const timer = setTimeout(async () => {
        await this.handleAutoCancel(order, exchangeOrderId);
      }, this.AUTO_CANCEL_DELAY);

      // 添加到监控列表
      this.monitoringOrders.set(exchangeOrderId, {
        order,
        timer,
        retryCount: 0
      });

      // 保存到Redis（用于服务重启后恢复）
      await this.saveMonitoringOrder(order, exchangeOrderId);
      
    } catch (error) {
      logger.error('添加订单监控失败', {
        orderId: order.id,
        exchangeOrderId,
        error
      });
    }
  }

  /**
   * 从监控列表移除订单
   */
  async removeOrderFromMonitor(exchangeOrderId: string): Promise<void> {
    try {
      const monitoring = this.monitoringOrders.get(exchangeOrderId);
      if (monitoring) {
        clearTimeout(monitoring.timer);
        this.monitoringOrders.delete(exchangeOrderId);
        
        // 从Redis删除
        await this.redisService.del(`monitoring_order:${exchangeOrderId}`);
        
        logger.info('从监控列表移除订单', { exchangeOrderId });
      }
    } catch (error) {
      logger.error('移除订单监控失败', { exchangeOrderId, error });
    }
  }

  /**
   * 处理自动撤单
   */
  private async handleAutoCancel(
    order: Order,
    exchangeOrderId: string
  ): Promise<void> {
    try {
      logger.info('开始处理自动撤单', {
        orderId: order.id,
        exchangeOrderId,
        symbol: order.symbol
      });

      // 检查订单当前状态
      const orderStatus = await this.binanceService.getOrderStatus(
        order.symbol,
        exchangeOrderId
      );

      if (!orderStatus) {
        logger.error('无法获取订单状态', { exchangeOrderId });
        return;
      }

      // 如果订单已成交，移除监控
      if (orderStatus.status === 'FILLED') {
        logger.info('订单已成交，移除监控', {
          exchangeOrderId,
          filledQty: orderStatus.executedQty
        });
        
        await this.removeOrderFromMonitor(exchangeOrderId);
        
        this.emit('orderFilled', {
          order,
          exchangeOrderId,
          filledQuantity: orderStatus.executedQty,
          filledPrice: orderStatus.price
        });
        
        return;
      }

      // 如果订单已取消，移除监控
      if (orderStatus.status === 'CANCELED') {
        logger.info('订单已取消，移除监控', { exchangeOrderId });
        await this.removeOrderFromMonitor(exchangeOrderId);
        return;
      }

      // 如果订单仍在等待成交，执行撤单
      if (orderStatus.status === 'NEW' || orderStatus.status === 'PARTIALLY_FILLED') {
        await this.cancelAndResubmitOrder(order, exchangeOrderId);
      }
      
    } catch (error) {
      logger.error('处理自动撤单失败', {
        orderId: order.id,
        exchangeOrderId,
        error
      });
    }
  }

  /**
   * 撤单并重新下单
   */
  private async cancelAndResubmitOrder(
    order: Order,
    exchangeOrderId: string
  ): Promise<void> {
    try {
      const monitoring = this.monitoringOrders.get(exchangeOrderId);
      if (!monitoring) {
        logger.warn('监控信息不存在', { exchangeOrderId });
        return;
      }

      // 检查重试次数
      if (monitoring.retryCount >= this.MAX_RETRY_COUNT) {
        logger.warn('达到最大重试次数，停止重试', {
          exchangeOrderId,
          retryCount: monitoring.retryCount
        });
        
        await this.removeOrderFromMonitor(exchangeOrderId);
        
        this.emit('orderMaxRetryReached', {
          order,
          exchangeOrderId,
          retryCount: monitoring.retryCount
        });
        
        return;
      }

      logger.info('开始撤单重下', {
        orderId: order.id,
        exchangeOrderId,
        retryCount: monitoring.retryCount + 1
      });

      // 1. 撤销原订单
      const cancelResult = await this.binanceService.cancelOrder(
        order.symbol,
        exchangeOrderId
      );

      if (!cancelResult.success) {
        logger.error('撤单失败', {
          exchangeOrderId,
          error: cancelResult.message
        });
        return;
      }

      logger.info('撤单成功', { exchangeOrderId });

      // 2. 获取最新市场价格
      const ticker = await this.binanceService.getTicker(order.symbol);
      if (!ticker) {
        logger.error('无法获取市场价格，跳过重新下单', {
          symbol: order.symbol
        });
        return;
      }

      // 3. 计算新的下单价格（更激进的价格）
      const newPrice = this.calculateNewPrice(
        order,
        ticker.price,
        monitoring.retryCount + 1
      );

      // 4. 重新下单
      const newOrderResult = await this.binanceService.createOrder({
        symbol: order.symbol,
        side: order.side,
        type: order.type as any,
        quantity: parseFloat(cancelResult.data?.origQty || '0'),
        price: newPrice
      });

      if (newOrderResult.success && newOrderResult.data) {
        const newExchangeOrderId = newOrderResult.data.id;
        
        logger.info('重新下单成功', {
          originalOrderId: exchangeOrderId,
          newOrderId: newExchangeOrderId,
          newPrice
        });

        // 移除原订单监控
        await this.removeOrderFromMonitor(exchangeOrderId);
        
        // 添加新订单到监控（增加重试次数）
        const newTimer = setTimeout(async () => {
          await this.handleAutoCancel(order, newExchangeOrderId);
        }, this.AUTO_CANCEL_DELAY);

        this.monitoringOrders.set(newExchangeOrderId, {
          order,
          timer: newTimer,
          retryCount: monitoring.retryCount + 1
        });

        // 保存新的监控信息
        await this.saveMonitoringOrder(order, newExchangeOrderId, monitoring.retryCount + 1);
        
        this.emit('orderResubmitted', {
          order,
          originalOrderId: exchangeOrderId,
          newOrderId: newExchangeOrderId,
          newPrice,
          retryCount: monitoring.retryCount + 1
        });
        
      } else {
        logger.error('重新下单失败', {
          orderId: order.id,
          error: newOrderResult.message
        });
        
        await this.removeOrderFromMonitor(exchangeOrderId);
      }
      
    } catch (error) {
      logger.error('撤单重下失败', {
        orderId: order.id,
        exchangeOrderId,
        error
      });
    }
  }

  /**
   * 计算新的下单价格
   */
  private calculateNewPrice(
    order: Order,
    currentPrice: number,
    retryCount: number
  ): number {
    const basePrice = parseFloat(currentPrice.toString());
    
    // 根据重试次数调整价格激进程度
    const aggressiveness = 0.001 * retryCount; // 每次重试增加0.1%的价格调整
    
    if (order.side === 'buy') {
      // 买单：提高价格以增加成交概率
      return basePrice * (1 + aggressiveness);
    } else {
      // 卖单：降低价格以增加成交概率
      return basePrice * (1 - aggressiveness);
    }
  }

  /**
   * 检查待处理订单
   */
  private async checkPendingOrders(): Promise<void> {
    try {
      if (!this.isRunning) {
        return;
      }

      // 检查所有监控中的订单状态
      const promises = Array.from(this.monitoringOrders.entries()).map(
        async ([exchangeOrderId, monitoring]) => {
          try {
            const orderStatus = await this.binanceService.getOrderStatus(
              monitoring.order.symbol,
              exchangeOrderId
            );

            if (orderStatus) {
              if (orderStatus.status === 'FILLED') {
                // 订单已成交
                await this.removeOrderFromMonitor(exchangeOrderId);
                
                this.emit('orderFilled', {
                  order: monitoring.order,
                  exchangeOrderId,
                  filledQuantity: orderStatus.executedQty,
                  filledPrice: orderStatus.price
                });
              } else if (orderStatus.status === 'CANCELED') {
                // 订单已取消
                await this.removeOrderFromMonitor(exchangeOrderId);
              }
            }
          } catch (error) {
            logger.error('检查订单状态失败', {
              exchangeOrderId,
              error
            });
          }
        }
      );

      await Promise.all(promises);
      
    } catch (error) {
      logger.error('检查待处理订单失败', error);
    }
  }

  /**
   * 保存监控订单信息到Redis
   */
  private async saveMonitoringOrder(
    order: Order,
    exchangeOrderId: string,
    retryCount: number = 0
  ): Promise<void> {
    try {
      const monitoringData = {
        order,
        exchangeOrderId,
        retryCount,
        createdAt: new Date().toISOString()
      };
      
      await this.redisService.set(
        `monitoring_order:${exchangeOrderId}`,
        JSON.stringify(monitoringData),
        3600 // 1小时过期
      );
    } catch (error) {
      logger.error('保存监控订单信息失败', {
        exchangeOrderId,
        error
      });
    }
  }

  /**
   * 恢复监控中的订单
   */
  private async recoverMonitoringOrders(): Promise<void> {
    try {
      const keys = await this.redisService.keys('monitoring_order:*');
      
      for (const key of keys) {
        try {
          const data = await this.redisService.get(key);
          if (data) {
            const monitoringData = JSON.parse(data);
            const { order, exchangeOrderId, retryCount } = monitoringData;
            
            // 检查订单是否仍然有效
            const orderStatus = await this.binanceService.getOrderStatus(
              order.symbol,
              exchangeOrderId
            );
            
            if (orderStatus && 
                (orderStatus.status === 'NEW' || orderStatus.status === 'PARTIALLY_FILLED')) {
              // 重新添加到监控
              const timer = setTimeout(async () => {
                await this.handleAutoCancel(order, exchangeOrderId);
              }, this.AUTO_CANCEL_DELAY);
              
              this.monitoringOrders.set(exchangeOrderId, {
                order,
                timer,
                retryCount
              });
              
              logger.info('恢复监控订单', {
                exchangeOrderId,
                retryCount
              });
            } else {
              // 订单已完成或取消，清理Redis数据
              await this.redisService.del(key);
            }
          }
        } catch (error) {
          logger.error('恢复单个监控订单失败', { key, error });
          // 清理无效数据
          await this.redisService.del(key);
        }
      }
      
      logger.info('恢复监控订单完成', {
        recoveredCount: this.monitoringOrders.size
      });
    } catch (error) {
      logger.error('恢复监控订单失败', error);
    }
  }

  /**
   * 获取监控统计信息
   */
  getMonitoringStats(): {
    totalMonitoring: number;
    ordersBySymbol: Record<string, number>;
    ordersByRetryCount: Record<number, number>;
  } {
    const stats = {
      totalMonitoring: this.monitoringOrders.size,
      ordersBySymbol: {} as Record<string, number>,
      ordersByRetryCount: {} as Record<number, number>
    };
    
    this.monitoringOrders.forEach(({ order, retryCount }) => {
      // 按交易对统计
      stats.ordersBySymbol[order.symbol] = 
        (stats.ordersBySymbol[order.symbol] || 0) + 1;
      
      // 按重试次数统计
      stats.ordersByRetryCount[retryCount] = 
        (stats.ordersByRetryCount[retryCount] || 0) + 1;
    });
    
    return stats;
  }

  /**
   * 获取服务状态
   */
  getStatus(): {
    isRunning: boolean;
    monitoringOrdersCount: number;
    cronJobRunning: boolean;
  } {
    return {
      isRunning: this.isRunning,
      monitoringOrdersCount: this.monitoringOrders.size,
      cronJobRunning: this.cronJob !== null
    };
  }

  /**
   * 手动触发订单状态检查
   */
  async manualCheckOrders(): Promise<void> {
    logger.info('手动触发订单状态检查');
    await this.checkPendingOrders();
  }
}

export default AutoCancelService;