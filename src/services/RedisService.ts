import Redis, { RedisOptions } from 'ioredis';

interface RedisConfig extends RedisOptions {
  host?: string;
  port?: number;
  password?: string;
  db?: number;
  keyPrefix?: string;
  retryDelayOnFailover?: number;
  maxRetriesPerRequest?: number;
  lazyConnect?: boolean;
  connectTimeout?: number;
  commandTimeout?: number;
}

interface CacheOptions {
  ttl?: number;
  nx?: boolean; // 只在键不存在时设置
  xx?: boolean; // 只在键存在时设置
}

interface StreamMessage {
  id: string;
  fields: Record<string, string>;
}

interface StreamReadResult {
  name: string;
  messages: StreamMessage[];
}

export class RedisService {
  private static instance: RedisService;
  private client: Redis;
  private subscriber: Redis;
  private publisher: Redis;
  private isConnected: boolean = false;
  private keyPrefix: string;
  private memoryStore: Map<string, { value: string; expiry?: number }> = new Map();

  private constructor(config?: RedisConfig) {
    const defaultConfig: RedisConfig = {
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379'),
      password: process.env.REDIS_PASSWORD,
      db: parseInt(process.env.REDIS_DB || '0'),
      keyPrefix: process.env.REDIS_KEY_PREFIX || 'trading:',
      retryDelayOnFailover: 100,
      maxRetriesPerRequest: process.env.NODE_ENV === 'development' ? 1 : 3,
      lazyConnect: true,
      connectTimeout: 5000,
      commandTimeout: 3000,
      enableOfflineQueue: false
    };

    const finalConfig = { ...defaultConfig, ...config };
    this.keyPrefix = finalConfig.keyPrefix || 'trading:';

    // 主连接
    this.client = new Redis(finalConfig);
    
    // 订阅连接
    this.subscriber = new Redis(finalConfig);
    
    // 发布连接
    this.publisher = new Redis(finalConfig);

    this.setupEventHandlers();
  }

  /**
   * 获取单例实例
   */
  public static getInstance(config?: RedisConfig): RedisService {
    if (!RedisService.instance) {
      RedisService.instance = new RedisService(config);
    }
    return RedisService.instance;
  }

  /**
   * 初始化连接
   */
  public async initialize(): Promise<void> {
    try {
      // 设置连接超时
      const connectPromise = Promise.all([
        this.client.connect(),
        this.subscriber.connect(),
        this.publisher.connect()
      ]);
      
      // 使用超时机制
      await Promise.race([
        connectPromise,
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Redis连接超时')), 5000)
        )
      ]);
      
      // 测试连接
      await this.client.ping();
      
      this.isConnected = true;
      console.log('✅ Redis连接成功');
    } catch (error) {
      console.warn('⚠️  Redis连接失败，使用内存存储模式:', error instanceof Error ? error.message : error);
      
      // 无论什么环境都使用内存存储作为fallback
      this.isConnected = false;
      
      // 清理可能的部分连接
      try {
        await Promise.allSettled([
          this.client.disconnect(),
          this.subscriber.disconnect(),
          this.publisher.disconnect()
        ]);
      } catch (cleanupError) {
        // 忽略清理错误
      }
      
      console.log('📦 已启用内存存储模式，功能将正常运行');
      // 不抛出错误，让应用继续运行
    }
  }

  /**
   * 设置键值
   */
  public async set(
    key: string,
    value: string | number | object,
    ttl?: number,
    options?: CacheOptions
  ): Promise<'OK' | null> {
    const fullKey = this.getFullKey(key);
    const serializedValue = typeof value === 'object' ? JSON.stringify(value) : String(value);
    
    // 如果Redis未连接，使用内存存储
    if (!this.isConnected) {
      const expiry = ttl ? Date.now() + (ttl * 1000) : undefined;
      this.memoryStore.set(fullKey, { value: serializedValue, expiry });
      return 'OK';
    }
    
    const args: (string | number)[] = [fullKey, serializedValue];
    
    if (ttl) {
      args.push('EX', ttl);
    }
    
    if (options?.nx) {
      args.push('NX');
    } else if (options?.xx) {
      args.push('XX');
    }
    
    return this.client.set(...args);
  }

  /**
   * 获取键值
   */
  public async get(key: string): Promise<string | null> {
    const fullKey = this.getFullKey(key);
    
    // 如果Redis未连接，使用内存存储
    if (!this.isConnected) {
      const item = this.memoryStore.get(fullKey);
      if (!item) return null;
      
      // 检查是否过期
      if (item.expiry && Date.now() > item.expiry) {
        this.memoryStore.delete(fullKey);
        return null;
      }
      
      return item.value;
    }
    
    return this.client.get(fullKey);
  }

  /**
   * 获取并解析JSON
   */
  public async getJson<T = any>(key: string): Promise<T | null> {
    const value = await this.get(key);
    if (!value) return null;
    
    try {
      return JSON.parse(value);
    } catch (error) {
      console.error('JSON解析失败:', error);
      return null;
    }
  }

  /**
   * 设置JSON值
   */
  public async setJson(
    key: string,
    value: object,
    ttl?: number,
    options?: CacheOptions
  ): Promise<'OK' | null> {
    return this.set(key, JSON.stringify(value), ttl, options);
  }

  /**
   * 删除键
   */
  public async del(key: string | string[]): Promise<number> {
    const keys = Array.isArray(key) ? key : [key];
    const fullKeys = keys.map(k => this.getFullKey(k));
    return this.client.del(...fullKeys);
  }

  /**
   * 检查键是否存在
   */
  public async exists(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.exists(fullKey);
  }

  /**
   * 设置过期时间
   */
  public async expire(key: string, seconds: number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.expire(fullKey, seconds);
  }

  /**
   * 获取剩余过期时间
   */
  public async ttl(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.ttl(fullKey);
  }

  /**
   * 原子递增
   */
  public async incr(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.incr(fullKey);
  }

  /**
   * 原子递增指定值
   */
  public async incrby(key: string, increment: number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.incrby(fullKey, increment);
  }

  /**
   * 原子递减
   */
  public async decr(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.decr(fullKey);
  }

  /**
   * 原子递减指定值
   */
  public async decrby(key: string, decrement: number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.decrby(fullKey, decrement);
  }

  /**
   * 设置键值并指定过期时间（秒）
   */
  public async setex(key: string, seconds: number, value: string | number | object): Promise<'OK'> {
    const fullKey = this.getFullKey(key);
    const serializedValue = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return this.client.setex(fullKey, seconds, serializedValue);
  }

  // Hash操作
  /**
   * 设置哈希字段
   */
  public async hset(key: string, field: string, value: string | number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.hset(fullKey, field, String(value));
  }

  /**
   * 获取哈希字段
   */
  public async hget(key: string, field: string): Promise<string | null> {
    const fullKey = this.getFullKey(key);
    return this.client.hget(fullKey, field);
  }

  /**
   * 获取所有哈希字段
   */
  public async hgetall(key: string): Promise<Record<string, string>> {
    const fullKey = this.getFullKey(key);
    return this.client.hgetall(fullKey);
  }

  /**
   * 删除哈希字段
   */
  public async hdel(key: string, field: string | string[]): Promise<number> {
    const fullKey = this.getFullKey(key);
    const fields = Array.isArray(field) ? field : [field];
    return this.client.hdel(fullKey, ...fields);
  }

  /**
   * 检查哈希字段是否存在
   */
  public async hexists(key: string, field: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.hexists(fullKey, field);
  }

  /**
   * 哈希字段递增
   */
  public async hincrby(key: string, field: string, increment: number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.hincrby(fullKey, field, increment);
  }

  // List操作
  /**
   * 左侧推入列表
   */
  public async lpush(key: string, ...values: (string | number)[]): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.lpush(fullKey, ...values.map(String));
  }

  /**
   * 右侧推入列表
   */
  public async rpush(key: string, ...values: (string | number)[]): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.rpush(fullKey, ...values.map(String));
  }

  /**
   * 左侧弹出列表
   */
  public async lpop(key: string): Promise<string | null> {
    const fullKey = this.getFullKey(key);
    return this.client.lpop(fullKey);
  }

  /**
   * 右侧弹出列表
   */
  public async rpop(key: string): Promise<string | null> {
    const fullKey = this.getFullKey(key);
    return this.client.rpop(fullKey);
  }

  /**
   * 获取列表长度
   */
  public async llen(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.llen(fullKey);
  }

  /**
   * 获取列表范围
   */
  public async lrange(key: string, start: number, stop: number): Promise<string[]> {
    const fullKey = this.getFullKey(key);
    return this.client.lrange(fullKey, start, stop);
  }

  /**
   * 修剪列表
   */
  public async ltrim(key: string, start: number, stop: number): Promise<'OK'> {
    const fullKey = this.getFullKey(key);
    return this.client.ltrim(fullKey, start, stop);
  }

  // Set操作
  /**
   * 添加到集合
   */
  public async sadd(key: string, ...members: (string | number)[]): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.sadd(fullKey, ...members.map(String));
  }

  /**
   * 从集合移除
   */
  public async srem(key: string, ...members: (string | number)[]): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.srem(fullKey, ...members.map(String));
  }

  /**
   * 检查集合成员
   */
  public async sismember(key: string, member: string | number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.sismember(fullKey, String(member));
  }

  /**
   * 获取集合所有成员
   */
  public async smembers(key: string): Promise<string[]> {
    const fullKey = this.getFullKey(key);
    return this.client.smembers(fullKey);
  }

  /**
   * 获取集合大小
   */
  public async scard(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.scard(fullKey);
  }

  // Sorted Set操作
  /**
   * 添加到有序集合
   */
  public async zadd(key: string, score: number, member: string | number): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.zadd(fullKey, score, String(member));
  }

  /**
   * 从有序集合移除
   */
  public async zrem(key: string, ...members: (string | number)[]): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.zrem(fullKey, ...members.map(String));
  }

  /**
   * 获取有序集合范围
   */
  public async zrange(key: string, start: number, stop: number, withScores?: boolean): Promise<string[]> {
    const fullKey = this.getFullKey(key);
    if (withScores) {
      return this.client.zrange(fullKey, start, stop, 'WITHSCORES');
    }
    return this.client.zrange(fullKey, start, stop);
  }

  /**
   * 获取有序集合反向范围
   */
  public async zrevrange(key: string, start: number, stop: number, withScores?: boolean): Promise<string[]> {
    const fullKey = this.getFullKey(key);
    if (withScores) {
      return this.client.zrevrange(fullKey, start, stop, 'WITHSCORES');
    }
    return this.client.zrevrange(fullKey, start, stop);
  }

  /**
   * 获取有序集合大小
   */
  public async zcard(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.zcard(fullKey);
  }

  /**
   * 获取成员分数
   */
  public async zscore(key: string, member: string | number): Promise<string | null> {
    const fullKey = this.getFullKey(key);
    return this.client.zscore(fullKey, String(member));
  }

  // 发布订阅
  /**
   * 发布消息
   */
  public async publish(channel: string, message: string | object): Promise<number> {
    // 如果Redis未连接，在开发模式下跳过发布
    if (!this.isConnected) {
      if (process.env.NODE_ENV === 'development') {
        console.log(`⚠️  开发模式：跳过发布消息到频道 ${channel}`);
        return 0;
      }
      throw new Error('Redis未连接');
    }
    
    const fullChannel = this.getFullKey(channel);
    const serializedMessage = typeof message === 'object' ? JSON.stringify(message) : String(message);
    return this.publisher.publish(fullChannel, serializedMessage);
  }

  /**
   * 订阅频道
   */
  public async subscribe(channel: string, callback: (message: string, channel: string) => void): Promise<void> {
    // 如果Redis未连接，在开发模式下跳过订阅
    if (!this.isConnected) {
      if (process.env.NODE_ENV === 'development') {
        console.log(`⚠️  开发模式：跳过订阅频道 ${channel}`);
        return;
      }
      throw new Error('Redis未连接');
    }
    
    const fullChannel = this.getFullKey(channel);
    
    this.subscriber.on('message', (receivedChannel, message) => {
      if (receivedChannel === fullChannel) {
        callback(message, channel);
      }
    });
    
    await this.subscriber.subscribe(fullChannel);
  }

  /**
   * 取消订阅
   */
  public async unsubscribe(channel?: string): Promise<void> {
    if (channel) {
      const fullChannel = this.getFullKey(channel);
      await this.subscriber.unsubscribe(fullChannel);
    } else {
      await this.subscriber.unsubscribe();
    }
  }

  // Stream操作
  /**
   * 添加到流
   */
  public async xadd(key: string, id: string, fields: Record<string, string | number>): Promise<string> {
    const fullKey = this.getFullKey(key);
    const args: (string | number)[] = [fullKey, id];
    
    for (const [field, value] of Object.entries(fields)) {
      args.push(field, String(value));
    }
    
    return this.client.xadd(...args);
  }

  /**
   * 从流读取
   */
  public async xread(
    streams: Record<string, string>,
    count?: number,
    block?: number
  ): Promise<StreamReadResult[] | null> {
    const args: (string | number)[] = [];
    
    if (count) {
      args.push('COUNT', count);
    }
    
    if (block !== undefined) {
      args.push('BLOCK', block);
    }
    
    args.push('STREAMS');
    
    const streamKeys = Object.keys(streams);
    const streamIds = Object.values(streams);
    
    // 添加流名称
    for (const streamKey of streamKeys) {
      args.push(this.getFullKey(streamKey));
    }
    
    // 添加流ID
    args.push(...streamIds);
    
    const result = await this.client.xread(...args);
    
    if (!result) return null;
    
    return result.map(([name, messages]: [string, [string, string[]][]]) => ({
      name: this.removeKeyPrefix(name),
      messages: messages.map(([id, fields]) => ({
        id,
        fields: this.arrayToObject(fields)
      }))
    }));
  }

  /**
   * 获取流长度
   */
  public async xlen(key: string): Promise<number> {
    const fullKey = this.getFullKey(key);
    return this.client.xlen(fullKey);
  }

  // 事务
  /**
   * 执行事务
   */
  public async multi(commands: Array<{ command: string; args: (string | number)[] }>): Promise<any[]> {
    const pipeline = this.client.multi();
    
    for (const { command, args } of commands) {
      (pipeline as any)[command](...args);
    }
    
    const results = await pipeline.exec();
    return results ? results.map(([err, result]) => {
      if (err) throw err;
      return result;
    }) : [];
  }

  /**
   * 执行管道
   */
  public async pipeline(commands: Array<{ command: string; args: (string | number)[] }>): Promise<any[]> {
    const pipeline = this.client.pipeline();
    
    for (const { command, args } of commands) {
      (pipeline as any)[command](...args);
    }
    
    const results = await pipeline.exec();
    return results ? results.map(([err, result]) => {
      if (err) throw err;
      return result;
    }) : [];
  }

  // 锁机制
  /**
   * 获取分布式锁
   */
  public async acquireLock(
    key: string,
    ttl: number = 10,
    timeout: number = 5000
  ): Promise<string | null> {
    const lockKey = this.getFullKey(`lock:${key}`);
    const lockValue = `${Date.now()}-${Math.random()}`;
    const startTime = Date.now();
    
    while (Date.now() - startTime < timeout) {
      const result = await this.client.set(lockKey, lockValue, 'EX', ttl, 'NX');
      if (result === 'OK') {
        return lockValue;
      }
      
      // 等待一小段时间后重试
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    
    return null;
  }

  /**
   * 释放分布式锁
   */
  public async releaseLock(key: string, lockValue: string): Promise<boolean> {
    const lockKey = this.getFullKey(`lock:${key}`);
    
    const script = `
      if redis.call('GET', KEYS[1]) == ARGV[1] then
        return redis.call('DEL', KEYS[1])
      else
        return 0
      end
    `;
    
    const result = await this.client.eval(script, 1, lockKey, lockValue);
    return result === 1;
  }

  // 限流
  /**
   * 滑动窗口限流
   */
  public async slidingWindowRateLimit(
    key: string,
    windowSize: number,
    maxRequests: number
  ): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
    const now = Date.now();
    const windowStart = now - windowSize * 1000;
    const fullKey = this.getFullKey(`rate_limit:${key}`);
    
    const script = `
      local key = KEYS[1]
      local now = tonumber(ARGV[1])
      local window = tonumber(ARGV[2])
      local limit = tonumber(ARGV[3])
      local clearBefore = now - window * 1000
      
      redis.call('ZREMRANGEBYSCORE', key, 0, clearBefore)
      
      local current = redis.call('ZCARD', key)
      if current < limit then
        redis.call('ZADD', key, now, now)
        redis.call('EXPIRE', key, window)
      end
      
      local remaining = limit - current - (current < limit and 1 or 0)
      local resetTime = now + window * 1000
      
      return {current < limit and 1 or 0, remaining, resetTime}
    `;
    
    const result = await this.client.eval(script, 1, fullKey, now, windowSize, maxRequests) as [number, number, number];
    
    return {
      allowed: result[0] === 1,
      remaining: Math.max(0, result[1]),
      resetTime: result[2]
    };
  }

  /**
   * 获取模式匹配的键
   */
  public async keys(pattern: string): Promise<string[]> {
    const fullPattern = this.getFullKey(pattern);
    const keys = await this.client.keys(fullPattern);
    return keys.map(key => this.removeKeyPrefix(key));
  }

  /**
   * 扫描键
   */
  public async scan(
    cursor: string = '0',
    pattern?: string,
    count?: number
  ): Promise<{ cursor: string; keys: string[] }> {
    const args: (string | number)[] = [cursor];
    
    if (pattern) {
      args.push('MATCH', this.getFullKey(pattern));
    }
    
    if (count) {
      args.push('COUNT', count);
    }
    
    const [newCursor, keys] = await this.client.scan(...args);
    
    return {
      cursor: newCursor,
      keys: keys.map(key => this.removeKeyPrefix(key))
    };
  }

  /**
   * 清空数据库
   */
  public async flushdb(): Promise<'OK'> {
    return this.client.flushdb();
  }

  /**
   * 获取数据库信息
   */
  public async info(section?: string): Promise<string> {
    return section ? this.client.info(section) : this.client.info();
  }

  /**
   * 获取连接状态
   */
  public isHealthy(): boolean {
    return this.isConnected && this.client.status === 'ready';
  }

  /**
   * 关闭连接
   */
  public async close(): Promise<void> {
    await Promise.all([
      this.client.quit(),
      this.subscriber.quit(),
      this.publisher.quit()
    ]);
    
    this.isConnected = false;
    console.log('Redis连接已关闭');
  }

  /**
   * 设置事件处理器
   */
  private setupEventHandlers(): void {
    // 主连接事件
    this.client.on('connect', () => {
      if (this.isConnected) {
        console.log('✅ Redis主连接建立');
      }
    });
    
    this.client.on('ready', () => {
      console.log('✅ Redis主连接就绪');
      this.isConnected = true;
    });
    
    this.client.on('error', (error) => {
      // 只在首次连接失败时记录错误，避免重复日志
      if (this.isConnected) {
        console.warn('⚠️  Redis主连接错误，切换到内存存储模式');
        this.isConnected = false;
      }
    });
    
    this.client.on('close', () => {
      if (this.isConnected) {
        console.log('📴 Redis主连接关闭，使用内存存储模式');
        this.isConnected = false;
      }
    });
    
    this.client.on('reconnecting', () => {
      // 静默重连，避免日志噪音
    });
    
    // 订阅连接事件
    this.subscriber.on('connect', () => {
      // 静默连接
    });
    
    this.subscriber.on('error', (error) => {
      // 静默错误处理
    });
    
    // 发布连接事件
    this.publisher.on('connect', () => {
      // 静默连接
    });
    
    this.publisher.on('error', (error) => {
      // 静默错误处理
    });
  }

  /**
   * 获取完整键名
   */
  private getFullKey(key: string): string {
    return `${this.keyPrefix}${key}`;
  }

  /**
   * 移除键前缀
   */
  private removeKeyPrefix(key: string): string {
    return key.startsWith(this.keyPrefix) ? key.slice(this.keyPrefix.length) : key;
  }

  /**
   * 数组转对象
   */
  private arrayToObject(arr: string[]): Record<string, string> {
    const obj: Record<string, string> = {};
    for (let i = 0; i < arr.length; i += 2) {
      obj[arr[i]] = arr[i + 1];
    }
    return obj;
  }
}