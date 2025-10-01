import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { MarketDataService } from '../services/MarketDataService';
import { ApiResponse } from '../types/trading';

/**
 * 市场数据控制器
 * 处理市场数据相关的API请求
 */
export class MarketDataController {
  private marketDataService: MarketDataService;

  constructor() {
    this.marketDataService = MarketDataService.getInstance();
  }

  /**
   * 获取交易对信息
   */
  public getExchangeInfo = async (req: Request, res: Response): Promise<void> => {
    try {
      const exchangeInfo = await this.marketDataService.getExchangeInfo();
      
      const response: ApiResponse = {
        success: true,
        data: exchangeInfo,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting exchange info:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取交易对信息失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取24小时价格变动统计
   */
  public get24hrTicker = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol } = req.query;
      
      const ticker = await this.marketDataService.get24hrTicker(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: ticker,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting 24hr ticker:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取24小时价格统计失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取最新价格
   */
  public getPrice = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const price = await this.marketDataService.getPrice(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: { symbol, price },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting price:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取价格失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取订单簿
   */
  public getOrderBook = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, limit = 100 } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const orderBook = await this.marketDataService.getOrderBook(symbol as string, parseInt(limit as string));
      
      const response: ApiResponse = {
        success: true,
        data: orderBook,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting order book:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取订单簿失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取最近成交记录
   */
  public getRecentTrades = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, limit = 500 } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const trades = await this.marketDataService.getRecentTrades(symbol as string, parseInt(limit as string));
      
      const response: ApiResponse = {
        success: true,
        data: trades,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting recent trades:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取最近成交记录失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取K线数据
   */
  public getKlines = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, interval, startTime, endTime, limit = 500 } = req.query;
      
      if (!symbol || !interval) {
        const response: ApiResponse = {
          success: false,
          error: '缺少必要参数：symbol和interval',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const klines = await this.marketDataService.getKlines({
        symbol: symbol as string,
        interval: interval as string,
        startTime: startTime ? parseInt(startTime as string) : undefined,
        endTime: endTime ? parseInt(endTime as string) : undefined,
        limit: parseInt(limit as string)
      });
      
      const response: ApiResponse = {
        success: true,
        data: klines,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting klines:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取K线数据失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取标记价格
   */
  public getMarkPrice = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol } = req.query;
      
      const markPrice = await this.marketDataService.getMarkPrice(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: markPrice,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting mark price:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取标记价格失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取资金费率
   */
  public getFundingRate = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, startTime, endTime, limit = 100 } = req.query;
      
      const fundingRate = await this.marketDataService.getFundingRate({
        symbol: symbol as string,
        startTime: startTime ? parseInt(startTime as string) : undefined,
        endTime: endTime ? parseInt(endTime as string) : undefined,
        limit: parseInt(limit as string)
      });
      
      const response: ApiResponse = {
        success: true,
        data: fundingRate,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting funding rate:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取资金费率失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取持仓量
   */
  public getOpenInterest = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const openInterest = await this.marketDataService.getOpenInterest(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: openInterest,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting open interest:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取持仓量失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取大户持仓量比率
   */
  public getTopLongShortAccountRatio = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, period = '5m', limit = 30 } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const ratio = await this.marketDataService.getTopLongShortAccountRatio({
        symbol: symbol as string,
        period: period as string,
        limit: parseInt(limit as string)
      });
      
      const response: ApiResponse = {
        success: true,
        data: ratio,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting top long short account ratio:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取大户持仓量比率失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取大户持仓量比率（按持仓量）
   */
  public getTopLongShortPositionRatio = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, period = '5m', limit = 30 } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const ratio = await this.marketDataService.getTopLongShortPositionRatio({
        symbol: symbol as string,
        period: period as string,
        limit: parseInt(limit as string)
      });
      
      const response: ApiResponse = {
        success: true,
        data: ratio,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting top long short position ratio:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取大户持仓量比率失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取多空持仓人数比
   */
  public getGlobalLongShortAccountRatio = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, period = '5m', limit = 30 } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const ratio = await this.marketDataService.getGlobalLongShortAccountRatio({
        symbol: symbol as string,
        period: period as string,
        limit: parseInt(limit as string)
      });
      
      const response: ApiResponse = {
        success: true,
        data: ratio,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting global long short account ratio:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取多空持仓人数比失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取合约持仓量统计
   */
  public getOpenInterestHist = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, period = '5m', limit = 30, startTime, endTime } = req.query;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const openInterestHist = await this.marketDataService.getOpenInterestHist({
        symbol: symbol as string,
        period: period as string,
        limit: parseInt(limit as string),
        startTime: startTime ? parseInt(startTime as string) : undefined,
        endTime: endTime ? parseInt(endTime as string) : undefined
      });
      
      const response: ApiResponse = {
        success: true,
        data: openInterestHist,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting open interest history:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取合约持仓量统计失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取市场数据统计
   */
  public getMarketStats = async (req: Request, res: Response): Promise<void> => {
    try {
      const stats = this.marketDataService.getMarketStats();
      
      const response: ApiResponse = {
        success: true,
        data: stats,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting market stats:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取市场数据统计失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取WebSocket连接状态
   */
  public getWebSocketStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const status = this.marketDataService.getWebSocketStatus();
      
      const response: ApiResponse = {
        success: true,
        data: status,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting WebSocket status:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取WebSocket状态失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 订阅市场数据
   */
  public subscribeMarketData = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbols, streams } = req.body;
      
      if (!symbols || !Array.isArray(symbols) || symbols.length === 0) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对列表',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      await this.marketDataService.subscribeMarketData(symbols, streams);
      
      const response: ApiResponse = {
        success: true,
        data: { message: '订阅成功', symbols, streams },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error subscribing market data:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '订阅市场数据失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 取消订阅市场数据
   */
  public unsubscribeMarketData = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbols, streams } = req.body;
      
      await this.marketDataService.unsubscribeMarketData(symbols, streams);
      
      const response: ApiResponse = {
        success: true,
        data: { message: '取消订阅成功', symbols, streams },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error unsubscribing market data:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '取消订阅市场数据失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };
}