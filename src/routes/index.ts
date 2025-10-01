import { Router } from 'express';
import { authRoutes } from './auth';
import { tradingRoutes } from './trading';
import { marketDataRoutes } from './marketData';
import { authenticate } from '../middleware/auth';
import { standardRateLimit } from '../middleware/rateLimit';
import { ApiResponse } from '../types/trading';

const router = Router();

// 健康检查路由
router.get('/health', (req, res) => {
  const response: ApiResponse = {
    success: true,
    data: {
      status: 'OK',
      timestamp: Date.now(),
      version: process.env.npm_package_version || '1.0.0',
      environment: process.env.NODE_ENV || 'development'
    },
    timestamp: Date.now()
  };
  res.json(response);
});

// API信息路由
router.get('/info', (req, res) => {
  const response: ApiResponse = {
    success: true,
    data: {
      name: 'Binance Futures Trading System API',
      version: process.env.npm_package_version || '1.0.0',
      description: '币安合约交易系统API',
      endpoints: {
        auth: '/api/auth',
        trading: '/api/trading',
        marketData: '/api/market'
      },
      features: [
        '用户认证和授权',
        '合约交易',
        '订单管理',
        '风险控制',
        '资金管理',
        '市场数据',
        'WebSocket实时数据'
      ]
    },
    timestamp: Date.now()
  };
  res.json(response);
});

// 认证相关路由（不需要认证）
router.use('/auth', standardRateLimit, authRoutes);

// 市场数据路由（不需要认证，但有限流）
router.use('/market', standardRateLimit, marketDataRoutes);

// 交易相关路由（需要认证）
router.use('/trading', standardRateLimit, authenticate, tradingRoutes);

// 404处理
router.use('*', (req, res) => {
  const response: ApiResponse = {
    success: false,
    error: `API端点不存在: ${req.method} ${req.originalUrl}`,
    code: 404,
    timestamp: Date.now()
  };
  res.status(404).json(response);
});

export { router as apiRoutes };