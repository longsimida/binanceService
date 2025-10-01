import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { TradingService } from '../services/TradingService';
import { OrderManagementService } from '../services/OrderManagementService';
import { RiskManagementService } from '../services/RiskManagementService';
import { FundManagementService } from '../services/FundManagementService';
import { CreateOrderRequest, CancelOrderRequest, ChangeLeverageRequest } from '../types/trading';
import { ApiResponse } from '../types/trading';

/**
 * 交易控制器
 * 处理所有交易相关的API请求
 */
export class TradingController {
  private tradingService: TradingService;
  private orderManagementService: OrderManagementService;
  private riskManagementService: RiskManagementService;
  private fundManagementService: FundManagementService;

  constructor() {
    this.tradingService = TradingService.getDefaultInstance();
    this.orderManagementService = OrderManagementService.getInstance();
    this.riskManagementService = RiskManagementService.getInstance();
    this.fundManagementService = FundManagementService.getInstance();
  }

  /**
   * 获取账户信息
   */
  public getAccountInfo = async (req: Request, res: Response): Promise<void> => {
    try {
      const accountInfo = await this.tradingService.getAccountInfo();
      
      const response: ApiResponse = {
        success: true,
        data: accountInfo,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting account info:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取账户信息失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取持仓信息
   */
  public getPositions = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol } = req.query;
      const positions = await this.tradingService.getPositions(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: positions,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting positions:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取持仓信息失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 创建订单
   */
  public createOrder = async (req: Request, res: Response): Promise<void> => {
    try {
      const orderRequest: CreateOrderRequest = req.body;
      
      // 验证请求参数
      if (!orderRequest.symbol || !orderRequest.side || !orderRequest.type || !orderRequest.quantity) {
        const response: ApiResponse = {
          success: false,
          error: '缺少必要参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 获取账户信息进行风险检查
      const accountInfo = await this.tradingService.getAccountInfo();
      
      // 风险检查
      const riskCheck = await this.riskManagementService.checkOrderRisk(orderRequest, accountInfo);
      if (!riskCheck.allowed) {
        const response: ApiResponse = {
          success: false,
          error: riskCheck.reason || '风险检查未通过',
          code: 4001,
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 资金检查
      const fundCheck = await this.fundManagementService.checkFundAvailability(orderRequest, accountInfo);
      if (!fundCheck.available) {
        const response: ApiResponse = {
          success: false,
          error: fundCheck.recommendation || '资金不足',
          code: 4002,
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      // 创建订单
      let result;
      if (orderRequest.splitCount && orderRequest.splitCount > 1) {
        // 拆分订单
        result = await this.orderManagementService.createSplitOrder(orderRequest);
      } else {
        // 普通订单
        result = await this.tradingService.createOrder(orderRequest);
      }
      
      const response: ApiResponse = {
        success: true,
        data: result,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error creating order:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '创建订单失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 开多仓
   */
  public openLong = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, quantity, price, orderType = 'MARKET' } = req.body;
      
      if (!symbol || !quantity) {
        const response: ApiResponse = {
          success: false,
          error: '缺少必要参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const result = await this.tradingService.openLong(symbol, quantity, price, orderType);
      
      const response: ApiResponse = {
        success: true,
        data: result,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error opening long position:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '开多仓失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 平多仓
   */
  public closeLong = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, quantity, price, orderType = 'MARKET' } = req.body;
      
      if (!symbol) {
        const response: ApiResponse = {
          success: false,
          error: '缺少交易对参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const result = await this.tradingService.closeLong(symbol, quantity, price, orderType);
      
      const response: ApiResponse = {
        success: true,
        data: result,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error closing long position:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '平多仓失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 取消订单
   */
  public cancelOrder = async (req: Request, res: Response): Promise<void> => {
    try {
      const cancelRequest: CancelOrderRequest = req.body;
      
      if (!cancelRequest.symbol || (!cancelRequest.orderId && !cancelRequest.origClientOrderId)) {
        const response: ApiResponse = {
          success: false,
          error: '缺少必要参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const result = await this.tradingService.cancelOrder(cancelRequest);
      
      const response: ApiResponse = {
        success: true,
        data: result,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error canceling order:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '取消订单失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取订单列表
   */
  public getOrders = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol, orderId, startTime, endTime, limit = 500 } = req.query;
      
      const orders = await this.tradingService.getOrders({
        symbol: symbol as string,
        orderId: orderId as string,
        startTime: startTime ? parseInt(startTime as string) : undefined,
        endTime: endTime ? parseInt(endTime as string) : undefined,
        limit: parseInt(limit as string)
      });
      
      const response: ApiResponse = {
        success: true,
        data: orders,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting orders:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取订单列表失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取活跃订单
   */
  public getActiveOrders = async (req: Request, res: Response): Promise<void> => {
    try {
      const { symbol } = req.query;
      const orders = await this.orderManagementService.getActiveOrders(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: orders,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting active orders:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取活跃订单失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 修改杠杆
   */
  public changeLeverage = async (req: Request, res: Response): Promise<void> => {
    try {
      const leverageRequest: ChangeLeverageRequest = req.body;
      
      if (!leverageRequest.symbol || !leverageRequest.leverage) {
        const response: ApiResponse = {
          success: false,
          error: '缺少必要参数',
          timestamp: Date.now()
        };
        res.status(400).json(response);
        return;
      }

      const result = await this.tradingService.changeLeverage(leverageRequest.symbol, leverageRequest.leverage);
      
      const response: ApiResponse = {
        success: true,
        data: result,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error changing leverage:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '修改杠杆失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取市场数据
   */
  public getMarketData = async (req: Request, res: Response): Promise<void> => {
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

      const marketData = await this.tradingService.getMarketData(symbol as string);
      
      const response: ApiResponse = {
        success: true,
        data: marketData,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting market data:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取市场数据失败',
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

      const orderBook = await this.tradingService.getOrderBook(symbol as string, parseInt(limit as string));
      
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
   * 获取交易统计
   */
  public getTradingStats = async (req: Request, res: Response): Promise<void> => {
    try {
      const stats = this.tradingService.getTradingStats();
      
      const response: ApiResponse = {
        success: true,
        data: stats,
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting trading stats:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取交易统计失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取风险状态
   */
  public getRiskStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const accountInfo = await this.tradingService.getAccountInfo();
      const positions = await this.tradingService.getPositions();
      
      const riskStatus = await this.riskManagementService.checkAccountRisk(accountInfo, positions);
      const riskStats = this.riskManagementService.getRiskStats();
      
      const response: ApiResponse = {
        success: true,
        data: {
          ...riskStatus,
          stats: riskStats
        },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting risk status:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取风险状态失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 获取资金状态
   */
  public getFundStatus = async (req: Request, res: Response): Promise<void> => {
    try {
      const accountInfo = await this.tradingService.getAccountInfo();
      const positions = await this.tradingService.getPositions();
      
      const fundUtilization = await this.fundManagementService.getFundUtilization(accountInfo);
      const accountPnL = this.fundManagementService.calculateAccountPnL(positions);
      const fundStats = this.fundManagementService.getFundStats();
      
      const response: ApiResponse = {
        success: true,
        data: {
          utilization: fundUtilization,
          pnl: accountPnL,
          stats: fundStats
        },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error getting fund status:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '获取资金状态失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 紧急停止
   */
  public emergencyStop = async (req: Request, res: Response): Promise<void> => {
    try {
      const { reason = '手动触发紧急停止' } = req.body;
      
      await this.riskManagementService.triggerEmergencyStop(reason);
      
      const response: ApiResponse = {
        success: true,
        data: { message: '紧急停止已触发' },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error triggering emergency stop:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '触发紧急停止失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };

  /**
   * 清除紧急停止
   */
  public clearEmergencyStop = async (req: Request, res: Response): Promise<void> => {
    try {
      await this.riskManagementService.clearEmergencyStop();
      
      const response: ApiResponse = {
        success: true,
        data: { message: '紧急停止已清除' },
        timestamp: Date.now()
      };
      
      res.json(response);
    } catch (error) {
      logger.error('Error clearing emergency stop:', error);
      const response: ApiResponse = {
        success: false,
        error: error instanceof Error ? error.message : '清除紧急停止失败',
        timestamp: Date.now()
      };
      res.status(500).json(response);
    }
  };
}