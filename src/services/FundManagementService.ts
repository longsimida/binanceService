import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';

/**
 * 资金管理配置接口
 */
interface FundConfig {
  // 最小账户余额（USDT）
  minAccountBalance: number;
  // 单笔交易最大资金占比
  maxTradeRatio: number;
  // 保证金安全系数
  marginSafetyFactor: number;
  // 自动补充保证金阈值
  autoMarginThreshold: number;
  // 是否启用自动资金管理
  autoManagementEnabled: boolean;
  // 风险资金分配比例
  riskAllocationRatio: {
    conservative: number; // 保守型
    moderate: number;     // 稳健型
    aggressive: number;   // 激进型
  };
}

/**
 * 资金分配建议接口
 */
interface FundAllocation {
  totalBalance: number;
  availableForTrading: number;
  reservedFunds: number;
  maxPositionSize: number;
  recommendedLeverage: number;
  riskLevel: 'conservative' | 'moderate' | 'aggressive';
  allocations: {
    trading: number;
    reserve: number;
    emergency: number;
  };
}

/**
 * 资金流水记录接口
 */
interface FundTransaction {
  id?: number;
  userId: number;
  type: 'deposit' | 'withdraw' | 'trade' | 'fee' | 'pnl' | 'margin' | 'transfer';
  amount: number;
  asset: string;
  balance: number;
  description: string;
  relatedOrderId?: string;
  createdAt: Date;
}

/**
 * 资金管理服务
 * 负责账户资金管理、风险控制、资金分配等功能
 */
export class FundManagementService {
  private static instance: FundManagementService | null = null;
  private redis: RedisService;
  private database: DatabaseService;
  private config: FundConfig;
  private monitoringInterval: NodeJS.Timeout | null = null;
  private isMonitoring: boolean = false;

  private constructor(redis?: RedisService, database?: DatabaseService) {
    // 创建默认服务实例（如果没有提供）
    this.redis = redis || new RedisService();
    this.database = database || new DatabaseService();
    
    // 默认资金管理配置
    this.config = {
      minAccountBalance: 100, // 100 USDT
      maxTradeRatio: 0.1, // 10%
      marginSafetyFactor: 2.0, // 2倍安全系数
      autoMarginThreshold: 0.3, // 30%保证金率时自动补充
      autoManagementEnabled: true,
      riskAllocationRatio: {
        conservative: 0.05, // 5%
        moderate: 0.1,      // 10%
        aggressive: 0.2     // 20%
      }
    };
  }

  /**
   * 获取资金管理服务实例（单例模式）
   */
  static getInstance(redis?: RedisService, database?: DatabaseService): FundManagementService {
    if (!this.instance) {
      this.instance = new FundManagementService(redis, database);
    }
    return this.instance;
  }

  /**
   * 初始化资金管理服务
   */
  public async initialize(): Promise<void> {
    try {
      // 从数据库加载资金管理配置
      await this.loadFundConfig();
      
      // 启动资金监控
      await this.startFundMonitoring();
      
      console.log('资金管理服务初始化完成');
    } catch (error) {
      console.error('资金管理服务初始化失败:', error);
      throw error;
    }
  }

  /**
   * 从数据库加载资金管理配置
   */
  private async loadFundConfig(): Promise<void> {
    try {
      const configData = await this.database.findOne(
        'system_configs',
        { config_key: 'fund_management' }
      );
      
      if (configData && configData.config_value) {
        this.config = { ...this.config, ...JSON.parse(configData.config_value) };
      }
    } catch (error) {
      console.warn('加载资金管理配置失败，使用默认配置:', error);
    }
  }

  /**
   * 保存资金管理配置
   */
  public async saveFundConfig(config: Partial<FundConfig>): Promise<void> {
    try {
      this.config = { ...this.config, ...config };
      
      await this.database.upsert(
        'system_configs',
        { config_key: 'fund_management' },
        {
          config_key: 'fund_management',
          config_value: JSON.stringify(this.config),
          updated_at: new Date()
        }
      );
      
      // 更新Redis缓存
      await this.redis.set(
        'fund:config',
        JSON.stringify(this.config),
        3600 // 1小时过期
      );
    } catch (error) {
      console.error('保存资金管理配置失败:', error);
      throw error;
    }
  }

  /**
   * 获取资金管理配置
   */
  public getFundConfig(): FundConfig {
    return { ...this.config };
  }

  /**
   * 获取账户资金信息
   */
  public async getAccountFunds(userId: number): Promise<any> {
    try {
      const cacheKey = `fund:account:${userId}`;
      const cached = await this.redis.get(cacheKey);
      
      if (cached) {
        return JSON.parse(cached);
      }

      // 获取账户资产
      const assets = await this.database.findMany(
        'account_assets',
        { user_id: userId }
      );
      
      let totalBalance = 0;
      let availableBalance = 0;
      let lockedBalance = 0;
      
      const assetDetails: any = {};
      
      for (const asset of assets) {
        assetDetails[asset.asset] = {
          balance: asset.balance,
          available: asset.available,
          locked: asset.locked
        };
        
        if (asset.asset === 'USDT') {
          totalBalance = asset.balance;
          availableBalance = asset.available;
          lockedBalance = asset.locked;
        }
      }
      
      // 获取未实现盈亏
      const unrealizedPnl = await this.getUnrealizedPnL(userId);
      
      // 计算净值
      const netWorth = totalBalance + unrealizedPnl;
      
      const result = {
        totalBalance,
        availableBalance,
        lockedBalance,
        unrealizedPnl,
        netWorth,
        assets: assetDetails,
        marginRatio: lockedBalance > 0 ? lockedBalance / netWorth : 0,
        freeMarginRatio: availableBalance / netWorth
      };
      
      // 缓存结果
      await this.redis.set(cacheKey, JSON.stringify(result), 60); // 1分钟缓存
      
      return result;
    } catch (error) {
      console.error('获取账户资金信息失败:', error);
      return {
        totalBalance: 0,
        availableBalance: 0,
        lockedBalance: 0,
        unrealizedPnl: 0,
        netWorth: 0,
        assets: {},
        marginRatio: 0,
        freeMarginRatio: 0
      };
    }
  }

  /**
   * 计算资金分配建议
   */
  public async calculateFundAllocation(
    userId: number,
    riskLevel: 'conservative' | 'moderate' | 'aggressive' = 'moderate'
  ): Promise<FundAllocation> {
    try {
      const accountFunds = await this.getAccountFunds(userId);
      const { totalBalance, availableBalance } = accountFunds;
      
      // 根据风险等级确定分配比例
      const riskRatio = this.config.riskAllocationRatio[riskLevel];
      
      // 计算各部分资金分配
      const tradingFunds = totalBalance * riskRatio;
      const reserveFunds = totalBalance * 0.3; // 30%作为储备资金
      const emergencyFunds = totalBalance * 0.1; // 10%作为紧急资金
      
      // 计算最大持仓规模
      const maxPositionSize = Math.min(
        tradingFunds,
        totalBalance * this.config.maxTradeRatio
      );
      
      // 推荐杠杆倍数
      let recommendedLeverage = 1;
      if (riskLevel === 'conservative') {
        recommendedLeverage = 2;
      } else if (riskLevel === 'moderate') {
        recommendedLeverage = 5;
      } else {
        recommendedLeverage = 10;
      }
      
      return {
        totalBalance,
        availableForTrading: Math.min(tradingFunds, availableBalance),
        reservedFunds: reserveFunds,
        maxPositionSize,
        recommendedLeverage,
        riskLevel,
        allocations: {
          trading: tradingFunds,
          reserve: reserveFunds,
          emergency: emergencyFunds
        }
      };
    } catch (error) {
      console.error('计算资金分配失败:', error);
      throw error;
    }
  }

  /**
   * 检查交易资金是否充足
   */
  public async checkTradeFunds(
    userId: number,
    symbol: string,
    quantity: number,
    price: number,
    leverage: number = 1
  ): Promise<{ sufficient: boolean; required: number; available: number; message?: string }> {
    try {
      const accountFunds = await this.getAccountFunds(userId);
      const { availableBalance } = accountFunds;
      
      // 计算所需保证金
      const notionalValue = quantity * price;
      const requiredMargin = notionalValue / leverage;
      
      // 加上安全系数
      const safeRequiredMargin = requiredMargin * this.config.marginSafetyFactor;
      
      const sufficient = availableBalance >= safeRequiredMargin;
      
      let message;
      if (!sufficient) {
        const shortage = safeRequiredMargin - availableBalance;
        message = `资金不足，还需要 ${shortage.toFixed(2)} USDT`;
      }
      
      return {
        sufficient,
        required: safeRequiredMargin,
        available: availableBalance,
        message
      };
    } catch (error) {
      console.error('检查交易资金失败:', error);
      return {
        sufficient: false,
        required: 0,
        available: 0,
        message: '资金检查失败'
      };
    }
  }

  /**
   * 记录资金流水
   */
  public async recordFundTransaction(transaction: Omit<FundTransaction, 'id' | 'createdAt'>): Promise<void> {
    try {
      // 插入数据库
      await this.database.insert('fund_transactions', {
        user_id: transaction.userId,
        transaction_type: transaction.type,
        amount: transaction.amount,
        asset: transaction.asset,
        balance: transaction.balance,
        description: transaction.description,
        related_order_id: transaction.relatedOrderId,
        created_at: new Date()
      });
      
      // 更新Redis缓存
      const cacheKey = `fund:transactions:${transaction.userId}`;
      const transactions = await this.redis.lrange(cacheKey, 0, 99) || [];
      
      transactions.unshift(JSON.stringify({
        ...transaction,
        createdAt: new Date()
      }));
      
      // 保持最近100条记录
      await this.redis.ltrim(cacheKey, 0, 99);
      await this.redis.lpush(cacheKey, JSON.stringify({
        ...transaction,
        createdAt: new Date()
      }));
      await this.redis.expire(cacheKey, 86400); // 24小时过期
      
      // 清除账户资金缓存
      await this.redis.del(`fund:account:${transaction.userId}`);
    } catch (error) {
      console.error('记录资金流水失败:', error);
      throw error;
    }
  }

  /**
   * 获取资金流水记录
   */
  public async getFundTransactions(
    userId: number,
    limit: number = 50,
    offset: number = 0,
    type?: string
  ): Promise<FundTransaction[]> {
    try {
      let whereClause = 'user_id = $1';
      const params: any[] = [userId];
      
      if (type) {
        whereClause += ' AND transaction_type = $2';
        params.push(type);
      }
      
      const transactions = await this.database.query(
        `SELECT * FROM fund_transactions 
         WHERE ${whereClause}
         ORDER BY created_at DESC 
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      );
      
      return transactions.map(tx => ({
        id: tx.id,
        userId: tx.user_id,
        type: tx.transaction_type,
        amount: tx.amount,
        asset: tx.asset,
        balance: tx.balance,
        description: tx.description,
        relatedOrderId: tx.related_order_id,
        createdAt: tx.created_at
      }));
    } catch (error) {
      console.error('获取资金流水失败:', error);
      return [];
    }
  }

  /**
   * 自动补充保证金
   */
  public async autoMarginCall(userId: number, symbol: string): Promise<boolean> {
    try {
      if (!this.config.autoManagementEnabled) {
        return false;
      }
      
      const accountFunds = await this.getAccountFunds(userId);
      const { availableBalance, marginRatio } = accountFunds;
      
      // 检查是否需要补充保证金
      if (marginRatio < this.config.autoMarginThreshold) {
        return false;
      }
      
      // 获取持仓信息
      const position = await this.database.findOne(
        'positions',
        { user_id: userId, symbol, status: 'open' }
      );
      
      if (!position) {
        return false;
      }
      
      // 计算需要补充的保证金
      const currentMargin = position.margin;
      const targetMarginRatio = 0.5; // 目标保证金率50%
      const positionValue = position.quantity * position.entry_price;
      const targetMargin = positionValue * targetMarginRatio;
      const additionalMargin = targetMargin - currentMargin;
      
      if (additionalMargin <= 0 || additionalMargin > availableBalance) {
        return false;
      }
      
      // 执行保证金补充
      await this.database.update(
        'positions',
        { id: position.id },
        { 
          margin: currentMargin + additionalMargin,
          updated_at: new Date()
        }
      );
      
      // 更新账户资产
      await this.database.query(
        `UPDATE account_assets 
         SET available = available - $1, locked = locked + $1, updated_at = NOW()
         WHERE user_id = $2 AND asset = 'USDT'`,
        [additionalMargin, userId]
      );
      
      // 记录资金流水
      await this.recordFundTransaction({
        userId,
        type: 'margin',
        amount: -additionalMargin,
        asset: 'USDT',
        balance: availableBalance - additionalMargin,
        description: `自动补充保证金 - ${symbol}`,
        relatedOrderId: position.id.toString()
      });
      
      console.log(`用户 ${userId} 自动补充保证金 ${additionalMargin} USDT`);
      return true;
    } catch (error) {
      console.error('自动补充保证金失败:', error);
      return false;
    }
  }

  /**
   * 获取未实现盈亏
   */
  private async getUnrealizedPnL(userId: number): Promise<number> {
    try {
      const positions = await this.database.findMany(
        'positions',
        { user_id: userId, status: 'open' }
      );
      
      let totalUnrealizedPnl = 0;
      
      for (const position of positions) {
        // 获取当前标记价格
        const markPrice = await this.getMarkPrice(position.symbol);
        
        if (markPrice > 0) {
          const priceDiff = markPrice - position.entry_price;
          const unrealizedPnl = position.side === 'long' 
            ? priceDiff * position.quantity
            : -priceDiff * position.quantity;
          
          totalUnrealizedPnl += unrealizedPnl;
        }
      }
      
      return totalUnrealizedPnl;
    } catch (error) {
      console.error('获取未实现盈亏失败:', error);
      return 0;
    }
  }

  /**
   * 获取标记价格
   */
  private async getMarkPrice(symbol: string): Promise<number> {
    try {
      const cached = await this.redis.get(`market:mark_price:${symbol}`);
      if (cached) {
        return parseFloat(cached);
      }
      return 0;
    } catch (error) {
      console.error('获取标记价格失败:', error);
      return 0;
    }
  }

  /**
   * 启动资金监控
   */
  private async startFundMonitoring(): Promise<void> {
    if (this.isMonitoring) {
      return;
    }
    
    this.isMonitoring = true;
    
    // 每分钟检查一次资金状况
    this.monitoringInterval = setInterval(async () => {
      try {
        await this.checkAllAccountsFunds();
      } catch (error) {
        console.error('资金监控检查失败:', error);
      }
    }, 60000);
    
    console.log('资金监控已启动');
  }

  /**
   * 停止资金监控
   */
  public async stopFundMonitoring(): Promise<void> {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }
    
    this.isMonitoring = false;
    console.log('资金监控已停止');
  }

  /**
   * 检查所有账户资金状况
   */
  private async checkAllAccountsFunds(): Promise<void> {
    try {
      // 获取所有有持仓的用户
      const users = await this.database.query(
        'SELECT DISTINCT user_id FROM positions WHERE status = $1',
        ['open']
      );
      
      for (const user of users) {
        const accountFunds = await this.getAccountFunds(user.user_id);
        
        // 检查账户余额是否低于最小要求
        if (accountFunds.totalBalance < this.config.minAccountBalance) {
          await this.sendLowBalanceAlert(user.user_id, accountFunds.totalBalance);
        }
        
        // 检查保证金率是否过高
        if (accountFunds.marginRatio > this.config.autoMarginThreshold) {
          // 尝试自动补充保证金
          const positions = await this.database.findMany(
            'positions',
            { user_id: user.user_id, status: 'open' }
          );
          
          for (const position of positions) {
            await this.autoMarginCall(user.user_id, position.symbol);
          }
        }
      }
    } catch (error) {
      console.error('检查账户资金状况失败:', error);
    }
  }

  /**
   * 发送余额不足警告
   */
  private async sendLowBalanceAlert(userId: number, balance: number): Promise<void> {
    try {
      const alertData = {
        userId,
        type: 'low_balance_alert',
        level: 'warning',
        message: `账户余额不足，当前余额: ${balance.toFixed(2)} USDT，建议充值`,
        data: { balance, minRequired: this.config.minAccountBalance },
        timestamp: new Date().toISOString()
      };
      
      // 发布到Redis供前端订阅
      await this.redis.publish(`user:${userId}:alerts`, JSON.stringify(alertData));
      
      // 保存到数据库
      await this.database.insert('user_alerts', {
        user_id: userId,
        alert_type: 'low_balance_alert',
        alert_level: 'warning',
        message: alertData.message,
        alert_data: JSON.stringify(alertData.data),
        created_at: new Date()
      });
    } catch (error) {
      console.error('发送余额不足警告失败:', error);
    }
  }

  /**
   * 获取资金统计信息
   */
  public async getFundStatistics(userId?: number): Promise<any> {
    try {
      const whereClause = userId ? 'WHERE user_id = $1' : '';
      const params = userId ? [userId] : [];
      
      // 获取资金流水统计
      const transactionStats = await this.database.query(
        `SELECT 
           transaction_type,
           COUNT(*) as count,
           SUM(amount) as total_amount
         FROM fund_transactions 
         ${whereClause}
         AND created_at >= NOW() - INTERVAL '24 hours'
         GROUP BY transaction_type`,
        params
      );
      
      // 获取当前总资产
      const totalAssets = await this.database.query(
        `SELECT 
           SUM(balance) as total_balance,
           SUM(available) as total_available,
           SUM(locked) as total_locked
         FROM account_assets 
         WHERE asset = 'USDT'
         ${userId ? 'AND user_id = $1' : ''}`,
        params
      );
      
      return {
        transactionStats: transactionStats.reduce((acc, stat) => {
          acc[stat.transaction_type] = {
            count: parseInt(stat.count),
            totalAmount: parseFloat(stat.total_amount || '0')
          };
          return acc;
        }, {}),
        totalAssets: {
          balance: parseFloat(totalAssets[0]?.total_balance || '0'),
          available: parseFloat(totalAssets[0]?.total_available || '0'),
          locked: parseFloat(totalAssets[0]?.total_locked || '0')
        },
        monitoringStatus: this.isMonitoring ? 'active' : 'inactive',
        lastCheck: new Date().toISOString()
      };
    } catch (error) {
      console.error('获取资金统计失败:', error);
      return {
        transactionStats: {},
        totalAssets: { balance: 0, available: 0, locked: 0 },
        monitoringStatus: 'error',
        lastCheck: new Date().toISOString()
      };
    }
  }
}