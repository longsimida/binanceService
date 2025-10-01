import * as dotenv from 'dotenv';
import { Config } from '../types';

// 加载环境变量
dotenv.config();

// 验证必需的环境变量
const requiredEnvVars = [
  'BINANCE_API_KEY',
  'BINANCE_API_SECRET',
  'DATABASE_URL',
  'JWT_SECRET'
];

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    throw new Error(`Missing required environment variable: ${envVar}`);
  }
}

// 配置对象
export const config: Config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  
  binance: {
    apiKey: process.env.BINANCE_API_KEY!,
    apiSecret: process.env.BINANCE_API_SECRET!,
    testnet: process.env.BINANCE_TESTNET === 'true'
  },
  
  database: {
    url: process.env.DATABASE_URL!,
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    name: process.env.DB_NAME || 'binance_trading',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || ''
  },
  
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined
  },
  
  jwt: {
    secret: process.env.JWT_SECRET!,
    expiresIn: process.env.JWT_EXPIRES_IN || '24h'
  },
  
  trading: {
    defaultOrderInterval: parseInt(process.env.DEFAULT_ORDER_INTERVAL || '10', 10),
    defaultSplitCount: parseInt(process.env.DEFAULT_SPLIT_COUNT || '10', 10),
    maxPositionValue: parseFloat(process.env.MAX_POSITION_VALUE || '10000'),
    defaultLeverage: parseInt(process.env.DEFAULT_LEVERAGE || '1', 10)
  },
  
  risk: {
    maxLossPercentage: parseFloat(process.env.MAX_LOSS_PERCENTAGE || '5.0'),
    maxDailyTrades: parseInt(process.env.MAX_DAILY_TRADES || '100', 10),
    riskCheckInterval: parseInt(process.env.RISK_CHECK_INTERVAL || '5000', 10)
  },
  
  websocket: {
    reconnectInterval: parseInt(process.env.WS_RECONNECT_INTERVAL || '5000', 10),
    pingInterval: parseInt(process.env.WS_PING_INTERVAL || '30000', 10)
  },
  
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    file: process.env.LOG_FILE || 'logs/trading.log'
  }
};

// 开发环境下打印配置信息（隐藏敏感信息）
if (config.nodeEnv === 'development') {
  console.log('Configuration loaded:', {
    ...config,
    binance: {
      ...config.binance,
      apiKey: config.binance.apiKey.substring(0, 8) + '...',
      apiSecret: '***'
    },
    database: {
      ...config.database,
      password: '***'
    },
    jwt: {
      ...config.jwt,
      secret: '***'
    }
  });
}

export default config;