import { database } from './database';
import { User, TradingConfig, RiskRule } from '../types';
import { logger } from '../utils/logger';
import crypto from 'crypto';

/**
 * 用户模型类
 */
export class UserModel {
  /**
   * 创建新用户
   */
  static async create(userData: {
    username: string;
    apiKey: string;
    apiSecret: string;
  }): Promise<User> {
    try {
      // 加密API密钥
      const encryptedApiKey = this.encryptApiKey(userData.apiKey);
      const encryptedApiSecret = this.encryptApiKey(userData.apiSecret);
      
      const result = await database.query(
        `INSERT INTO users (username, api_key, api_secret) 
         VALUES ($1, $2, $3) 
         RETURNING id, username, created_at, updated_at`,
        [userData.username, encryptedApiKey, encryptedApiSecret]
      );
      
      const user = result.rows[0];
      logger.info('用户创建成功', { userId: user.id, username: user.username });
      
      return {
        id: user.id,
        username: user.username,
        apiKey: userData.apiKey, // 返回原始密钥（仅用于验证）
        apiSecret: userData.apiSecret,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    } catch (error) {
      logger.error('创建用户失败', { username: userData.username, error });
      throw error;
    }
  }
  
  /**
   * 根据用户名查找用户
   */
  static async findByUsername(username: string): Promise<User | null> {
    try {
      const result = await database.query(
        'SELECT * FROM users WHERE username = $1',
        [username]
      );
      
      if (result.rows.length === 0) {
        return null;
      }
      
      const user = result.rows[0];
      return {
        id: user.id,
        username: user.username,
        apiKey: this.decryptApiKey(user.api_key),
        apiSecret: this.decryptApiKey(user.api_secret),
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    } catch (error) {
      logger.error('查找用户失败', { username, error });
      throw error;
    }
  }
  
  /**
   * 根据ID查找用户
   */
  static async findById(id: string): Promise<User | null> {
    try {
      const result = await database.query(
        'SELECT * FROM users WHERE id = $1',
        [id]
      );
      
      if (result.rows.length === 0) {
        return null;
      }
      
      const user = result.rows[0];
      return {
        id: user.id,
        username: user.username,
        apiKey: this.decryptApiKey(user.api_key),
        apiSecret: this.decryptApiKey(user.api_secret),
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    } catch (error) {
      logger.error('查找用户失败', { id, error });
      throw error;
    }
  }
  
  /**
   * 更新用户API密钥
   */
  static async updateApiKeys(id: string, apiKey: string, apiSecret: string): Promise<boolean> {
    try {
      const encryptedApiKey = this.encryptApiKey(apiKey);
      const encryptedApiSecret = this.encryptApiKey(apiSecret);
      
      const result = await database.query(
        `UPDATE users 
         SET api_key = $1, api_secret = $2, updated_at = NOW() 
         WHERE id = $3`,
        [encryptedApiKey, encryptedApiSecret, id]
      );
      
      const success = result.rowCount > 0;
      if (success) {
        logger.info('用户API密钥更新成功', { userId: id });
      }
      
      return success;
    } catch (error) {
      logger.error('更新用户API密钥失败', { userId: id, error });
      throw error;
    }
  }
  
  /**
   * 删除用户
   */
  static async delete(id: string): Promise<boolean> {
    try {
      const result = await database.query(
        'DELETE FROM users WHERE id = $1',
        [id]
      );
      
      const success = result.rowCount > 0;
      if (success) {
        logger.info('用户删除成功', { userId: id });
      }
      
      return success;
    } catch (error) {
      logger.error('删除用户失败', { userId: id, error });
      throw error;
    }
  }
  
  /**
   * 获取用户的交易配置
   */
  static async getTradingConfigs(userId: string): Promise<TradingConfig[]> {
    try {
      const result = await database.query(
        `SELECT tc.*, 
                COALESCE(
                  json_agg(
                    json_build_object(
                      'id', rr.id,
                      'ruleType', rr.rule_type,
                      'thresholdValue', rr.threshold_value,
                      'action', rr.action,
                      'enabled', rr.enabled
                    )
                  ) FILTER (WHERE rr.id IS NOT NULL), 
                  '[]'
                ) as risk_rules
         FROM trading_configs tc
         LEFT JOIN risk_rules rr ON tc.id = rr.config_id
         WHERE tc.user_id = $1
         GROUP BY tc.id
         ORDER BY tc.created_at DESC`,
        [userId]
      );
      
      return result.rows.map(row => ({
        id: row.id,
        userId: row.user_id,
        symbol: row.symbol,
        maxPositionValue: parseFloat(row.max_position_value),
        leverage: row.leverage,
        orderIntervalSeconds: row.order_interval_seconds,
        autoTradingEnabled: row.auto_trading_enabled,
        riskRules: row.risk_rules,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }));
    } catch (error) {
      logger.error('获取用户交易配置失败', { userId, error });
      throw error;
    }
  }
  
  /**
   * 创建交易配置
   */
  static async createTradingConfig(config: {
    userId: string;
    symbol: string;
    maxPositionValue: number;
    leverage: number;
    orderIntervalSeconds: number;
    autoTradingEnabled: boolean;
    riskRules?: RiskRule[];
  }): Promise<TradingConfig> {
    return await database.transaction(async (client) => {
      try {
        // 创建交易配置
        const configResult = await client.query(
          `INSERT INTO trading_configs 
           (user_id, symbol, max_position_value, leverage, order_interval_seconds, auto_trading_enabled) 
           VALUES ($1, $2, $3, $4, $5, $6) 
           RETURNING *`,
          [
            config.userId,
            config.symbol,
            config.maxPositionValue,
            config.leverage,
            config.orderIntervalSeconds,
            config.autoTradingEnabled
          ]
        );
        
        const tradingConfig = configResult.rows[0];
        
        // 创建风险规则
        const riskRules: RiskRule[] = [];
        if (config.riskRules && config.riskRules.length > 0) {
          for (const rule of config.riskRules) {
            const ruleResult = await client.query(
              `INSERT INTO risk_rules 
               (config_id, rule_type, threshold_value, action, enabled) 
               VALUES ($1, $2, $3, $4, $5) 
               RETURNING *`,
              [tradingConfig.id, rule.ruleType, rule.thresholdValue, rule.action, rule.enabled]
            );
            
            riskRules.push({
              id: ruleResult.rows[0].id,
              ruleType: ruleResult.rows[0].rule_type,
              thresholdValue: parseFloat(ruleResult.rows[0].threshold_value),
              action: ruleResult.rows[0].action,
              enabled: ruleResult.rows[0].enabled
            });
          }
        }
        
        logger.info('交易配置创建成功', { 
          configId: tradingConfig.id, 
          userId: config.userId, 
          symbol: config.symbol 
        });
        
        return {
          id: tradingConfig.id,
          userId: tradingConfig.user_id,
          symbol: tradingConfig.symbol,
          maxPositionValue: parseFloat(tradingConfig.max_position_value),
          leverage: tradingConfig.leverage,
          orderIntervalSeconds: tradingConfig.order_interval_seconds,
          autoTradingEnabled: tradingConfig.auto_trading_enabled,
          riskRules,
          createdAt: tradingConfig.created_at,
          updatedAt: tradingConfig.updated_at
        };
      } catch (error) {
        logger.error('创建交易配置失败', { userId: config.userId, error });
        throw error;
      }
    });
  }
  
  /**
   * 加密API密钥
   */
  private static encryptApiKey(apiKey: string): string {
    const algorithm = 'aes-256-cbc';
    const key = crypto.scryptSync(process.env.ENCRYPTION_KEY || 'default-key', 'salt', 32);
    const iv = crypto.randomBytes(16);
    
    const cipher = crypto.createCipher(algorithm, key);
    let encrypted = cipher.update(apiKey, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    
    return iv.toString('hex') + ':' + encrypted;
  }
  
  /**
   * 解密API密钥
   */
  private static decryptApiKey(encryptedApiKey: string): string {
    try {
      const algorithm = 'aes-256-cbc';
      const key = crypto.scryptSync(process.env.ENCRYPTION_KEY || 'default-key', 'salt', 32);
      
      const parts = encryptedApiKey.split(':');
      const iv = Buffer.from(parts[0], 'hex');
      const encrypted = parts[1];
      
      const decipher = crypto.createDecipher(algorithm, key);
      let decrypted = decipher.update(encrypted, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      
      return decrypted;
    } catch (error) {
      logger.error('解密API密钥失败', error);
      throw new Error('API密钥解密失败');
    }
  }
}

export default UserModel;