import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import * as dotenv from 'dotenv';
import * as path from 'path';

// 服务导入
import { DatabaseService } from './services/DatabaseService';
import { RedisService } from './services/RedisService';
import { BinanceService } from './services/BinanceService';
import { WebSocketService } from './services/WebSocketService';
import { OrderSplitService } from './services/OrderSplitService';
import { AutoCancelService } from './services/AutoCancelService';
import { RiskManagementService } from './services/RiskManagementService';
import { FundManagementService } from './services/FundManagementService';

// 路由导入
import { apiRoutes } from './routes';

// 中间件导入
import { AuthMiddleware } from './middleware/auth';
import { RateLimitMiddleware } from './middleware/rateLimit';

// 加载环境变量
dotenv.config();

interface AppServices {
  database: DatabaseService;
  redis: RedisService;
  binance: BinanceService;
  webSocket: WebSocketService;
  orderSplit: OrderSplitService;
  autoCancel: AutoCancelService;
  riskManagement: RiskManagementService;
  fundManagement: FundManagementService;
  auth: AuthMiddleware;
  rateLimit: RateLimitMiddleware;
}

class TradingApp {
  private app: Application;
  private server: any;
  private io: SocketIOServer;
  private services: AppServices;
  private isInitialized: boolean = false;

  constructor() {
    this.app = express();
    this.server = createServer(this.app);
    this.io = new SocketIOServer(this.server, {
      cors: {
        origin: process.env.FRONTEND_URL || 'http://localhost:3000',
        methods: ['GET', 'POST'],
        credentials: true
      },
      transports: ['websocket', 'polling']
    });

    // 初始化服务
    this.initializeServices();
  }

  /**
   * 初始化所有服务
   */
  private initializeServices(): void {
    // 基础服务
    const database = new DatabaseService();
    const redis = new RedisService();
    const binance = new BinanceService(redis, database);
    const webSocket = new WebSocketService(redis, database);
    
    // 业务服务
    const orderSplit = new OrderSplitService(binance, redis, database);
    const autoCancel = new AutoCancelService(binance, redis, database);
    const riskManagement = new RiskManagementService(redis, database);
    const fundManagement = new FundManagementService(redis, database);
    
    // 中间件服务
    const auth = new AuthMiddleware(redis, database);
    const rateLimit = new RateLimitMiddleware(redis);

    this.services = {
      database,
      redis,
      binance,
      webSocket,
      orderSplit,
      autoCancel,
      riskManagement,
      fundManagement,
      auth,
      rateLimit
    };
  }

  /**
   * 初始化应用
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized) {
      console.log('应用已初始化');
      return;
    }

    try {
      console.log('开始初始化交易系统...');

      // 1. 初始化基础服务
      await this.initializeBaseServices();

      // 2. 配置Express中间件
      this.configureMiddleware();

      // 3. 配置路由
      this.configureRoutes();

      // 4. 配置错误处理
      this.configureErrorHandling();

      // 5. 配置Socket.IO
      this.configureSocketIO();

      // 6. 启动业务服务
      await this.startBusinessServices();

      this.isInitialized = true;
      console.log('交易系统初始化完成');
    } catch (error) {
      console.error('初始化失败:', error);
      throw error;
    }
  }

  /**
   * 初始化基础服务
   */
  private async initializeBaseServices(): Promise<void> {
    console.log('🚀 初始化基础服务...');

    // 初始化Redis（允许失败，使用内存存储）
    try {
      await this.services.redis.initialize();
      const redisStatus = this.services.redis.isHealthy() ? '✅ Redis服务' : '📦 内存存储模式';
      console.log(`✓ ${redisStatus}初始化完成`);
    } catch (error) {
      console.log('📦 Redis不可用，使用内存存储模式');
    }

    // 初始化数据库（允许失败，使用内存存储）
    try {
      await this.services.database.initialize();
      const dbStatus = this.services.database.isHealthy() ? '✅ 数据库服务' : '📦 内存数据库模式';
      console.log(`✓ ${dbStatus}初始化完成`);
    } catch (error) {
      console.log('📦 数据库不可用，使用内存数据库模式');
    }

    // 初始化币安服务（允许失败）
    try {
      await this.services.binance.initialize();
      console.log('✓ 币安API服务初始化完成');
    } catch (error) {
      console.log('⚠️  币安API服务初始化失败，交易功能可能受限');
    }

    // 初始化WebSocket服务（允许失败）
    try {
      await this.services.webSocket.initialize();
      console.log('✓ WebSocket服务初始化完成');
    } catch (error) {
      console.log('⚠️  WebSocket服务初始化失败，实时数据功能可能受限');
    }
  }

  /**
   * 配置Express中间件
   */
  private configureMiddleware(): void {
    console.log('配置Express中间件...');

    // 安全中间件
    this.app.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'", 'wss:', 'ws:']
        }
      },
      crossOriginEmbedderPolicy: false
    }));

    // CORS配置
    this.app.use(cors({
      origin: (origin, callback) => {
        const allowedOrigins = [
          process.env.FRONTEND_URL || 'http://localhost:3000',
          'http://localhost:5173', // Vite开发服务器
          'http://127.0.0.1:3000',
          'http://127.0.0.1:5173'
        ];
        
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('不允许的CORS来源'));
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
    }));

    // 压缩中间件
    this.app.use(compression());

    // 请求日志
    if (process.env.NODE_ENV === 'development') {
      this.app.use(morgan('dev'));
    } else {
      this.app.use(morgan('combined'));
    }

    // 解析中间件
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // 全局限流
    const globalLimiter = rateLimit({
      windowMs: 15 * 60 * 1000, // 15分钟
      max: 1000, // 每个IP最多1000个请求
      message: {
        error: '请求过于频繁，请稍后再试',
        code: 'RATE_LIMIT_EXCEEDED'
      },
      standardHeaders: true,
      legacyHeaders: false
    });
    this.app.use(globalLimiter);

    // 静态文件服务
    if (process.env.NODE_ENV === 'production') {
      this.app.use(express.static(path.join(__dirname, '../dist')));
    }

    // 健康检查
    this.app.get('/health', (req: Request, res: Response) => {
      const services = {
        database: this.services.database.isHealthy(),
        redis: this.services.redis.isHealthy(),
        binance: this.services.binance.isConnectionHealthy(),
        webSocket: this.services.webSocket.getConnectionStatus().connected
      };
      
      // 计算整体状态
      const coreServicesUp = services.database || services.redis; // 至少一个存储服务可用
      const status = coreServicesUp ? 'ok' : 'degraded';
      
      res.json({
        status,
        timestamp: new Date().toISOString(),
        services,
        mode: {
          redis: services.redis ? 'connected' : 'memory_fallback',
          database: services.database ? 'connected' : 'memory_fallback'
        },
        message: status === 'ok' ? '系统运行正常' : '系统运行在降级模式'
      });
    });

    console.log('✓ Express中间件配置完成');
  }

  /**
   * 配置路由
   */
  private configureRoutes(): void {
    console.log('配置路由...');

    // 将服务注入到请求对象中
    this.app.use((req: Request, res: Response, next: NextFunction) => {
      (req as any).services = this.services;
      next();
    });

    // API路由
    this.app.use('/api', apiRoutes);

    // 生产环境下的前端路由处理
    if (process.env.NODE_ENV === 'production') {
      this.app.get('*', (req: Request, res: Response) => {
        res.sendFile(path.join(__dirname, '../dist/index.html'));
      });
    }

    console.log('✓ 路由配置完成');
  }

  /**
   * 配置错误处理
   */
  private configureErrorHandling(): void {
    console.log('配置错误处理...');

    // 404处理
    this.app.use((req: Request, res: Response) => {
      res.status(404).json({
        success: false,
        message: '接口不存在',
        code: 'NOT_FOUND',
        path: req.path
      });
    });

    // 全局错误处理
    this.app.use((error: any, req: Request, res: Response, next: NextFunction) => {
      console.error('全局错误:', error);

      // 开发环境返回详细错误信息
      const isDevelopment = process.env.NODE_ENV === 'development';

      let statusCode = 500;
      let message = '服务器内部错误';
      let code = 'INTERNAL_ERROR';

      // 处理特定错误类型
      if (error.name === 'ValidationError') {
        statusCode = 400;
        message = '请求参数验证失败';
        code = 'VALIDATION_ERROR';
      } else if (error.name === 'UnauthorizedError') {
        statusCode = 401;
        message = '未授权访问';
        code = 'UNAUTHORIZED';
      } else if (error.name === 'ForbiddenError') {
        statusCode = 403;
        message = '禁止访问';
        code = 'FORBIDDEN';
      } else if (error.message) {
        message = error.message;
      }

      const errorResponse: any = {
        success: false,
        message,
        code,
        timestamp: new Date().toISOString()
      };

      if (isDevelopment) {
        errorResponse.stack = error.stack;
        errorResponse.details = error;
      }

      res.status(statusCode).json(errorResponse);
    });

    console.log('✓ 错误处理配置完成');
  }

  /**
   * 配置Socket.IO
   */
  private configureSocketIO(): void {
    console.log('配置Socket.IO...');

    this.io.use(async (socket, next) => {
      try {
        // 验证用户身份
        const token = socket.handshake.auth.token;
        if (token) {
          const user = await this.services.auth.verifyAccessToken(token);
          if (user) {
            (socket as any).user = user;
          }
        }
        next();
      } catch (error) {
        console.error('Socket.IO认证失败:', error);
        next(error);
      }
    });

    this.io.on('connection', (socket) => {
      const user = (socket as any).user;
      console.log(`用户连接: ${user ? user.username : 'anonymous'} (${socket.id})`);

      // 订阅市场数据
      socket.on('subscribe_market_data', async (data) => {
        try {
          const { symbol, streams } = data;
          
          if (streams.includes('ticker')) {
            await this.services.webSocket.subscribeTicker(symbol);
            socket.join(`ticker:${symbol}`);
          }
          
          if (streams.includes('depth')) {
            await this.services.webSocket.subscribeDepth(symbol);
            socket.join(`depth:${symbol}`);
          }
          
          if (streams.includes('kline')) {
            await this.services.webSocket.subscribeKline(symbol, '1m');
            socket.join(`kline:${symbol}:1m`);
          }
          
          socket.emit('subscription_success', { symbol, streams });
        } catch (error) {
          socket.emit('subscription_error', { error: error.message });
        }
      });

      // 取消订阅市场数据
      socket.on('unsubscribe_market_data', async (data) => {
        try {
          const { symbol, streams } = data;
          
          if (streams.includes('ticker')) {
            socket.leave(`ticker:${symbol}`);
          }
          
          if (streams.includes('depth')) {
            socket.leave(`depth:${symbol}`);
          }
          
          if (streams.includes('kline')) {
            socket.leave(`kline:${symbol}:1m`);
          }
          
          socket.emit('unsubscription_success', { symbol, streams });
        } catch (error) {
          socket.emit('unsubscription_error', { error: error.message });
        }
      });

      // 订阅用户数据（需要认证）
      socket.on('subscribe_user_data', async () => {
        if (!user) {
          socket.emit('auth_required', { message: '需要登录才能订阅用户数据' });
          return;
        }
        
        try {
          socket.join(`user:${user.id}`);
          socket.emit('user_data_subscribed', { userId: user.id });
        } catch (error) {
          socket.emit('subscription_error', { error: error.message });
        }
      });

      socket.on('disconnect', () => {
        console.log(`用户断开连接: ${user ? user.username : 'anonymous'} (${socket.id})`);
      });
    });

    // 设置市场数据广播
    this.setupMarketDataBroadcast();

    console.log('✓ Socket.IO配置完成');
  }

  /**
   * 设置市场数据广播
   */
  private setupMarketDataBroadcast(): void {
    // 监听Redis中的市场数据更新
    this.services.redis.subscribe('market_data:ticker', (message) => {
      try {
        const data = JSON.parse(message);
        this.io.to(`ticker:${data.symbol}`).emit('ticker_update', data);
      } catch (error) {
        console.error('广播ticker数据失败:', error);
      }
    });

    this.services.redis.subscribe('market_data:depth', (message) => {
      try {
        const data = JSON.parse(message);
        this.io.to(`depth:${data.symbol}`).emit('depth_update', data);
      } catch (error) {
        console.error('广播depth数据失败:', error);
      }
    });

    this.services.redis.subscribe('market_data:kline', (message) => {
      try {
        const data = JSON.parse(message);
        this.io.to(`kline:${data.symbol}:${data.interval}`).emit('kline_update', data);
      } catch (error) {
        console.error('广播kline数据失败:', error);
      }
    });
  }

  /**
   * 启动业务服务
   */
  private async startBusinessServices(): Promise<void> {
    console.log('启动业务服务...');

    // 启动订单拆分服务
    await this.services.orderSplit.start();
    console.log('✓ 订单拆分服务启动完成');

    // 启动自动撤单服务
    await this.services.autoCancel.start();
    console.log('✓ 自动撤单服务启动完成');

    console.log('✓ 所有业务服务启动完成');
  }

  /**
   * 启动服务器
   */
  public async start(port?: number): Promise<void> {
    const serverPort = port || parseInt(process.env.PORT || '3001');

    try {
      // 初始化应用
      await this.initialize();

      // 启动HTTP服务器
      this.server.listen(serverPort, () => {
        console.log(`\n🚀 交易系统服务器启动成功!`);
        console.log(`📍 服务器地址: http://localhost:${serverPort}`);
        console.log(`🔗 API文档: http://localhost:${serverPort}/api`);
        console.log(`💻 环境: ${process.env.NODE_ENV || 'development'}`);
        console.log(`⏰ 启动时间: ${new Date().toLocaleString()}\n`);
      });

      // 优雅关闭处理
      this.setupGracefulShutdown();
    } catch (error) {
      console.error('服务器启动失败:', error);
      process.exit(1);
    }
  }

  /**
   * 设置优雅关闭
   */
  private setupGracefulShutdown(): void {
    const shutdown = async (signal: string) => {
      console.log(`\n收到 ${signal} 信号，开始优雅关闭...`);

      try {
        // 停止接受新连接
        this.server.close(() => {
          console.log('HTTP服务器已关闭');
        });

        // 关闭Socket.IO
        this.io.close(() => {
          console.log('Socket.IO服务器已关闭');
        });

        // 停止业务服务
        await this.services.autoCancel.stop();
        console.log('自动撤单服务已停止');

        await this.services.orderSplit.stop();
        console.log('订单拆分服务已停止');

        // 关闭WebSocket连接
        await this.services.webSocket.disconnect();
        console.log('WebSocket连接已关闭');

        // 关闭数据库连接
        await this.services.database.close();
        console.log('数据库连接已关闭');

        // 关闭Redis连接
        await this.services.redis.close();
        console.log('Redis连接已关闭');

        console.log('优雅关闭完成');
        process.exit(0);
      } catch (error) {
        console.error('优雅关闭失败:', error);
        process.exit(1);
      }
    };

    // 监听关闭信号
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    // 监听未捕获的异常
    process.on('uncaughtException', (error) => {
      console.error('未捕获的异常:', error);
      shutdown('uncaughtException');
    });

    process.on('unhandledRejection', (reason, promise) => {
      console.error('未处理的Promise拒绝:', reason);
      console.error('Promise:', promise);
      shutdown('unhandledRejection');
    });
  }

  /**
   * 获取应用实例
   */
  public getApp(): Application {
    return this.app;
  }

  /**
   * 获取服务实例
   */
  public getServices(): AppServices {
    return this.services;
  }

  /**
   * 获取Socket.IO实例
   */
  public getIO(): SocketIOServer {
    return this.io;
  }
}

// 导出应用类和实例
export { TradingApp, AppServices };

// 如果直接运行此文件，启动服务器
if (require.main === module) {
  const app = new TradingApp();
  app.start().catch(error => {
    console.error('应用启动失败:', error);
    process.exit(1);
  });
}

export default TradingApp;