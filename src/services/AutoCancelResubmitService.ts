import { BinanceService } from './BinanceService';
import { OrderModel } from '../models';
import { 
  SubOrder, 
  OrderStatus, 
  User,
  Order
} from '@/types';
import { logger } from '../utils/logger';
import { EventEmitter } from 'events';

/**
 * 自动撤单重下服务类
 * 负责处理10秒未成交自动撤单重下机制
 */
export class AutoCancelResubmitService extends EventEmitter {
  private binanceService: BinanceService;
  private user: User;
  private isRunning: boolean = false;
  private checkTimers: Map<string, NodeJS.Timeout> = new Map();
  private resubmitTimers: Map<string, NodeJS.Timeout> = new Map();
  private readonly checkInterval: number = 10000; // 10秒检查间隔
  private readonly maxResubmitAttempts: number = 3; // 最大重试次数
  private readonly resubmitDelay: number = 1000; // 重新提交延迟1秒

  // 统计信息
  private stats = {
    totalChecked: 0,
    totalCancelled: 0,
    totalResubmitted: 0,
    totalFailed: 0
  };

  constructor(user: User) {
    super();
    this.user = user;
    this.binanceService = new BinanceService(user.apiKey, user.apiSecret);
  }

  /**
   * 启动自动撤单重下服务
   */
  async start(): Promise<boolean> {
    try {
      logger.info('启动自动撤单重下服务');

      // 初始化币安服务
      const connected = await this.binanceService.initialize();
      if (!connected) {
        logger.error('币安服务连接失败，无法启动自动撤单重下服务');
        return false;
      }

      this.isRunning = true;
      
      // 启动定期检查任务
      this.startPeriodicTasks();
      
      logger.info('自动撤单重下服务启动成功');
      return true;
    } catch (error) {
      logger.error('自动撤单重下服务启动失败', error);
      return false;
    }
  }

  /**
   * 停止自动撤单重下服务
   */
  async stop(): Promise<void> {
    try {
      this.isRunning = false;
      
      // 清理所有定时器
      this.clearAllTimers();
      
      logger.info('自动撤单重下服务已停止', {
        stats: this.stats
      });
    } catch (error) {
      logger.error('停止自动撤单重下服务失败', error);
    }
  }

  /**
   * 为子订单设置自动撤单重下检查
   */
  scheduleAutoCheck(
    subOrderId: string, 
    exchangeOrderId: string, 
    symbol: string,
    delay: number = this.checkInterval
  ): void {
    try {
      // 如果已经有定时器，先清除
      this.clearSubOrderTimer(subOrderId);
      
      const timer = setTimeout(async () => {
        await this.checkAndProcess(subOrderId, exchangeOrderId, symbol);
        this.checkTimers.delete(subOrderId);
      }, delay);

      this.checkTimers.set(subOrderId, timer);
      
      logger.debug('已设置自动撤单重下检查', {
        subOrderId,
        exchangeOrderId,
        symbol,
        delay
      });
    } catch (error) {
      logger.error('设置自动撤单重下检查失败', {
        subOrderId,
        exchangeOrderId,
        error
      });
    }
  }

  /**
   * 取消子订单的自动检查
   */
  cancelAutoCheck(subOrderId: string): void {
    this.clearSubOrderTimer(subOrderId);
    logger.debug('已取消自动撤单重下检查', { subOrderId });
  }

  /**
   * 检查并处理子订单
   */
  private async checkAndProcess(
    subOrderId: string, 
    exchangeOrderId: string, 
    symbol: string
  ): Promise<void> {
    try {
      this.stats.totalChecked++;
      
      logger.debug('开始检查子订单状态', {
        subOrderId,
        exchangeOrderId,
        symbol
      });

      // 获取子订单信息
      const subOrder = await this.getSubOrderInfo(subOrderId);
      if (!subOrder) {
        logger.error('无法获取子订单信息', { subOrderId });
        return;
      }

      // 检查子订单当前状态
      if (subOrder.status === 'filled' || subOrder.status === 'cancelled') {
        logger.debug('子订单已完成或已取消，跳过处理', {
          subOrderId,
          status: subOrder.status
        });
        return;
      }

      // 获取交易所订单状态
      const orderStatus = await this.binanceService.getOrderStatus(symbol, exchangeOrderId);
      
      if (!orderStatus) {
        logger.error('无法获取交易所订单状态', {
          subOrderId,
          exchangeOrderId
        });
        return;
      }

      // 处理不同的订单状态
      await this.handleOrderStatus(subOrder, orderStatus, symbol);
      
    } catch (error) {
      logger.error('检查并处理子订单失败', {
        subOrderId,
        exchangeOrderId,
        symbol,
        error
      });
      
      this.stats.totalFailed++;
      
      // 发出错误事件
      this.emit('checkError', {
        subOrderId,
        exchangeOrderId,
        symbol,
        error: (error as Error).message
      });
    }
  }

  /**
   * 处理订单状态
   */
  private async handleOrderStatus(
    subOrder: SubOrder, 
    orderStatus: any, 
    symbol: string
  ): Promise<void> {
    try {
      const { status, executedQty, orderId } = orderStatus;
      
      logger.debug('处理订单状态', {
        subOrderId: subOrder.id,
        exchangeOrderId: orderId,
        status,
        executedQty
      });

      switch (status) {
        case 'FILLED':
          // 订单已完全成交
          await this.handleFilledOrder(subOrder, orderStatus);
          break;
          
        case 'PARTIALLY_FILLED':
          // 订单部分成交，继续等待
          await this.handlePartiallyFilledOrder(subOrder, orderStatus, symbol);
          break;
          
        case 'NEW':
        case 'OPEN':
          // 订单仍未成交，执行撤单重下
          await this.handleUnfilledOrder(subOrder, symbol);
          break;
          
        case 'CANCELED':
        case 'REJECTED':
        case 'EXPIRED':
          // 订单已取消、被拒绝或过期
          await this.handleCancelledOrder(subOrder, status);
          break;
          
        default:
          logger.warn('未知订单状态', {
            subOrderId: subOrder.id,
            status
          });
          break;
      }
    } catch (error) {
      logger.error('处理订单状态失败', {
        subOrderId: subOrder.id,
        error
      });
      throw error;
    }
  }

  /**
   * 处理已成交订单
   */
  private async handleFilledOrder(subOrder: SubOrder, orderStatus: any): Promise<void> {
    try {
      // 更新子订单状态为已成交
      await OrderModel.updateSubOrder(subOrder.id, {
        status: 'filled',
        filledQuantity: parseFloat(orderStatus.executedQty),
        filledAt: new Date()
      });
      
      logger.info('子订单已成交', {
        subOrderId: subOrder.id,
        exchangeOrderId: subOrder.exchangeOrderId,
        filledQuantity: orderStatus.executedQty
      });
      
      // 发出成交事件
      this.emit('orderFilled', {
        subOrder,
        filledQuantity: parseFloat(orderStatus.executedQty),
        orderStatus
      });
    } catch (error) {
      logger.error('处理已成交订单失败', {
        subOrderId: subOrder.id,
        error
      });
      throw error;
    }
  }

  /**
   * 处理部分成交订单
   */
  private async handlePartiallyFilledOrder(
    subOrder: SubOrder, 
    orderStatus: any, 
    symbol: string
  ): Promise<void> {
    try {
      const filledQuantity = parseFloat(orderStatus.executedQty);
      
      // 更新部分成交信息
      await OrderModel.updateSubOrder(subOrder.id, {
        filledQuantity,
        partiallyFilledAt: new Date()
      });
      
      logger.info('子订单部分成交', {
        subOrderId: subOrder.id,
        exchangeOrderId: subOrder.exchangeOrderId,
        filledQuantity,
        totalQuantity: subOrder.quantity
      });
      
      // 发出部分成交事件
      this.emit('orderPartiallyFilled', {
        subOrder,
        filledQuantity,
        remainingQuantity: subOrder.quantity - filledQuantity
      });
      
      // 继续监控剩余部分，设置较短的检查间隔
      if (subOrder.exchangeOrderId) {
        this.scheduleAutoCheck(
          subOrder.id, 
          subOrder.exchangeOrderId, 
          symbol, 
          5000 // 5秒后再次检查
        );
      }
    } catch (error) {
      logger.error('处理部分成交订单失败', {
        subOrderId: subOrder.id,
        error
      });
      throw error;
    }
  }

  /**
   * 处理未成交订单（执行撤单重下）
   */
  private async handleUnfilledOrder(subOrder: SubOrder, symbol: string): Promise<void> {
    try {
      if (!subOrder.exchangeOrderId) {
        logger.error('子订单缺少交易所订单ID', { subOrderId: subOrder.id });
        return;
      }
      
      logger.info('开始执行撤单重下', {
        subOrderId: subOrder.id,
        exchangeOrderId: subOrder.exchangeOrderId,
        symbol
      });
      
      // 取消订单
      const cancelResult = await this.binanceService.cancelOrder(symbol, subOrder.exchangeOrderId);
      
      if (cancelResult.success) {
        this.stats.totalCancelled++;
        
        // 更新子订单状态为已取消
        await OrderModel.updateSubOrder(subOrder.id, {
          status: 'cancelled',
          cancelledAt: new Date()
        });
        
        logger.info('子订单取消成功', {
          subOrderId: subOrder.id,
          exchangeOrderId: subOrder.exchangeOrderId
        });
        
        // 发出取消事件
        this.emit('orderCancelled', {
          subOrder,
          reason: 'unfilled_timeout'
        });
        
        // 检查是否需要重新提交
        await this.scheduleResubmit(subOrder, symbol);
      } else {
        logger.error('取消子订单失败', {
          subOrderId: subOrder.id,
          exchangeOrderId: subOrder.exchangeOrderId,
          error: cancelResult.message
        });
        
        this.stats.totalFailed++;
        
        // 发出取消失败事件
        this.emit('cancelFailed', {
          subOrder,
          error: cancelResult.message
        });
      }
    } catch (error) {
      logger.error('处理未成交订单失败', {
        subOrderId: subOrder.id,
        symbol,
        error
      });
      
      this.stats.totalFailed++;
      throw error;
    }
  }

  /**
   * 处理已取消订单
   */
  private async handleCancelledOrder(subOrder: SubOrder, status: string): Promise<void> {
    try {
      // 更新子订单状态
      await OrderModel.updateSubOrder(subOrder.id, {
        status: 'cancelled',
        cancelledAt: new Date()
      });
      
      logger.info('子订单已取消', {
        subOrderId: subOrder.id,
        exchangeOrderId: subOrder.exchangeOrderId,
        status
      });
      
      // 发出取消事件
      this.emit('orderCancelled', {
        subOrder,
        reason: status.toLowerCase()
      });
      
      // 检查是否需要重新提交
      await this.scheduleResubmit(subOrder, '');
    } catch (error) {
      logger.error('处理已取消订单失败', {
        subOrderId: subOrder.id,
        error
      });
      throw error;
    }
  }

  /**
   * 调度重新提交
   */
  private async scheduleResubmit(subOrder: SubOrder, symbol: string): Promise<void> {
    try {
      // 检查重试次数
      const resubmitCount = subOrder.resubmitCount || 0;
      
      if (resubmitCount >= this.maxResubmitAttempts) {
        logger.warn('子订单重试次数已达上限，停止重新提交', {
          subOrderId: subOrder.id,
          resubmitCount,
          maxAttempts: this.maxResubmitAttempts
        });
        
        // 更新子订单状态为失败
        await OrderModel.updateSubOrder(subOrder.id, {
          status: 'failed'
        });
        
        // 发出重试失败事件
        this.emit('resubmitFailed', {
          subOrder,
          reason: 'max_attempts_reached'
        });
        
        return;
      }
      
      // 设置重新提交定时器
      const timer = setTimeout(async () => {
        await this.resubmitOrder(subOrder, symbol);
        this.resubmitTimers.delete(subOrder.id);
      }, this.resubmitDelay);
      
      this.resubmitTimers.set(subOrder.id, timer);
      
      logger.debug('已调度重新提交', {
        subOrderId: subOrder.id,
        resubmitCount,
        delay: this.resubmitDelay
      });
    } catch (error) {
      logger.error('调度重新提交失败', {
        subOrderId: subOrder.id,
        error
      });
      throw error;
    }
  }

  /**
   * 重新提交订单
   */
  private async resubmitOrder(subOrder: SubOrder, symbol: string): Promise<void> {
    try {
      logger.info('开始重新提交子订单', {
        subOrderId: subOrder.id,
        symbol
      });
      
      // 获取父订单信息
      const parentOrder = await this.getParentOrderInfo(subOrder.parentOrderId);
      if (!parentOrder) {
        logger.error('无法获取父订单信息', {
          subOrderId: subOrder.id,
          parentOrderId: subOrder.parentOrderId
        });
        return;
      }
      
      // 重置子订单状态
      await OrderModel.updateSubOrder(subOrder.id, {
        status: 'pending',
        exchangeOrderId: undefined,
        submittedAt: undefined,
        cancelledAt: undefined,
        resubmitCount: (subOrder.resubmitCount || 0) + 1
      });
      
      this.stats.totalResubmitted++;
      
      logger.info('子订单重新提交成功', {
        subOrderId: subOrder.id,
        resubmitCount: (subOrder.resubmitCount || 0) + 1
      });
      
      // 发出重新提交事件
      this.emit('orderResubmitted', {
        subOrder,
        parentOrder,
        resubmitCount: (subOrder.resubmitCount || 0) + 1
      });
    } catch (error) {
      logger.error('重新提交订单失败', {
        subOrderId: subOrder.id,
        symbol,
        error
      });
      
      this.stats.totalFailed++;
      
      // 发出重新提交失败事件
      this.emit('resubmitFailed', {
        subOrder,
        error: (error as Error).message
      });
    }
  }

  /**
   * 获取子订单信息
   */
  private async getSubOrderInfo(subOrderId: string): Promise<SubOrder | null> {
    try {
      // 这里需要实现从数据库获取子订单信息的逻辑
      // 由于OrderModel中可能没有直接的方法，这里先返回null
      // 实际实现时需要添加相应的数据库查询方法
      return null;
    } catch (error) {
      logger.error('获取子订单信息失败', { subOrderId, error });
      return null;
    }
  }

  /**
   * 获取父订单信息
   */
  private async getParentOrderInfo(parentOrderId: string): Promise<Order | null> {
    try {
      return await OrderModel.findById(parentOrderId);
    } catch (error) {
      logger.error('获取父订单信息失败', { parentOrderId, error });
      return null;
    }
  }

  /**
   * 启动定期任务
   */
  private startPeriodicTasks(): void {
    // 每30秒检查一次长时间未更新的已提交订单
    setInterval(async () => {
      if (!this.isRunning) return;
      await this.checkStaleSubmittedOrders();
    }, 30000);
    
    // 每60秒清理过期的定时器
    setInterval(() => {
      if (!this.isRunning) return;
      this.cleanupExpiredTimers();
    }, 60000);
    
    // 每5分钟输出统计信息
    setInterval(() => {
      if (!this.isRunning) return;
      this.logStatistics();
    }, 300000);
  }

  /**
   * 检查长时间未更新的已提交订单
   */
  private async checkStaleSubmittedOrders(): Promise<void> {
    try {
      // 获取超过5分钟未更新的已提交子订单
      const staleSubOrders = await OrderModel.getSubmittedSubOrders(300);
      
      if (staleSubOrders.length > 0) {
        logger.debug('发现长时间未更新的已提交订单', {
          count: staleSubOrders.length
        });
        
        for (const subOrder of staleSubOrders) {
          if (subOrder.exchangeOrderId && !this.checkTimers.has(subOrder.id)) {
            // 获取父订单信息以获取交易对
            const parentOrder = await OrderModel.findById(subOrder.parentOrderId);
            if (parentOrder) {
              // 立即检查这些订单
              await this.checkAndProcess(
                subOrder.id,
                subOrder.exchangeOrderId,
                parentOrder.symbol
              );
            }
          }
        }
      }
    } catch (error) {
      logger.error('检查长时间未更新订单失败', error);
    }
  }

  /**
   * 清理过期的定时器
   */
  private cleanupExpiredTimers(): void {
    const now = Date.now();
    let cleanedCount = 0;
    
    // 这里可以添加更复杂的清理逻辑
    // 比如检查定时器是否对应已完成的订单等
    
    if (cleanedCount > 0) {
      logger.debug('清理过期定时器', { count: cleanedCount });
    }
  }

  /**
   * 输出统计信息
   */
  private logStatistics(): void {
    logger.info('自动撤单重下服务统计', {
      ...this.stats,
      activeCheckTimers: this.checkTimers.size,
      activeResubmitTimers: this.resubmitTimers.size
    });
  }

  /**
   * 清理子订单定时器
   */
  private clearSubOrderTimer(subOrderId: string): void {
    // 清理检查定时器
    const checkTimer = this.checkTimers.get(subOrderId);
    if (checkTimer) {
      clearTimeout(checkTimer);
      this.checkTimers.delete(subOrderId);
    }
    
    // 清理重新提交定时器
    const resubmitTimer = this.resubmitTimers.get(subOrderId);
    if (resubmitTimer) {
      clearTimeout(resubmitTimer);
      this.resubmitTimers.delete(subOrderId);
    }
  }

  /**
   * 清理所有定时器
   */
  private clearAllTimers(): void {
    // 清理检查定时器
    for (const timer of this.checkTimers.values()) {
      clearTimeout(timer);
    }
    this.checkTimers.clear();
    
    // 清理重新提交定时器
    for (const timer of this.resubmitTimers.values()) {
      clearTimeout(timer);
    }
    this.resubmitTimers.clear();
    
    logger.info('所有自动撤单重下定时器已清理');
  }

  /**
   * 获取服务状态
   */
  getStatus(): {
    isRunning: boolean;
    activeCheckTimers: number;
    activeResubmitTimers: number;
    stats: typeof this.stats;
  } {
    return {
      isRunning: this.isRunning,
      activeCheckTimers: this.checkTimers.size,
      activeResubmitTimers: this.resubmitTimers.size,
      stats: { ...this.stats }
    };
  }

  /**
   * 重置统计信息
   */
  resetStats(): void {
    this.stats = {
      totalChecked: 0,
      totalCancelled: 0,
      totalResubmitted: 0,
      totalFailed: 0
    };
    
    logger.info('统计信息已重置');
  }

  /**
   * 清理资源
   */
  async cleanup(): Promise<void> {
    await this.stop();
    this.removeAllListeners();
    
    logger.info('自动撤单重下服务资源已清理');
  }
}

export default AutoCancelResubmitService;