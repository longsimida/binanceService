import { Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import * as bcrypt from 'bcryptjs';
import { logger } from '../utils/logger';
import { DatabaseService } from '../services/DatabaseService';
import { RedisService } from '../services/RedisService';
import { ApiResponse, UserAuth } from '../types/trading';

/**
 * 认证控制器
 * 处理用户登录、注册、JWT令牌管理等认证相关功能
 */
export class AuthController {
  private databaseService: DatabaseService;
  private redisService: RedisService;
  private jwtSecret: string;
  private jwtExpiresIn: string;

  constructor() {
    this.databaseService = DatabaseService.getInstance();
    this.redisService = RedisService.getInstance();
    this.jwtSecret = process.env.JWT_SECRET || 'your-secret-key';
    this.jwtExpiresIn = process.env.JWT_EXPIRES_IN || '24h';
  }

  /**
   * 用户登录
   */
  public login = async (req: Request, res: Response): Promise<void> => {
    try {
      const { username, password } = req.body;
      
      if (!username || !password) {
        const response: ApiResponse = {
          success: false,
          error: '用户名和密码不能为空',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 查询用户信息
      const user = await this.getUserByUsername(username);
      if (!user) {
        const response: ApiResponse = {
          success: false,
          error: '用户名或密码错误',
          timestamp: Date.now()
        };
        res.status(401).json(response);
        return;
      }

      // 验证密码
      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        const response: ApiResponse = {
          success: false,
          error: '用户名或密码错误',
          timestamp: Date.now()
        };
        res.status(401).json(response);
        return;
      }

      // 检查用户状态
      if (!user.isActive) {
        const response: ApiResponse = {
          success: false,
          error: '账户已被禁用',
          timestamp: Date.now()
        };
        res.status(403).json(response);
        return;
      }

      // 生成JWT令牌
      const token = jwt.sign(
        {
          userId: user.id,
          username: user.username,
          role: user.role
        },
        this.jwtSecret,
        { expiresIn: this.jwtExpiresIn }
      );

      // 生成刷新令牌
      const refreshToken = jwt.sign(
        { userId: user.id },
        this.jwtSecret,
        { expiresIn: '7d' }
      );

      // 将刷新令牌存储到Redis
      await this.redisService.setex(`refresh_token:${user.id}`, 7 * 24 * 60 * 60, refreshToken);

      // 更新最后登录时间
      await this.updateLastLogin(user.id);

      // 记录登录日志
      logger.info(`User ${username} logged in successfully`, {
        userId: user.id,
        ip: req.ip,
        userAgent: req.get('User-Agent')
      });

      const userAuth: UserAuth = {
        id: user.id,
        username: user.username,
        role: user.role,
        isActive: user.isActive,
        lastLoginAt: new Date(),
        createdAt: user.createdAt
      };

      const response: ApiResponse = {
        success: true,
        data: {
          user: userAuth,
          token,
          refreshToken,
          expiresIn: this.jwtExpiresIn
        },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error during login:', error);
      const response: ApiResponse = {
        success: false,
        error: '登录失败，请稍后重试',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 用户注册
   */
  public register = async (req: Request, res: Response): Promise<void> => {
    try {
      const { username, password, email, role = 'user' } = req.body;
      
      if (!username || !password) {
        const response: ApiResponse = {
          success: false,
          error: '用户名和密码不能为空',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 检查用户名是否已存在
      const existingUser = await this.getUserByUsername(username);
      if (existingUser) {
        const response: ApiResponse = {
          success: false,
          error: '用户名已存在',
          timestamp: Date.now()
        };
        res.status(409).json(response);
        return;
      }

      // 检查邮箱是否已存在
      if (email) {
        const existingEmail = await this.getUserByEmail(email);
        if (existingEmail) {
          const response: ApiResponse = {
            success: false,
            error: '邮箱已被使用',
            timestamp: Date.now()
          };
          res.status(409).json(response);
          return;
        }
      }

      // 密码强度验证
      if (password.length < 6) {
        const response: ApiResponse = {
          success: false,
          error: '密码长度至少6位',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 加密密码
      const hashedPassword = await bcrypt.hash(password, 12);

      // 创建用户
      const userId = await this.createUser({
        username,
        password: hashedPassword,
        email,
        role,
        isActive: true
      });

      logger.info(`New user registered: ${username}`, {
        userId,
        ip: req.ip,
        userAgent: req.get('User-Agent')
      });

      const response: ApiResponse = {
        success: true,
        data: {
          message: '注册成功',
          userId
        },
        timestamp: Date.now()
      };
      
      res.status(201).json(response);
    } catch (error) {
      logger.error('Error during registration:', error);
      const response: ApiResponse = {
        success: false,
        error: '注册失败，请稍后重试',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 刷新令牌
   */
  public refreshToken = async (req: Request, res: Response): Promise<void> => {
    try {
      const { refreshToken } = req.body;
      
      if (!refreshToken) {
        const response: ApiResponse = {
          success: false,
          error: '刷新令牌不能为空',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 验证刷新令牌
      let decoded: any;
      try {
        decoded = jwt.verify(refreshToken, this.jwtSecret);
      } catch (error) {
        const response: ApiResponse = {
          success: false,
          error: '刷新令牌无效',
          timestamp: Date.now()
        };
        res.status(401).json(response);
        return;
      }

      // 检查Redis中的刷新令牌
      const storedToken = await this.redisService.get(`refresh_token:${decoded.userId}`);
      if (storedToken !== refreshToken) {
        const response: ApiResponse = {
          success: false,
          error: '刷新令牌已失效',
          timestamp: Date.now()
        };
        res.status(401).json(response);
        return;
      }

      // 获取用户信息
      const user = await this.getUserById(decoded.userId);
      if (!user || !user.isActive) {
        const response: ApiResponse = {
          success: false,
          error: '用户不存在或已被禁用',
          timestamp: Date.now()
        };
        res.status(401).json(response);
        return;
      }

      // 生成新的访问令牌
      const newToken = jwt.sign(
        {
          userId: user.id,
          username: user.username,
          role: user.role
        },
        this.jwtSecret,
        { expiresIn: this.jwtExpiresIn }
      );

      const response: ApiResponse = {
        success: true,
        data: {
          token: newToken,
          expiresIn: this.jwtExpiresIn
        },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error refreshing token:', error);
      const response: ApiResponse = {
        success: false,
        error: '刷新令牌失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 用户登出
   */
  public logout = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = (req as any).user?.userId;
      
      if (userId) {
        // 删除Redis中的刷新令牌
        await this.redisService.del(`refresh_token:${userId}`);
        
        logger.info(`User ${userId} logged out`);
      }

      const response: ApiResponse = {
        success: true,
        data: { message: '登出成功' },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error during logout:', error);
      const response: ApiResponse = {
        success: false,
        error: '登出失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取当前用户信息
   */
  public getCurrentUser = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = (req as any).user?.userId;
      
      if (!userId) {
        const response: ApiResponse = {
          success: false,
          error: '未授权访问',
          timestamp: Date.now()
        };
        res.status(401).json(response);
        return;
      }

      const user = await this.getUserById(userId);
      if (!user) {
        const response: ApiResponse = {
          success: false,
          error: '用户不存在',
          timestamp: Date.now()
        };
        res.status(404).json(response);
        return;
      }

      const userAuth: UserAuth = {
        id: user.id,
        username: user.username,
        role: user.role,
        isActive: user.isActive,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt
      };

      const response: ApiResponse = {
        success: true,
        data: userAuth,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting current user:', error);
      const response: ApiResponse = {
        success: false,
        error: '获取用户信息失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 修改密码
   */
  public changePassword = async (req: Request, res: Response): Promise<void> => {
    try {
      const userId = (req as any).user?.userId;
      const { currentPassword, newPassword } = req.body;
      
      if (!currentPassword || !newPassword) {
        const response: ApiResponse = {
          success: false,
          error: '当前密码和新密码不能为空',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      if (newPassword.length < 6) {
        const response: ApiResponse = {
          success: false,
          error: '新密码长度至少6位',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const user = await this.getUserById(userId);
      if (!user) {
        const response: ApiResponse = {
          success: false,
          error: '用户不存在',
          timestamp: Date.now()
        };
        res.status(404).json(response);
        return;
      }

      // 验证当前密码
      const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password);
      if (!isCurrentPasswordValid) {
        const response: ApiResponse = {
          success: false,
          error: '当前密码错误',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 加密新密码
      const hashedNewPassword = await bcrypt.hash(newPassword, 12);

      // 更新密码
      await this.updateUserPassword(userId, hashedNewPassword);

      // 删除所有刷新令牌，强制重新登录
      await this.redisService.del(`refresh_token:${userId}`);

      logger.info(`User ${user.username} changed password`);

      const response: ApiResponse = {
        success: true,
        data: { message: '密码修改成功，请重新登录' },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error changing password:', error);
      const response: ApiResponse = {
        success: false,
        error: '修改密码失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  // 私有方法
  private async getUserByUsername(username: string): Promise<any> {
    // 这里应该连接到实际的数据库
    // 暂时使用内存存储作为示例
    const users = await this.redisService.get('users') || '{}';
    const userMap = JSON.parse(users);
    return Object.values(userMap).find((user: any) => user.username === username);
  }

  private async getUserByEmail(email: string): Promise<any> {
    const users = await this.redisService.get('users') || '{}';
    const userMap = JSON.parse(users);
    return Object.values(userMap).find((user: any) => user.email === email);
  }

  private async getUserById(id: string): Promise<any> {
    const users = await this.redisService.get('users') || '{}';
    const userMap = JSON.parse(users);
    return userMap[id];
  }

  private async createUser(userData: any): Promise<string> {
    const userId = `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const user = {
      id: userId,
      ...userData,
      createdAt: new Date(),
      lastLoginAt: null
    };

    const users = await this.redisService.get('users') || '{}';
    const userMap = JSON.parse(users);
    userMap[userId] = user;
    
    await this.redisService.set('users', JSON.stringify(userMap));
    return userId;
  }

  private async updateLastLogin(userId: string): Promise<void> {
    const users = await this.redisService.get('users') || '{}';
    const userMap = JSON.parse(users);
    
    if (userMap[userId]) {
      userMap[userId].lastLoginAt = new Date();
      await this.redisService.set('users', JSON.stringify(userMap));
    }
  }

  private async updateUserPassword(userId: string, hashedPassword: string): Promise<void> {
    const users = await this.redisService.get('users') || '{}';
    const userMap = JSON.parse(users);
    
    if (userMap[userId]) {
      userMap[userId].password = hashedPassword;
      await this.redisService.set('users', JSON.stringify(userMap));
    }
  }
}