import { Pool, PoolClient, QueryResult } from 'pg';
import { RedisService } from './RedisService';

interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

interface QueryOptions {
  cache?: boolean;
  cacheTTL?: number;
  transaction?: boolean;
}

interface TransactionCallback<T> {
  (client: PoolClient): Promise<T>;
}

export class DatabaseService {
  private static instance: DatabaseService;
  private pool: Pool;
  private redisService: RedisService;
  private isConnected: boolean = false;

  private constructor(config?: DatabaseConfig) {
    const defaultConfig: DatabaseConfig = {
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '5432'),
      database: process.env.DB_NAME || 'trading_system',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || 'password',
      ssl: process.env.DB_SSL === 'true',
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000
    };

    const finalConfig = { ...defaultConfig, ...config };

    this.pool = new Pool({
      host: finalConfig.host,
      port: finalConfig.port,
      database: finalConfig.database,
      user: finalConfig.user,
      password: finalConfig.password,
      ssl: finalConfig.ssl,
      max: finalConfig.max,
      idleTimeoutMillis: finalConfig.idleTimeoutMillis,
      connectionTimeoutMillis: finalConfig.connectionTimeoutMillis
    });

    this.redisService = new RedisService();
    this.setupEventHandlers();
  }

  /**
   * 获取单例实例
   */
  public static getInstance(config?: DatabaseConfig): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService(config);
    }
    return DatabaseService.instance;
  }

  /**
   * 初始化数据库连接
   */
  public async initialize(): Promise<void> {
    try {
      // 测试连接
      const client = await this.pool.connect();
      await client.query('SELECT NOW()');
      client.release();
      
      this.isConnected = true;
      console.log('数据库连接成功');
      
      // 创建必要的表
      await this.createTables();
    } catch (error) {
      console.error('数据库连接失败:', error);
      
      // 在开发模式下，允许没有数据库的情况
      if (process.env.NODE_ENV === 'development') {
        console.warn('⚠️ 开发模式：数据库不可用，使用内存存储模拟');
        this.isConnected = false;
        return;
      }
      
      throw error;
    }
  }

  /**
   * 执行查询
   */
  public async query<T = any>(
    text: string,
    params?: any[],
    options?: QueryOptions
  ): Promise<QueryResult<T>> {
    // 如果数据库未连接，返回空结果
    if (!this.isConnected) {
      return {
        rows: [] as T[],
        rowCount: 0,
        command: '',
        oid: 0,
        fields: []
      };
    }
    
    const cacheKey = options?.cache ? this.generateCacheKey(text, params) : null;
    
    // 尝试从缓存获取
    if (cacheKey) {
      const cached = await this.redisService.get(cacheKey);
      if (cached) {
        return JSON.parse(cached);
      }
    }
    
    try {
      const result = await this.pool.query<T>(text, params);
      
      // 缓存结果
      if (cacheKey && result.rows.length > 0) {
        await this.redisService.set(
          cacheKey,
          JSON.stringify(result),
          options?.cacheTTL || 300
        );
      }
      
      return result;
    } catch (error) {
      console.error('数据库查询失败:', error);
      console.error('SQL:', text);
      console.error('参数:', params);
      throw error;
    }
  }

  /**
   * 执行事务
   */
  public async transaction<T>(
    callback: TransactionCallback<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    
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
   * 插入数据
   */
  public async insert<T = any>(
    table: string,
    data: Record<string, any>,
    returning: string = '*'
  ): Promise<T> {
    const keys = Object.keys(data);
    const values = Object.values(data);
    const placeholders = keys.map((_, index) => `$${index + 1}`).join(', ');
    
    const query = `
      INSERT INTO ${table} (${keys.join(', ')})
      VALUES (${placeholders})
      RETURNING ${returning}
    `;
    
    const result = await this.query<T>(query, values);
    return result.rows[0];
  }

  /**
   * 更新数据
   */
  public async update<T = any>(
    table: string,
    data: Record<string, any>,
    where: Record<string, any>,
    returning: string = '*'
  ): Promise<T[]> {
    const setClause = Object.keys(data)
      .map((key, index) => `${key} = $${index + 1}`)
      .join(', ');
    
    const whereClause = Object.keys(where)
      .map((key, index) => `${key} = $${Object.keys(data).length + index + 1}`)
      .join(' AND ');
    
    const query = `
      UPDATE ${table}
      SET ${setClause}
      WHERE ${whereClause}
      RETURNING ${returning}
    `;
    
    const values = [...Object.values(data), ...Object.values(where)];
    const result = await this.query<T>(query, values);
    return result.rows;
  }

  /**
   * 删除数据
   */
  public async delete<T = any>(
    table: string,
    where: Record<string, any>,
    returning: string = '*'
  ): Promise<T[]> {
    const whereClause = Object.keys(where)
      .map((key, index) => `${key} = $${index + 1}`)
      .join(' AND ');
    
    const query = `
      DELETE FROM ${table}
      WHERE ${whereClause}
      RETURNING ${returning}
    `;
    
    const result = await this.query<T>(query, Object.values(where));
    return result.rows;
  }

  /**
   * 查找数据
   */
  public async find<T = any>(
    table: string,
    where?: Record<string, any>,
    options?: {
      select?: string;
      orderBy?: string;
      limit?: number;
      offset?: number;
      cache?: boolean;
      cacheTTL?: number;
    }
  ): Promise<T[]> {
    let query = `SELECT ${options?.select || '*'} FROM ${table}`;
    const values: any[] = [];
    
    if (where && Object.keys(where).length > 0) {
      const whereClause = Object.keys(where)
        .map((key, index) => `${key} = $${index + 1}`)
        .join(' AND ');
      query += ` WHERE ${whereClause}`;
      values.push(...Object.values(where));
    }
    
    if (options?.orderBy) {
      query += ` ORDER BY ${options.orderBy}`;
    }
    
    if (options?.limit) {
      query += ` LIMIT ${options.limit}`;
    }
    
    if (options?.offset) {
      query += ` OFFSET ${options.offset}`;
    }
    
    const result = await this.query<T>(query, values, {
      cache: options?.cache,
      cacheTTL: options?.cacheTTL
    });
    
    return result.rows;
  }

  /**
   * 查找单条数据
   */
  public async findOne<T = any>(
    table: string,
    where: Record<string, any>,
    options?: {
      select?: string;
      cache?: boolean;
      cacheTTL?: number;
    }
  ): Promise<T | null> {
    const results = await this.find<T>(table, where, {
      ...options,
      limit: 1
    });
    
    return results.length > 0 ? results[0] : null;
  }

  /**
   * 统计数据
   */
  public async count(
    table: string,
    where?: Record<string, any>
  ): Promise<number> {
    let query = `SELECT COUNT(*) as count FROM ${table}`;
    const values: any[] = [];
    
    if (where && Object.keys(where).length > 0) {
      const whereClause = Object.keys(where)
        .map((key, index) => `${key} = $${index + 1}`)
        .join(' AND ');
      query += ` WHERE ${whereClause}`;
      values.push(...Object.values(where));
    }
    
    const result = await this.query<{ count: string }>(query, values);
    return parseInt(result.rows[0].count);
  }

  /**
   * 检查数据是否存在
   */
  public async exists(
    table: string,
    where: Record<string, any>
  ): Promise<boolean> {
    const count = await this.count(table, where);
    return count > 0;
  }

  /**
   * 批量插入
   */
  public async batchInsert<T = any>(
    table: string,
    data: Record<string, any>[],
    returning: string = '*'
  ): Promise<T[]> {
    if (data.length === 0) {
      return [];
    }
    
    const keys = Object.keys(data[0]);
    const values: any[] = [];
    const placeholders: string[] = [];
    
    data.forEach((row, rowIndex) => {
      const rowPlaceholders = keys.map((_, colIndex) => {
        const paramIndex = rowIndex * keys.length + colIndex + 1;
        return `$${paramIndex}`;
      });
      placeholders.push(`(${rowPlaceholders.join(', ')})`);
      values.push(...Object.values(row));
    });
    
    const query = `
      INSERT INTO ${table} (${keys.join(', ')})
      VALUES ${placeholders.join(', ')}
      RETURNING ${returning}
    `;
    
    const result = await this.query<T>(query, values);
    return result.rows;
  }

  /**
   * 执行原始SQL
   */
  public async raw<T = any>(
    sql: string,
    params?: any[]
  ): Promise<QueryResult<T>> {
    return this.query<T>(sql, params);
  }

  /**
   * 获取连接状态
   */
  public isHealthy(): boolean {
    return this.isConnected;
  }

  /**
   * 获取连接池状态
   */
  public getPoolStatus(): {
    totalCount: number;
    idleCount: number;
    waitingCount: number;
  } {
    return {
      totalCount: this.pool.totalCount,
      idleCount: this.pool.idleCount,
      waitingCount: this.pool.waitingCount
    };
  }

  /**
   * 关闭连接池
   */
  public async close(): Promise<void> {
    await this.pool.end();
    this.isConnected = false;
    console.log('数据库连接池已关闭');
  }

  /**
   * 设置事件处理器
   */
  private setupEventHandlers(): void {
    this.pool.on('connect', (client) => {
      console.log('新的数据库连接建立');
    });
    
    this.pool.on('error', (err, client) => {
      console.error('数据库连接错误:', err);
      this.isConnected = false;
    });
    
    this.pool.on('remove', (client) => {
      console.log('数据库连接被移除');
    });
  }

  /**
   * 生成缓存键
   */
  private generateCacheKey(query: string, params?: any[]): string {
    const key = `db:${Buffer.from(query).toString('base64')}`;
    if (params && params.length > 0) {
      return `${key}:${Buffer.from(JSON.stringify(params)).toString('base64')}`;
    }
    return key;
  }

  /**
   * 创建必要的表
   */
  private async createTables(): Promise<void> {
    const tables = [
      // 用户表
      `
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username VARCHAR(50) UNIQUE NOT NULL,
          email VARCHAR(100) UNIQUE NOT NULL,
          password_hash VARCHAR(255) NOT NULL,
          role VARCHAR(20) DEFAULT 'user',
          status VARCHAR(20) DEFAULT 'active',
          api_key VARCHAR(255),
          api_secret VARCHAR(255),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `,
      
      // 订单表
      `
        CREATE TABLE IF NOT EXISTS orders (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id),
          order_id VARCHAR(100) UNIQUE NOT NULL,
          client_order_id VARCHAR(100),
          symbol VARCHAR(20) NOT NULL,
          side VARCHAR(10) NOT NULL,
          type VARCHAR(20) NOT NULL,
          status VARCHAR(20) NOT NULL,
          price DECIMAL(20, 8),
          avg_price DECIMAL(20, 8),
          orig_qty DECIMAL(20, 8) NOT NULL,
          executed_qty DECIMAL(20, 8) DEFAULT 0,
          cum_quote DECIMAL(20, 8) DEFAULT 0,
          time_in_force VARCHAR(10),
          reduce_only BOOLEAN DEFAULT FALSE,
          close_position BOOLEAN DEFAULT FALSE,
          position_side VARCHAR(10),
          stop_price DECIMAL(20, 8),
          working_type VARCHAR(20),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `,
      
      // 持仓表
      `
        CREATE TABLE IF NOT EXISTS positions (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id),
          symbol VARCHAR(20) NOT NULL,
          position_amt DECIMAL(20, 8) NOT NULL,
          entry_price DECIMAL(20, 8),
          mark_price DECIMAL(20, 8),
          unrealized_profit DECIMAL(20, 8),
          liquidation_price DECIMAL(20, 8),
          leverage INTEGER,
          margin_type VARCHAR(10),
          isolated_margin DECIMAL(20, 8),
          position_side VARCHAR(10),
          notional DECIMAL(20, 8),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, symbol, position_side)
        )
      `,
      
      // 交易记录表
      `
        CREATE TABLE IF NOT EXISTS trades (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id),
          order_id VARCHAR(100),
          symbol VARCHAR(20) NOT NULL,
          trade_id VARCHAR(100) UNIQUE NOT NULL,
          price DECIMAL(20, 8) NOT NULL,
          qty DECIMAL(20, 8) NOT NULL,
          quote_qty DECIMAL(20, 8) NOT NULL,
          commission DECIMAL(20, 8),
          commission_asset VARCHAR(10),
          side VARCHAR(10) NOT NULL,
          is_buyer BOOLEAN,
          is_maker BOOLEAN,
          trade_time TIMESTAMP NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `,
      
      // 账户资产表
      `
        CREATE TABLE IF NOT EXISTS account_assets (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id),
          asset VARCHAR(10) NOT NULL,
          wallet_balance DECIMAL(20, 8) DEFAULT 0,
          unrealized_profit DECIMAL(20, 8) DEFAULT 0,
          margin_balance DECIMAL(20, 8) DEFAULT 0,
          maint_margin DECIMAL(20, 8) DEFAULT 0,
          initial_margin DECIMAL(20, 8) DEFAULT 0,
          position_initial_margin DECIMAL(20, 8) DEFAULT 0,
          open_order_initial_margin DECIMAL(20, 8) DEFAULT 0,
          cross_wallet_balance DECIMAL(20, 8) DEFAULT 0,
          cross_un_pnl DECIMAL(20, 8) DEFAULT 0,
          available_balance DECIMAL(20, 8) DEFAULT 0,
          max_withdraw_amount DECIMAL(20, 8) DEFAULT 0,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, asset)
        )
      `,
      
      // 系统配置表
      `
        CREATE TABLE IF NOT EXISTS system_config (
          id SERIAL PRIMARY KEY,
          key VARCHAR(100) UNIQUE NOT NULL,
          value TEXT,
          description TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `,
      
      // 操作日志表
      `
        CREATE TABLE IF NOT EXISTS operation_logs (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id),
          action VARCHAR(50) NOT NULL,
          resource VARCHAR(50),
          resource_id VARCHAR(100),
          details JSONB,
          ip_address INET,
          user_agent TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
    ];
    
    for (const table of tables) {
      try {
        await this.query(table);
      } catch (error) {
        console.error('创建表失败:', error);
      }
    }
    
    // 创建索引
    await this.createIndexes();
    
    console.log('数据库表创建完成');
  }

  /**
   * 创建索引
   */
  private async createIndexes(): Promise<void> {
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_orders_symbol ON orders(symbol)',
      'CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)',
      'CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at)',
      'CREATE INDEX IF NOT EXISTS idx_positions_user_id ON positions(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_positions_symbol ON positions(symbol)',
      'CREATE INDEX IF NOT EXISTS idx_trades_user_id ON trades(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_trades_symbol ON trades(symbol)',
      'CREATE INDEX IF NOT EXISTS idx_trades_trade_time ON trades(trade_time)',
      'CREATE INDEX IF NOT EXISTS idx_operation_logs_user_id ON operation_logs(user_id)',
      'CREATE INDEX IF NOT EXISTS idx_operation_logs_action ON operation_logs(action)',
      'CREATE INDEX IF NOT EXISTS idx_operation_logs_created_at ON operation_logs(created_at)'
    ];
    
    for (const index of indexes) {
      try {
        await this.query(index);
      } catch (error) {
        // 索引可能已存在，忽略错误
      }
    }
  }
}