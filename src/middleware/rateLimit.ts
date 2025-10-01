import { Request, Response, NextFunction } from 'express';
import { RedisService } from '../services/RedisService';

interface RateLimitOptions {
  windowMs: number; // 时间窗口（毫秒）
  maxRequests: number; // 最大请求数
  message?: string; // 自定义错误消息
  keyGenerator?: (req: Request) => string; // 自定义键生成器
  skipSuccessfulRequests?: boolean; // 是否跳过成功请求
  skipFailedRequests?: boolean; // 是否跳过失败请求
}

interface RateLimitInfo {
  count: number;
  resetTime: number;
  remaining: number;
}

export class RateLimitMiddleware {
  private redisService: RedisService;

  constructor() {
    this.redisService = new RedisService();
  }

  /**
   * 创建限流中间件
   */
  public createRateLimit(options: RateLimitOptions) {
    const {
      windowMs,
      maxRequests,
      message = '请求过于频繁，请稍后再试',
      keyGenerator = this.defaultKeyGenerator,
      skipSuccessfulRequests = false,
      skipFailedRequests = false
    } = options;

    return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const key = keyGenerator(req);
        const now = Date.now();
        const windowStart = now - windowMs;

        // 获取当前计数
        const rateLimitInfo = await this.getRateLimitInfo(key, windowStart, now);

        // 设置响应头
        res.set({
          'X-RateLimit-Limit': maxRequests.toString(),
          'X-RateLimit-Remaining': Math.max(0, maxRequests - rateLimitInfo.count).toString(),
          'X-RateLimit-Reset': new Date(rateLimitInfo.resetTime).toISOString()
        });

        // 检查是否超过限制
        if (rateLimitInfo.count >= maxRequests) {
          res.status(429).json({
            success: false,
            message,
            retryAfter: Math.ceil((rateLimitInfo.resetTime - now) / 1000)
          });
          return;
        }

        // 记录请求
        if (!skipSuccessfulRequests && !skipFailedRequests) {
          await this.recordRequest(key, now, windowMs);
        } else {
          // 如果需要跳过某些请求，在响应后处理
          const originalSend = res.send;
          res.send = function(body) {
            const shouldSkip = 
              (skipSuccessfulRequests && res.statusCode < 400) ||
              (skipFailedRequests && res.statusCode >= 400);
            
            if (!shouldSkip) {
              // 异步记录请求，不阻塞响应
              setImmediate(() => {
                rateLimitMiddleware.recordRequest(key, now, windowMs).catch(console.error);
              });
            }
            
            return originalSend.call(this, body);
          };
        }

        next();
      } catch (error) {
        console.error('Rate limit middleware error:', error);
        // 限流中间件出错时不阻塞请求
        next();
      }
    };
  }

  /**
   * 获取限流信息
   */
  private async getRateLimitInfo(key: string, windowStart: number, now: number): Promise<RateLimitInfo> {
    const requests = await this.redisService.getList(`ratelimit:${key}`);
    
    // 过滤出时间窗口内的请求
    const validRequests = requests
      .map(req => parseInt(req))
      .filter(timestamp => timestamp > windowStart);

    // 计算重置时间（下一个时间窗口开始时间）
    const resetTime = validRequests.length > 0 
      ? Math.min(...validRequests) + (now - windowStart)
      : now + (now - windowStart);

    return {
      count: validRequests.length,
      resetTime,
      remaining: 0 // 将在调用处计算
    };
  }

  /**
   * 记录请求
   */
  private async recordRequest(key: string, timestamp: number, windowMs: number): Promise<void> {
    const redisKey = `ratelimit:${key}`;
    
    // 添加当前请求时间戳
    await this.redisService.addToList(redisKey, timestamp.toString());
    
    // 设置过期时间
    await this.redisService.expire(redisKey, Math.ceil(windowMs / 1000) + 1);
    
    // 清理过期的请求记录
    const expiredBefore = timestamp - windowMs;
    await this.redisService.removeFromListByValue(redisKey, (value) => {
      return parseInt(value) <= expiredBefore;
    });
  }

  /**
   * 默认键生成器（基于IP地址）
   */
  private defaultKeyGenerator(req: Request): string {
    return req.ip || req.connection.remoteAddress || 'unknown';
  }

  /**
   * 基于用户ID的键生成器
   */
  public userKeyGenerator(req: Request): string {
    return req.user?.userId || req.ip || 'anonymous';
  }

  /**
   * 基于API端点的键生成器
   */
  public endpointKeyGenerator(req: Request): string {
    const userId = req.user?.userId || req.ip || 'anonymous';
    const endpoint = `${req.method}:${req.route?.path || req.path}`;
    return `${userId}:${endpoint}`;
  }

  /**
   * 获取用户当前限流状态
   */
  public async getUserRateLimitStatus(userId: string, endpoint?: string): Promise<{
    [key: string]: {
      count: number;
      limit: number;
      resetTime: number;
      remaining: number;
    }
  }> {
    const patterns = endpoint 
      ? [`ratelimit:${userId}:${endpoint}`]
      : [`ratelimit:${userId}*`];
    
    const status: any = {};
    
    for (const pattern of patterns) {
      const keys = await this.redisService.getKeys(pattern);
      
      for (const key of keys) {
        const requests = await this.redisService.getList(key);
        const now = Date.now();
        const windowMs = 60000; // 假设1分钟窗口
        const windowStart = now - windowMs;
        
        const validRequests = requests
          .map(req => parseInt(req))
          .filter(timestamp => timestamp > windowStart);
        
        const keyName = key.replace('ratelimit:', '');
        status[keyName] = {
          count: validRequests.length,
          limit: 100, // 默认限制，实际应该从配置获取
          resetTime: now + windowMs,
          remaining: Math.max(0, 100 - validRequests.length)
        };
      }
    }
    
    return status;
  }

  /**
   * 清除用户的限流记录
   */
  public async clearUserRateLimit(userId: string, endpoint?: string): Promise<void> {
    const pattern = endpoint 
      ? `ratelimit:${userId}:${endpoint}`
      : `ratelimit:${userId}*`;
    
    const keys = await this.redisService.getKeys(pattern);
    
    for (const key of keys) {
      await this.redisService.delete(key);
    }
  }

  /**
   * 预定义的限流配置
   */
  public static readonly configs = {
    // 严格限流：每分钟10次请求
    strict: {
      windowMs: 60 * 1000,
      maxRequests: 10,
      message: '请求过于频繁，请稍后再试'
    },
    
    // 标准限流：每分钟100次请求
    standard: {
      windowMs: 60 * 1000,
      maxRequests: 100,
      message: '请求过于频繁，请稍后再试'
    },
    
    // 宽松限流：每分钟1000次请求
    loose: {
      windowMs: 60 * 1000,
      maxRequests: 1000,
      message: '请求过于频繁，请稍后再试'
    },
    
    // 交易限流：每秒5次请求
    trading: {
      windowMs: 1000,
      maxRequests: 5,
      message: '交易请求过于频繁，请稍后再试'
    },
    
    // 登录限流：每15分钟5次尝试
    login: {
      windowMs: 15 * 60 * 1000,
      maxRequests: 5,
      message: '登录尝试过于频繁，请15分钟后再试'
    },
    
    // API限流：每小时1000次请求
    api: {
      windowMs: 60 * 60 * 1000,
      maxRequests: 1000,
      message: 'API请求已达到小时限制'
    }
  };
}

// 创建全局实例
const rateLimitMiddleware = new RateLimitMiddleware();

// 导出预配置的中间件
export const strictRateLimit = rateLimitMiddleware.createRateLimit(RateLimitMiddleware.configs.strict);
export const standardRateLimit = rateLimitMiddleware.createRateLimit(RateLimitMiddleware.configs.standard);
export const looseRateLimit = rateLimitMiddleware.createRateLimit(RateLimitMiddleware.configs.loose);
export const tradingRateLimit = rateLimitMiddleware.createRateLimit({
  ...RateLimitMiddleware.configs.trading,
  keyGenerator: rateLimitMiddleware.userKeyGenerator
});
export const loginRateLimit = rateLimitMiddleware.createRateLimit(RateLimitMiddleware.configs.login);
export const apiRateLimit = rateLimitMiddleware.createRateLimit({
  ...RateLimitMiddleware.configs.api,
  keyGenerator: rateLimitMiddleware.userKeyGenerator
});

export { rateLimitMiddleware };