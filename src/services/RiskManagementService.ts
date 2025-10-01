import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';

/**
 * 风险管理配置接口
 */
interface RiskConfig {
  // 最大杠杆倍数
  maxLeverage: number;
  // 最大持仓金额（USDT）
  maxPositionSize: number;
  // 最大日损失限制（USDT）
  maxDailyLoss: number;
  // 最大单笔订单金额（USDT）
  maxOrderSize: number;
  // 强制平仓保证金率
  liquidationMarginRate: number;
  // 风险等级阈值
  riskLevelThresholds: {
    low: number;
    medium: number;
    high: number;
  };
  // 是否启用风险控制
  enabled: boolean;
}

/**
 * 风险评估结果接口
 */
interface RiskAssessment {
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  riskScore: number;
  warnings: string[];
  recommendations: string[];
  canTrade: boolean;
  maxAllowedSize: number;
}

/**
 * 持仓风险信息接口
 */
interface PositionRisk {
  symbol: string;
  side: 'long' | 'short';
  size: number;
  entryPrice: number;
  markPrice: number;
  unrealizedPnl: number;
  marginRatio: number;
  liquidationPrice: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
}

/**
 * 风险管理服务
 * 负责交易风险控制、持仓监控、资金安全等功能
 */
export class RiskManagementService {
  private static instance: RiskManagementService | null = null;
  private redis: RedisService;
  private database: DatabaseService;
  private config: RiskConfig;
  private monitoringInterval: NodeJS.Timeout | null = null;
  private isMonitoring: boolean = false;

  private constructor(redis?: RedisService, database?: DatabaseService) {
    // 创建默认服务实例（如果没有提供）
    this.redis = redis || new RedisService();
    this.database = database || new DatabaseService();
    
    // 默认风险配置
    this.config = {
      maxLeverage: 20,
      maxPositionSize: 10000, // 10000 USDT
      maxDailyLoss: 1000, // 1000 USDT
      maxOrderSize: 5000, // 5000 USDT
      liquidationMarginRate: 0.05, // 5%
      riskLevelThresholds: {
        low: 30,
        medium: 60,
        high: 80
      },
      enabled: true
    };
  }

  /**
   * 获取风险管理服务实例（单例模式）
   */
  static getInstance(redis?: RedisService, database?: DatabaseService): RiskManagementService {
    if (!this.instance) {
      this.instance = new RiskManagementService(redis, database);
    }
    return this.instance;
  }

  /**
   * 初始化风险管理服务
   */
  public async initialize(): Promise<void> {
    try {
      // 从数据库加载风险配置
      await this.loadRiskConfig();
      
      // 启动风险监控
      await this.startRiskMonitoring();
      
      console.log('风险管理服务初始化完成');
    } catch (error) {
      console.error('风险管理服务初始化失败:', error);
      throw error;
    }
  }

  /**
   * 从数据库加载风险配置
   */
  private async loadRiskConfig(): Promise<void> {
    try {
      const configData = await this.database.findOne(
        'system_configs',
        { config_key: 'risk_management' }
      );
      
      if (configData && configData.config_value) {
        this.config = { ...this.config, ...JSON.parse(configData.config_value) };
      }
    } catch (error) {
      console.warn('加载风险配置失败，使用默认配置:', error);
    }
  }

  /**
   * 保存风险配置到数据库
   */
  public async saveRiskConfig(config: Partial<RiskConfig>): Promise<void> {
    try {
      this.config = { ...this.config, ...config };
      
      await this.database.upsert(
        'system_configs',
        { config_key: 'risk_management' },
        {
          config_key: 'risk_management',
          config_value: JSON.stringify(this.config),
          updated_at: new Date()
        }
      );
      
      // 更新Redis缓存
      await this.redis.set(
        'risk:config',
        JSON.stringify(this.config),
        3600 // 1小时过期
      );
    } catch (error) {
      console.error('保存风险配置失败:', error);
      throw error;
    }
  }

  /**
   * 获取风险配置
   */
  public getRiskConfig(): RiskConfig {
    return { ...this.config };
  }

  /**
   * 评估交易风险
   */
  public async assessTradeRisk(
    userId: number,
    symbol: string,
    side: 'buy' | 'sell',
    quantity: number,
    price: number,
    leverage: number = 1
  ): Promise<RiskAssessment> {
    try {
      if (!this.config.enabled) {
        return {
          riskLevel: 'low',
          riskScore: 0,
          warnings: [],
          recommendations: [],
          canTrade: true,
          maxAllowedSize: quantity
        };
      }

      const warnings: string[] = [];
      const recommendations: string[] = [];
      let riskScore = 0;
      let maxAllowedSize = quantity;

      // 检查杠杆倍数
      if (leverage > this.config.maxLeverage) {
        warnings.push(`杠杆倍数 ${leverage}x 超过最大限制 ${this.config.maxLeverage}x`);
        riskScore += 30;
      }

      // 检查订单金额
      const orderValue = quantity * price;
      if (orderValue > this.config.maxOrderSize) {
        warnings.push(`订单金额 ${orderValue.toFixed(2)} USDT 超过最大限制 ${this.config.maxOrderSize} USDT`);
        maxAllowedSize = this.config.maxOrderSize / price;
        riskScore += 25;
      }

      // 检查当前持仓风险
      const positionRisk = await this.getPositionRisk(userId, symbol);
      if (positionRisk) {
        if (positionRisk.marginRatio > 0.8) {
          warnings.push('当前持仓保证金率过高，存在强制平仓风险');
          riskScore += 40;
        }
        
        if (positionRisk.riskLevel === 'high' || positionRisk.riskLevel === 'critical') {
          warnings.push('当前持仓风险等级较高');
          riskScore += 35;
        }
      }

      // 检查日损失限制
      const dailyPnl = await this.getDailyPnL(userId);
      if (dailyPnl < -this.config.maxDailyLoss) {
        warnings.push(`今日损失 ${Math.abs(dailyPnl).toFixed(2)} USDT 已达到限制`);
        riskScore += 50;
      }

      // 检查账户余额
      const accountInfo = await this.getAccountRisk(userId);
      if (accountInfo.availableBalance < orderValue * 0.1) {
        warnings.push('账户可用余额不足，建议增加保证金');
        riskScore += 30;
      }

      // 生成建议
      if (riskScore > 50) {
        recommendations.push('建议降低交易量或杠杆倍数');
      }
      if (leverage > 10) {
        recommendations.push('高杠杆交易风险较大，建议谨慎操作');
      }
      if (warnings.length > 0) {
        recommendations.push('建议在风险降低后再进行交易');
      }

      // 确定风险等级
      let riskLevel: 'low' | 'medium' | 'high' | 'critical';
      if (riskScore >= 80) {
        riskLevel = 'critical';
      } else if (riskScore >= this.config.riskLevelThresholds.high) {
        riskLevel = 'high';
      } else if (riskScore >= this.config.riskLevelThresholds.medium) {
        riskLevel = 'medium';
      } else {
        riskLevel = 'low';
      }

      const canTrade = riskLevel !== 'critical' && riskScore < 90;

      return {
        riskLevel,
        riskScore,
        warnings,
        recommendations,
        canTrade,
        maxAllowedSize
      };
    } catch (error) {
      console.error('风险评估失败:', error);
      // 发生错误时采用保守策略
      return {
        riskLevel: 'high',
        riskScore: 80,
        warnings: ['风险评估系统异常，建议暂停交易'],
        recommendations: ['请联系技术支持'],
        canTrade: false,
        maxAllowedSize: 0
      };
    }
  }

  /**
   * 获取持仓风险信息
   */
  public async getPositionRisk(userId: number, symbol?: string): Promise<PositionRisk | PositionRisk[] | null> {
    try {
      const cacheKey = `risk:position:${userId}${symbol ? `:${symbol}` : ''}`;
      const cached = await this.redis.get(cacheKey);
      
      if (cached) {
        return JSON.parse(cached);
      }

      // 从数据库获取持仓信息
      const whereClause = symbol 
        ? { user_id: userId, symbol, status: 'open' }
        : { user_id: userId, status: 'open' };
        
      const positions = await this.database.findMany('positions', whereClause);
      
      if (positions.length === 0) {
        return null;
      }

      const positionRisks: PositionRisk[] = [];
      
      for (const position of positions) {
        // 获取当前标记价格
        const markPrice = await this.getMarkPrice(position.symbol);
        
        // 计算未实现盈亏
        const unrealizedPnl = this.calculateUnrealizedPnL(
          position.side,
          position.quantity,
          position.entry_price,
          markPrice
        );
        
        // 计算保证金率
        const marginRatio = this.calculateMarginRatio(
          position.margin,
          unrealizedPnl
        );
        
        // 计算强制平仓价格
        const liquidationPrice = this.calculateLiquidationPrice(
          position.side,
          position.entry_price,
          position.leverage,
          this.config.liquidationMarginRate
        );
        
        // 确定风险等级
        let riskLevel: 'low' | 'medium' | 'high' | 'critical';
        if (marginRatio > 0.9) {
          riskLevel = 'critical';
        } else if (marginRatio > 0.8) {
          riskLevel = 'high';
        } else if (marginRatio > 0.6) {
          riskLevel = 'medium';
        } else {
          riskLevel = 'low';
        }
        
        positionRisks.push({
          symbol: position.symbol,
          side: position.side,
          size: position.quantity,
          entryPrice: position.entry_price,
          markPrice,
          unrealizedPnl,
          marginRatio,
          liquidationPrice,
          riskLevel
        });
      }
      
      const result = symbol ? positionRisks[0] || null : positionRisks;
      
      // 缓存结果
      await this.redis.set(cacheKey, JSON.stringify(result), 30); // 30秒缓存
      
      return result;
    } catch (error) {
      console.error('获取持仓风险失败:', error);
      return null;
    }
  }

  /**
   * 获取账户风险信息
   */
  public async getAccountRisk(userId: number): Promise<any> {
    try {
      const cacheKey = `risk:account:${userId}`;
      const cached = await this.redis.get(cacheKey);
      
      if (cached) {
        return JSON.parse(cached);
      }

      // 获取账户资产信息
      const assets = await this.database.findMany(
        'account_assets',
        { user_id: userId }
      );
      
      let totalBalance = 0;
      let availableBalance = 0;
      let usedMargin = 0;
      
      for (const asset of assets) {
        if (asset.asset === 'USDT') {
          totalBalance = asset.balance;
          availableBalance = asset.available;
          usedMargin = asset.locked;
          break;
        }
      }
      
      // 计算总未实现盈亏
      const positions = await this.getPositionRisk(userId) as PositionRisk[];
      const totalUnrealizedPnl = positions ? 
        positions.reduce((sum, pos) => sum + pos.unrealizedPnl, 0) : 0;
      
      // 计算账户风险指标
      const accountValue = totalBalance + totalUnrealizedPnl;
      const marginRatio = usedMargin > 0 ? usedMargin / accountValue : 0;
      const freeMarginRatio = availableBalance / accountValue;
      
      const result = {
        totalBalance,
        availableBalance,
        usedMargin,
        totalUnrealizedPnl,
        accountValue,
        marginRatio,
        freeMarginRatio,
        riskLevel: marginRatio > 0.8 ? 'high' : marginRatio > 0.6 ? 'medium' : 'low'
      };
      
      // 缓存结果
      await this.redis.set(cacheKey, JSON.stringify(result), 60); // 1分钟缓存
      
      return result;
    } catch (error) {
      console.error('获取账户风险失败:', error);
      return {
        totalBalance: 0,
        availableBalance: 0,
        usedMargin: 0,
        totalUnrealizedPnl: 0,
        accountValue: 0,
        marginRatio: 0,
        freeMarginRatio: 0,
        riskLevel: 'high'
      };
    }
  }

  /**
   * 获取日盈亏
   */
  public async getDailyPnL(userId: number): Promise<number> {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      const trades = await this.database.query(
        `SELECT SUM(realized_pnl) as daily_pnl 
         FROM trade_records 
         WHERE user_id = $1 AND created_at >= $2`,
        [userId, today]
      );
      
      return trades[0]?.daily_pnl || 0;
    } catch (error) {
      console.error('获取日盈亏失败:', error);
      return 0;
    }
  }

  /**
   * 启动风险监控
   */
  private async startRiskMonitoring(): Promise<void> {
    if (this.isMonitoring) {
      return;
    }
    
    this.isMonitoring = true;
    
    // 每30秒检查一次风险状况
    this.monitoringInterval = setInterval(async () => {
      try {
        await this.checkAllPositionsRisk();
      } catch (error) {
        console.error('风险监控检查失败:', error);
      }
    }, 30000);
    
    console.log('风险监控已启动');
  }

  /**
   * 停止风险监控
   */
  public async stopRiskMonitoring(): Promise<void> {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }
    
    this.isMonitoring = false;
    console.log('风险监控已停止');
  }

  /**
   * 检查所有持仓风险
   */
  private async checkAllPositionsRisk(): Promise<void> {
    try {
      // 获取所有开仓用户
      const users = await this.database.query(
        'SELECT DISTINCT user_id FROM positions WHERE status = $1',
        ['open']
      );
      
      for (const user of users) {
        const positionRisks = await this.getPositionRisk(user.user_id) as PositionRisk[];
        
        if (positionRisks && positionRisks.length > 0) {
          for (const risk of positionRisks) {
            if (risk.riskLevel === 'critical') {
              // 发送风险警告
              await this.sendRiskAlert(user.user_id, risk);
              
              // 记录风险事件
              await this.logRiskEvent(user.user_id, 'critical_risk', {
                symbol: risk.symbol,
                marginRatio: risk.marginRatio,
                liquidationPrice: risk.liquidationPrice
              });
            }
          }
        }
      }
    } catch (error) {
      console.error('检查持仓风险失败:', error);
    }
  }

  /**
   * 发送风险警告
   */
  private async sendRiskAlert(userId: number, risk: PositionRisk): Promise<void> {
    try {
      const alertData = {
        userId,
        type: 'risk_alert',
        level: risk.riskLevel,
        message: `持仓 ${risk.symbol} 风险等级: ${risk.riskLevel}，保证金率: ${(risk.marginRatio * 100).toFixed(2)}%`,
        data: risk,
        timestamp: new Date().toISOString()
      };
      
      // 发布到Redis供前端订阅
      await this.redis.publish(`user:${userId}:alerts`, JSON.stringify(alertData));
      
      // 保存到数据库
      await this.database.insert('user_alerts', {
        user_id: userId,
        alert_type: 'risk_alert',
        alert_level: risk.riskLevel,
        message: alertData.message,
        alert_data: JSON.stringify(risk),
        created_at: new Date()
      });
    } catch (error) {
      console.error('发送风险警告失败:', error);
    }
  }

  /**
   * 记录风险事件
   */
  private async logRiskEvent(userId: number, eventType: string, data: any): Promise<void> {
    try {
      await this.database.insert('operation_logs', {
        user_id: userId,
        operation_type: 'risk_event',
        operation_data: JSON.stringify({ eventType, ...data }),
        ip_address: '127.0.0.1',
        user_agent: 'RiskManagementService',
        created_at: new Date()
      });
    } catch (error) {
      console.error('记录风险事件失败:', error);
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
      
      // 如果缓存中没有，返回一个默认值或从API获取
      return 0;
    } catch (error) {
      console.error('获取标记价格失败:', error);
      return 0;
    }
  }

  /**
   * 计算未实现盈亏
   */
  private calculateUnrealizedPnL(
    side: string,
    quantity: number,
    entryPrice: number,
    markPrice: number
  ): number {
    if (markPrice === 0) return 0;
    
    const priceDiff = markPrice - entryPrice;
    return side === 'long' ? priceDiff * quantity : -priceDiff * quantity;
  }

  /**
   * 计算保证金率
   */
  private calculateMarginRatio(margin: number, unrealizedPnl: number): number {
    const accountValue = margin + unrealizedPnl;
    return accountValue > 0 ? margin / accountValue : 1;
  }

  /**
   * 计算强制平仓价格
   */
  private calculateLiquidationPrice(
    side: string,
    entryPrice: number,
    leverage: number,
    marginRate: number
  ): number {
    const factor = (1 - marginRate) / leverage;
    
    if (side === 'long') {
      return entryPrice * (1 - factor);
    } else {
      return entryPrice * (1 + factor);
    }
  }

  /**
   * 获取风险统计信息
   */
  public async getRiskStatistics(userId?: number): Promise<any> {
    try {
      const whereClause = userId ? { user_id: userId } : {};
      
      // 获取风险事件统计
      const riskEvents = await this.database.query(
        `SELECT 
           operation_data->>'eventType' as event_type,
           COUNT(*) as count
         FROM operation_logs 
         WHERE operation_type = 'risk_event'
         ${userId ? 'AND user_id = $1' : ''}
         AND created_at >= NOW() - INTERVAL '24 hours'
         GROUP BY operation_data->>'eventType'`,
        userId ? [userId] : []
      );
      
      // 获取当前高风险持仓数量
      const highRiskPositions = await this.database.query(
        `SELECT COUNT(*) as count
         FROM positions p
         WHERE p.status = 'open'
         ${userId ? 'AND p.user_id = $1' : ''}`,
        userId ? [userId] : []
      );
      
      return {
        riskEvents: riskEvents.reduce((acc, event) => {
          acc[event.event_type] = parseInt(event.count);
          return acc;
        }, {}),
        highRiskPositionsCount: parseInt(highRiskPositions[0]?.count || '0'),
        monitoringStatus: this.isMonitoring ? 'active' : 'inactive',
        lastCheck: new Date().toISOString()
      };
    } catch (error) {
      console.error('获取风险统计失败:', error);
      return {
        riskEvents: {},
        highRiskPositionsCount: 0,
        monitoringStatus: 'error',
        lastCheck: new Date().toISOString()
      };
    }
  }
}