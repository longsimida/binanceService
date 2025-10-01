import { Request, Response, NextFunction } from 'express';
import { validationResult, ValidationError } from 'express-validator';

/**
 * 请求验证中间件
 * 检查express-validator的验证结果，如果有错误则返回400状态码
 */
export const validateRequest = (req: Request, res: Response, next: NextFunction): void => {
  const errors = validationResult(req);
  
  if (!errors.isEmpty()) {
    const errorMessages = errors.array().map((error: ValidationError) => {
      if (error.type === 'field') {
        return {
          field: error.path,
          message: error.msg,
          value: error.value
        };
      }
      return {
        message: error.msg
      };
    });

    res.status(400).json({
      success: false,
      message: '请求参数验证失败',
      errors: errorMessages
    });
    return;
  }

  next();
};

/**
 * 自定义验证器：检查交易对格式
 */
export const isValidSymbol = (value: string): boolean => {
  return /^[A-Z]+USDT$/.test(value);
};

/**
 * 自定义验证器：检查订单方向
 */
export const isValidOrderSide = (value: string): boolean => {
  return ['BUY', 'SELL'].includes(value);
};

/**
 * 自定义验证器：检查订单类型
 */
export const isValidOrderType = (value: string): boolean => {
  return [
    'LIMIT',
    'MARKET',
    'STOP',
    'STOP_MARKET',
    'TAKE_PROFIT',
    'TAKE_PROFIT_MARKET'
  ].includes(value);
};

/**
 * 自定义验证器：检查时间有效性
 */
export const isValidTimeInForce = (value: string): boolean => {
  return ['GTC', 'IOC', 'FOK', 'GTX'].includes(value);
};

/**
 * 自定义验证器：检查K线间隔
 */
export const isValidKlineInterval = (value: string): boolean => {
  return [
    '1m', '3m', '5m', '15m', '30m',
    '1h', '2h', '4h', '6h', '8h', '12h',
    '1d', '3d', '1w', '1M'
  ].includes(value);
};

/**
 * 自定义验证器：检查统计周期
 */
export const isValidStatsPeriod = (value: string): boolean => {
  return [
    '5m', '15m', '30m', '1h', '2h', '4h',
    '6h', '12h', '1d'
  ].includes(value);
};

/**
 * 自定义验证器：检查用户角色
 */
export const isValidUserRole = (value: string): boolean => {
  return ['user', 'admin', 'trader'].includes(value);
};

/**
 * 自定义验证器：检查用户状态
 */
export const isValidUserStatus = (value: string): boolean => {
  return ['active', 'inactive', 'suspended'].includes(value);
};

/**
 * 自定义验证器：检查工作类型
 */
export const isValidWorkingType = (value: string): boolean => {
  return ['MARK_PRICE', 'CONTRACT_PRICE'].includes(value);
};

/**
 * 自定义验证器：检查保证金模式
 */
export const isValidMarginType = (value: string): boolean => {
  return ['ISOLATED', 'CROSSED'].includes(value);
};

/**
 * 自定义验证器：检查仓位方向
 */
export const isValidPositionSide = (value: string): boolean => {
  return ['BOTH', 'LONG', 'SHORT'].includes(value);
};

/**
 * 自定义验证器：检查价格精度
 */
export const isValidPrice = (value: number, precision: number = 8): boolean => {
  if (value <= 0) return false;
  
  const decimalPlaces = (value.toString().split('.')[1] || '').length;
  return decimalPlaces <= precision;
};

/**
 * 自定义验证器：检查数量精度
 */
export const isValidQuantity = (value: number, precision: number = 8): boolean => {
  if (value <= 0) return false;
  
  const decimalPlaces = (value.toString().split('.')[1] || '').length;
  return decimalPlaces <= precision;
};

/**
 * 自定义验证器：检查杠杆倍数
 */
export const isValidLeverage = (value: number): boolean => {
  return Number.isInteger(value) && value >= 1 && value <= 125;
};

/**
 * 自定义验证器：检查百分比
 */
export const isValidPercentage = (value: number): boolean => {
  return value >= 0 && value <= 100;
};

/**
 * 自定义验证器：检查时间戳
 */
export const isValidTimestamp = (value: number): boolean => {
  const now = Date.now();
  const oneYearAgo = now - (365 * 24 * 60 * 60 * 1000);
  const oneYearLater = now + (365 * 24 * 60 * 60 * 1000);
  
  return value >= oneYearAgo && value <= oneYearLater;
};

/**
 * 自定义验证器：检查WebSocket流名称
 */
export const isValidStreamName = (value: string): boolean => {
  // 检查常见的WebSocket流格式
  const patterns = [
    /^[a-z]+usdt@ticker$/, // 24hr ticker
    /^[a-z]+usdt@depth\d*$/, // order book
    /^[a-z]+usdt@trade$/, // trade stream
    /^[a-z]+usdt@kline_\w+$/, // kline stream
    /^[a-z]+usdt@markPrice$/, // mark price
    /^[a-z]+usdt@aggTrade$/, // aggregate trade
    /^[a-z]+usdt@bookTicker$/ // book ticker
  ];
  
  return patterns.some(pattern => pattern.test(value));
};

/**
 * 验证分页参数
 */
export const validatePagination = (page?: number, limit?: number): { page: number; limit: number } => {
  const validPage = Math.max(1, Math.floor(page || 1));
  const validLimit = Math.min(1000, Math.max(1, Math.floor(limit || 20)));
  
  return { page: validPage, limit: validLimit };
};

/**
 * 验证时间范围
 */
export const validateTimeRange = (startTime?: number, endTime?: number): { startTime?: number; endTime?: number } => {
  const now = Date.now();
  const maxRange = 30 * 24 * 60 * 60 * 1000; // 30天
  
  let validStartTime = startTime;
  let validEndTime = endTime;
  
  // 如果没有提供结束时间，使用当前时间
  if (!validEndTime) {
    validEndTime = now;
  }
  
  // 如果没有提供开始时间，使用结束时间前30天
  if (!validStartTime) {
    validStartTime = validEndTime - maxRange;
  }
  
  // 确保时间范围不超过30天
  if (validEndTime - validStartTime > maxRange) {
    validStartTime = validEndTime - maxRange;
  }
  
  // 确保开始时间不晚于结束时间
  if (validStartTime > validEndTime) {
    [validStartTime, validEndTime] = [validEndTime, validStartTime];
  }
  
  return {
    startTime: validStartTime,
    endTime: validEndTime
  };
};

/**
 * 清理和验证字符串输入
 */
export const sanitizeString = (value: string, maxLength: number = 255): string => {
  if (typeof value !== 'string') {
    return '';
  }
  
  return value
    .trim()
    .substring(0, maxLength)
    .replace(/[<>"'&]/g, ''); // 移除潜在的XSS字符
};

/**
 * 验证和清理数字输入
 */
export const sanitizeNumber = (value: any, min?: number, max?: number): number | null => {
  const num = parseFloat(value);
  
  if (isNaN(num)) {
    return null;
  }
  
  if (min !== undefined && num < min) {
    return min;
  }
  
  if (max !== undefined && num > max) {
    return max;
  }
  
  return num;
};

/**
 * 验证和清理整数输入
 */
export const sanitizeInteger = (value: any, min?: number, max?: number): number | null => {
  const num = parseInt(value);
  
  if (isNaN(num)) {
    return null;
  }
  
  if (min !== undefined && num < min) {
    return min;
  }
  
  if (max !== undefined && num > max) {
    return max;
  }
  
  return num;
};