import * as winston from 'winston';
import { config } from '../config';
import * as path from 'path';
import * as fs from 'fs';

// 确保日志目录存在
const logDir = path.dirname(config.logging.file);
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// 自定义日志格式
const logFormat = winston.format.combine(
  winston.format.timestamp({
    format: 'YYYY-MM-DD HH:mm:ss'
  }),
  winston.format.errors({ stack: true }),
  winston.format.json(),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    let log = `${timestamp} [${level.toUpperCase()}]: ${message}`;
    
    if (Object.keys(meta).length > 0) {
      log += ` ${JSON.stringify(meta, null, 2)}`;
    }
    
    return log;
  })
);

// 创建logger实例
export const logger = winston.createLogger({
  level: config.logging.level,
  format: logFormat,
  defaultMeta: { service: 'binance-trading-system' },
  transports: [
    // 文件日志
    new winston.transports.File({
      filename: config.logging.file,
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
      tailable: true
    }),
    
    // 错误日志单独文件
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true
    })
  ]
});

// 开发环境下同时输出到控制台
if (config.nodeEnv === 'development') {
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.colorize(),
      winston.format.simple(),
      winston.format.printf(({ timestamp, level, message, ...meta }) => {
        let log = `${timestamp} [${level}]: ${message}`;
        
        if (Object.keys(meta).length > 0) {
          log += ` ${JSON.stringify(meta, (key, value) => {
            // 隐藏敏感信息
            if (key.toLowerCase().includes('secret') || 
                key.toLowerCase().includes('password') || 
                key.toLowerCase().includes('key')) {
              return '***';
            }
            return value;
          }, 2)}`;
        }
        
        return log;
      })
    )
  }));
}

// 导出便捷方法
export const logInfo = (message: string, meta?: any) => logger.info(message, meta);
export const logError = (message: string, error?: any) => logger.error(message, { error });
export const logWarn = (message: string, meta?: any) => logger.warn(message, meta);
export const logDebug = (message: string, meta?: any) => logger.debug(message, meta);

// 交易相关的专用日志方法
export const logTrade = (action: string, data: any) => {
  logger.info(`[TRADE] ${action}`, {
    ...data,
    timestamp: new Date().toISOString()
  });
};

export const logOrder = (action: string, data: any) => {
  logger.info(`[ORDER] ${action}`, {
    ...data,
    timestamp: new Date().toISOString()
  });
};

export const logRisk = (action: string, data: any) => {
  logger.warn(`[RISK] ${action}`, {
    ...data,
    timestamp: new Date().toISOString()
  });
};

export const logWebSocket = (action: string, data: any) => {
  logger.debug(`[WS] ${action}`, {
    ...data,
    timestamp: new Date().toISOString()
  });
};

export default logger;