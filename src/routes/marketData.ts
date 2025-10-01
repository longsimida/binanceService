import { Router, Request, Response } from 'express';
import { ApiResponse } from '../types/trading';
import { BinanceService } from '../services/BinanceService';
import { RedisService } from '../services/RedisService';

const router = Router();
const binanceService = BinanceService.getInstance();
const redisService = RedisService.getInstance();

/**
 * 获取交易对信息
 */
router.get('/symbols', async (req: Request, res: Response) => {
  try {
    const cacheKey = 'market:symbols';
    const cached = await redisService.get(cacheKey);
    
    if (cached) {
      const response: ApiResponse = {
        success: true,
        data: JSON.parse(cached),
        timestamp: Date.now()
      };
      return res.json(response);
    }

    const symbols = await binanceService.getExchangeInfo();
    await redisService.set(cacheKey, JSON.stringify(symbols), 300); // 缓存5分钟

    const response: ApiResponse = {
      success: true,
      data: symbols,
      timestamp: Date.now()
    };
    res.json(response);
  } catch (error) {
    const response: ApiResponse = {
      success: false,
      error: error instanceof Error ? error.message : '获取交易对信息失败',
      timestamp: Date.now()
    };
    res.status(500).json(response);
  }
});

/**
 * 获取K线数据
 */
router.get('/klines/:symbol', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    const { interval = '1m', limit = '100' } = req.query;
    
    const cacheKey = `market:klines:${symbol}:${interval}:${limit}`;
    const cached = await redisService.get(cacheKey);
    
    if (cached) {
      const response: ApiResponse = {
        success: true,
        data: JSON.parse(cached),
        timestamp: Date.now()
      };
      return res.json(response);
    }

    const klines = await binanceService.getKlines({
      symbol: symbol.toUpperCase(),
      interval: interval as string,
      limit: parseInt(limit as string)
    });
    
    await redisService.set(cacheKey, JSON.stringify(klines), 60); // 缓存1分钟

    const response: ApiResponse = {
      success: true,
      data: klines,
      timestamp: Date.now()
    };
    res.json(response);
  } catch (error) {
    const response: ApiResponse = {
      success: false,
      error: error instanceof Error ? error.message : '获取K线数据失败',
      timestamp: Date.now()
    };
    res.status(500).json(response);
  }
});

/**
 * 获取24小时价格变动统计
 */
router.get('/ticker/:symbol', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    
    const cacheKey = `market:ticker:${symbol}`;
    const cached = await redisService.get(cacheKey);
    
    if (cached) {
      const response: ApiResponse = {
        success: true,
        data: JSON.parse(cached),
        timestamp: Date.now()
      };
      return res.json(response);
    }

    const ticker = await binanceService.get24hrTicker(symbol.toUpperCase());
    await redisService.set(cacheKey, JSON.stringify(ticker), 30); // 缓存30秒

    const response: ApiResponse = {
      success: true,
      data: ticker,
      timestamp: Date.now()
    };
    res.json(response);
  } catch (error) {
    const response: ApiResponse = {
      success: false,
      error: error instanceof Error ? error.message : '获取价格统计失败',
      timestamp: Date.now()
    };
    res.status(500).json(response);
  }
});

/**
 * 获取深度信息
 */
router.get('/depth/:symbol', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    const { limit = '100' } = req.query;
    
    const cacheKey = `market:depth:${symbol}:${limit}`;
    const cached = await redisService.get(cacheKey);
    
    if (cached) {
      const response: ApiResponse = {
        success: true,
        data: JSON.parse(cached),
        timestamp: Date.now()
      };
      return res.json(response);
    }

    const depth = await binanceService.getOrderBook({
      symbol: symbol.toUpperCase(),
      limit: parseInt(limit as string)
    });
    
    await redisService.set(cacheKey, JSON.stringify(depth), 10); // 缓存10秒

    const response: ApiResponse = {
      success: true,
      data: depth,
      timestamp: Date.now()
    };
    res.json(response);
  } catch (error) {
    const response: ApiResponse = {
      success: false,
      error: error instanceof Error ? error.message : '获取深度信息失败',
      timestamp: Date.now()
    };
    res.status(500).json(response);
  }
});

/**
 * 获取最新价格
 */
router.get('/price/:symbol', async (req: Request, res: Response) => {
  try {
    const { symbol } = req.params;
    
    const cacheKey = `market:price:${symbol}`;
    const cached = await redisService.get(cacheKey);
    
    if (cached) {
      const response: ApiResponse = {
        success: true,
        data: JSON.parse(cached),
        timestamp: Date.now()
      };
      return res.json(response);
    }

    const price = await binanceService.getSymbolPrice(symbol.toUpperCase());
    await redisService.set(cacheKey, JSON.stringify(price), 5); // 缓存5秒

    const response: ApiResponse = {
      success: true,
      data: price,
      timestamp: Date.now()
    };
    res.json(response);
  } catch (error) {
    const response: ApiResponse = {
      success: false,
      error: error instanceof Error ? error.message : '获取价格失败',
      timestamp: Date.now()
    };
    res.status(500).json(response);
  }
});

/**
 * 获取所有交易对的最新价格
 */
router.get('/prices', async (req: Request, res: Response) => {
  try {
    const cacheKey = 'market:prices:all';
    const cached = await redisService.get(cacheKey);
    
    if (cached) {
      const response: ApiResponse = {
        success: true,
        data: JSON.parse(cached),
        timestamp: Date.now()
      };
      return res.json(response);
    }

    const prices = await binanceService.getAllPrices();
    await redisService.set(cacheKey, JSON.stringify(prices), 10); // 缓存10秒

    const response: ApiResponse = {
      success: true,
      data: prices,
      timestamp: Date.now()
    };
    res.json(response);
  } catch (error) {
    const response: ApiResponse = {
      success: false,
      error: error instanceof Error ? error.message : '获取所有价格失败',
      timestamp: Date.now()
    };
    res.status(500).json(response);
  }
});

export { router as marketDataRoutes };