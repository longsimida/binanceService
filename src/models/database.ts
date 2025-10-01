import { Pool, PoolClient } from 'pg';
import { config } from '../config';
import { logger } from '../utils/logger';

// 数据库连接池
class Database {
  private pool: Pool;
  private isConnected: boolean = false;

  constructor() {
    this.pool = new Pool({
      connectionString: config.database.url,
      host: config.database.host,
      port: config.database.port,
      database: config.database.name,
      user: config.database.user,
      password: config.database.password,
      max: 20, // 最大连接数
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });

    // 监听连接事件
    this.pool.on('connect', () => {
      logger.debug('数据库连接建立');
    });

    this.pool.on('error', (err) => {
      logger.error('数据库连接错误', err);
      this.isConnected = false;
    });
  }

  /**
   * 初始化数据库连接
   */
  async initialize(): Promise<boolean> {
    try {
      const client = await this.pool.connect();
      await client.query('SELECT NOW()');
      client.release();
      
      this.isConnected = true;
      logger.info('数据库连接成功', {
        host: config.database.host,
        port: config.database.port,
        database: config.database.name
      });
      
      return true;
    } catch (error) {
      logger.error('数据库连接失败', error);
      this.isConnected = false;
      return false;
    }
  }

  /**
   * 执行查询
   */
  async query(text: string, params?: any[]): Promise<any> {
    const start = Date.now();
    try {
      const result = await this.pool.query(text, params);
      const duration = Date.now() - start;
      
      logger.debug('数据库查询执行', {
        query: text.substring(0, 100),
        duration: `${duration}ms`,
        rows: result.rowCount
      });
      
      return result;
    } catch (error) {
      logger.error('数据库查询失败', {
        query: text,
        params,
        error
      });
      throw error;
    }
  }

  /**
   * 获取客户端连接（用于事务）
   */
  async getClient(): Promise<PoolClient> {
    return await this.pool.connect();
  }

  /**
   * 执行事务
   */
  async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.getClient();
    
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * 检查连接状态
   */
  isDbConnected(): boolean {
    return this.isConnected;
  }

  /**
   * 关闭连接池
   */
  async close(): Promise<void> {
    await this.pool.end();
    this.isConnected = false;
    logger.info('数据库连接池已关闭');
  }

  /**
   * 创建数据库表
   */
  async createTables(): Promise<void> {
    const client = await this.getClient();
    
    try {
      await client.query('BEGIN');
      
      // 创建用户表
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          username VARCHAR(100) UNIQUE NOT NULL,
          api_key VARCHAR(255) NOT NULL,
          api_secret VARCHAR(255) NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )
      `);
      
      // 创建交易配置表
      await client.query(`
        CREATE TABLE IF NOT EXISTS trading_configs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          symbol VARCHAR(20) NOT NULL,
          max_position_value DECIMAL(20,8) NOT NULL DEFAULT 10000,
          leverage INTEGER NOT NULL DEFAULT 1,
          order_interval_seconds INTEGER NOT NULL DEFAULT 10,
          auto_trading_enabled BOOLEAN DEFAULT false,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )
      `);
      
      // 创建订单表
      await client.query(`
        CREATE TABLE IF NOT EXISTS orders (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          symbol VARCHAR(20) NOT NULL,
          side VARCHAR(10) NOT NULL CHECK (side IN ('buy', 'sell')),
          type VARCHAR(10) NOT NULL CHECK (type IN ('limit', 'market')),
          total_value DECIMAL(20,8) NOT NULL,
          filled_value DECIMAL(20,8) DEFAULT 0,
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          split_count INTEGER DEFAULT 1,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )
      `);
      
      // 创建子订单表
      await client.query(`
        CREATE TABLE IF NOT EXISTS sub_orders (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          parent_order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          exchange_order_id VARCHAR(100),
          quantity DECIMAL(20,8) NOT NULL,
          price DECIMAL(20,8),
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          submitted_at TIMESTAMP WITH TIME ZONE,
          filled_at TIMESTAMP WITH TIME ZONE,
          cancelled_at TIMESTAMP WITH TIME ZONE
        )
      `);
      
      // 创建风险规则表
      await client.query(`
        CREATE TABLE IF NOT EXISTS risk_rules (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          config_id UUID NOT NULL REFERENCES trading_configs(id) ON DELETE CASCADE,
          rule_type VARCHAR(50) NOT NULL,
          threshold_value DECIMAL(20,8) NOT NULL,
          action VARCHAR(50) NOT NULL,
          enabled BOOLEAN DEFAULT true
        )
      `);
      
      // 创建索引
      await client.query('CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at DESC)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_trading_configs_user_id ON trading_configs(user_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_trading_configs_symbol ON trading_configs(symbol)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_orders_symbol ON orders(symbol)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_sub_orders_parent_id ON sub_orders(parent_order_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_sub_orders_exchange_id ON sub_orders(exchange_order_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_sub_orders_status ON sub_orders(status)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_risk_rules_config_id ON risk_rules(config_id)');
      await client.query('CREATE INDEX IF NOT EXISTS idx_risk_rules_type ON risk_rules(rule_type)');
      
      await client.query('COMMIT');
      
      logger.info('数据库表创建成功');
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('创建数据库表失败', error);
      throw error;
    } finally {
      client.release();
    }
  }
}

// 单例模式
export const database = new Database();
export default database;