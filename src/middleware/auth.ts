import { Request, Response, NextFunction } from 'express';
import * as jwt from 'jsonwebtoken';
import { RedisService } from '../services/RedisService';
import { DatabaseService } from '../services/DatabaseService';
import { UserAuth } from '../types/trading';

// 扩展Request接口以包含用户信息
declare global {
  namespace Express {
    interface Request {
      user?: UserAuth;
    }
  }
}

interface JWTPayload {
  userId: string;
  username: string;
  role: string;
  iat: number;
  exp: number;
}

export class AuthMiddleware {
  private redisService: RedisService;
  private databaseService: DatabaseService;
  private jwtSecret: string;
  private jwtRefreshSecret: string;

  constructor() {
    this.redisService = new RedisService();
    this.databaseService = new DatabaseService();
    this.jwtSecret = process.env.JWT_SECRET || 'your-secret-key';
    this.jwtRefreshSecret = process.env.JWT_REFRESH_SECRET || 'your-refresh-secret-key';
  }

  /**
   * 验证访问令牌中间件
   */
  public authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({
          success: false,
          message: '未提供访问令牌或格式不正确'
        });
        return;
      }

      const token = authHeader.substring(7); // 移除 'Bearer ' 前缀

      // 验证令牌
      const decoded = jwt.verify(token, this.jwtSecret) as JWTPayload;
      
      // 检查令牌是否在黑名单中
      const isBlacklisted = await this.redisService.get(`blacklist:${token}`);
      if (isBlacklisted) {
        res.status(401).json({
          success: false,
          message: '令牌已失效'
        });
        return;
      }

      // 验证用户是否存在且状态正常
      const user = await this.databaseService.getUserById(decoded.userId);
      if (!user) {
        res.status(401).json({
          success: false,
          message: '用户不存在'
        });
        return;
      }

      if (user.status !== 'active') {
        res.status(401).json({
          success: false,
          message: '用户账户已被禁用'
        });
        return;
      }

      // 将用户信息添加到请求对象
      req.user = {
        userId: user.id,
        username: user.username,
        role: user.role,
        email: user.email,
        status: user.status,
        createdAt: user.created_at,
        lastLoginAt: user.last_login_at
      };

      // 更新用户最后活动时间
      await this.redisService.set(
        `user:last_activity:${user.id}`,
        Date.now().toString(),
        3600 // 1小时过期
      );

      next();
    } catch (error) {
      if (error instanceof jwt.JsonWebTokenError) {
        res.status(401).json({
          success: false,
          message: '无效的访问令牌'
        });
        return;
      }

      if (error instanceof jwt.TokenExpiredError) {
        res.status(401).json({
          success: false,
          message: '访问令牌已过期'
        });
        return;
      }

      console.error('Authentication error:', error);
      res.status(500).json({
        success: false,
        message: '认证过程中发生错误'
      });
    }
  };

  /**
   * 角色权限验证中间件
   */
  public authorize = (roles: string[]) => {
    return (req: Request, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({
          success: false,
          message: '未认证的用户'
        });
        return;
      }

      if (!roles.includes(req.user.role)) {
        res.status(403).json({
          success: false,
          message: '权限不足'
        });
        return;
      }

      next();
    };
  };

  /**
   * 可选认证中间件（不强制要求认证）
   */
  public optionalAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        next();
        return;
      }

      const token = authHeader.substring(7);
      const decoded = jwt.verify(token, this.jwtSecret) as JWTPayload;
      
      // 检查令牌是否在黑名单中
      const isBlacklisted = await this.redisService.get(`blacklist:${token}`);
      if (isBlacklisted) {
        next();
        return;
      }

      // 验证用户是否存在且状态正常
      const user = await this.databaseService.getUserById(decoded.userId);
      if (user && user.status === 'active') {
        req.user = {
          userId: user.id,
          username: user.username,
          role: user.role,
          email: user.email,
          status: user.status,
          createdAt: user.created_at,
          lastLoginAt: user.last_login_at
        };
      }

      next();
    } catch (error) {
      // 可选认证失败时不返回错误，继续执行
      next();
    }
  };

  /**
   * 生成访问令牌
   */
  public generateAccessToken(user: { id: string; username: string; role: string }): string {
    return jwt.sign(
      {
        userId: user.id,
        username: user.username,
        role: user.role
      },
      this.jwtSecret,
      {
        expiresIn: process.env.JWT_EXPIRES_IN || '15m'
      }
    );
  }

  /**
   * 生成刷新令牌
   */
  public generateRefreshToken(user: { id: string; username: string; role: string }): string {
    return jwt.sign(
      {
        userId: user.id,
        username: user.username,
        role: user.role
      },
      this.jwtRefreshSecret,
      {
        expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d'
      }
    );
  }

  /**
   * 验证刷新令牌
   */
  public verifyRefreshToken(token: string): JWTPayload | null {
    try {
      return jwt.verify(token, this.jwtRefreshSecret) as JWTPayload;
    } catch (error) {
      return null;
    }
  }

  /**
   * 将令牌加入黑名单
   */
  public async blacklistToken(token: string, expiresIn: number = 3600): Promise<void> {
    await this.redisService.set(`blacklist:${token}`, 'true', expiresIn);
  }

  /**
   * 检查用户是否在线
   */
  public async isUserOnline(userId: string): Promise<boolean> {
    const lastActivity = await this.redisService.get(`user:last_activity:${userId}`);
    if (!lastActivity) return false;
    
    const lastActivityTime = parseInt(lastActivity);
    const now = Date.now();
    const fiveMinutes = 5 * 60 * 1000; // 5分钟
    
    return (now - lastActivityTime) < fiveMinutes;
  }

  /**
   * 获取在线用户数量
   */
  public async getOnlineUserCount(): Promise<number> {
    const keys = await this.redisService.getKeys('user:last_activity:*');
    let onlineCount = 0;
    
    for (const key of keys) {
      const lastActivity = await this.redisService.get(key);
      if (lastActivity) {
        const lastActivityTime = parseInt(lastActivity);
        const now = Date.now();
        const fiveMinutes = 5 * 60 * 1000;
        
        if ((now - lastActivityTime) < fiveMinutes) {
          onlineCount++;
        }
      }
    }
    
    return onlineCount;
  }
}

// 创建中间件实例
const authMiddleware = new AuthMiddleware();

// 导出中间件函数
export const authenticate = authMiddleware.authenticate;
export const authorize = authMiddleware.authorize;
export const optionalAuth = authMiddleware.optionalAuth;
export { authMiddleware };