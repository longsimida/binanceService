import * as ccxt from 'ccxt';
import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';
import {
  Order,
  Position,
  AccountInfo,
  MarketData,
  OrderBook,
  KlineData,
  OrderSide,
  OrderType,
  TimeInForce,
  WorkingType,
  PositionSide
} from '../types/trading';

interface BinanceConfig {
  apiKey: string;
  secret: string;
  sandbox?: boolean;
  testnet?: boolean;
}

interface OrderParams {
  symbol: string;
  side: OrderSide;
  type: OrderType;
  amount: number;
  price?: number;
  timeInForce?: TimeInForce;
  reduceOnly?: boolean;
  closePosition?: boolean;
  stopPrice?: number;
  workingType?: WorkingType;
  positionSide?: PositionSide;
}

export class BinanceService {
  private static instance: BinanceService;
  private exchange: ccxt.binance;
  private redisService: RedisService;
  private databaseService: DatabaseService;
  private isConnected: boolean = false;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 5;
  private reconnectDelay: number = 5000; // 5秒

  constructor(config?: BinanceConfig) {
    const defaultConfig: BinanceConfig = {
      apiKey: process.env.BINANCE_API_KEY || '',
      secret: process.env.BINANCE_API_SECRET || '',
      testnet: process.env.BINANCE_TESTNET === 'true',
      sandbox: process.env.BINANCE_TESTNET === 'true'
    };
    
    const finalConfig = { ...defaultConfig, ...config };
    
    this.redisService = RedisService.getInstance();
    this.databaseService = DatabaseService.getInstance();
    
    // 初始化CCXT交易所实例
    this.exchange = new ccxt.binance({
      apiKey: finalConfig.apiKey,
      secret: finalConfig.secret,
      sandbox: finalConfig.sandbox || false,
      enableRateLimit: true,
      rateLimit: 1200, // 每分钟1200次请求
      options: {
        defaultType: 'future', // 使用合约交易
        recvWindow: 10000,
        timeDifference: 0,
        adjustForTimeDifference: true
      }
    });

    // 设置测试网络
    if (finalConfig.testnet) {
      this.exchange.setSandboxMode(true);
    }
  }

  /**
   * 获取单例实例
   */
  public static getInstance(config?: BinanceConfig): BinanceService {
    if (!BinanceService.instance) {
      BinanceService.instance = new BinanceService(config);
    }
    return BinanceService.instance;
  }

  /**
   * 初始化连接
   */
  public async initialize(): Promise<void> {
    try {
      // 测试连接
      await this.exchange.loadMarkets();
      
      // 验证API权限
      const account = await this.exchange.fetchBalance();
      
      this.isConnected = true;
      this.reconnectAttempts = 0;
      
      console.log('Binance API连接成功');
      
      // 缓存交易对信息
      await this.cacheExchangeInfo();
      
    } catch (error) {
      console.error('Binance API连接失败:', error);
      this.isConnected = false;
      
      // 在开发模式下，允许没有有效API密钥的情况
      if (process.env.NODE_ENV === 'development') {
        console.warn('⚠️ 开发模式：Binance API不可用，使用模拟交易');
        this.isConnected = false;
        return;
      }
      
      throw error;
    }
  }

  /**
   * 检查连接状态
   */
  public isConnectionHealthy(): boolean {
    return this.isConnected;
  }

  /**
   * 重新连接
   */
  public async reconnect(): Promise<void> {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      throw new Error('达到最大重连次数');
    }

    this.reconnectAttempts++;
    console.log(`尝试重连 (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
    
    await new Promise(resolve => setTimeout(resolve, this.reconnectDelay));
    
    try {
      await this.initialize();
    } catch (error) {
      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        await this.reconnect();
      } else {
        throw error;
      }
    }
  }

  /**
   * 获取账户信息
   */
  public async getAccountInfo(): Promise<AccountInfo> {
    try {
      const balance = await this.exchange.fetchBalance();
      const account = await this.exchange.fapiPrivateGetAccount();
      
      return {
        totalWalletBalance: parseFloat(account.totalWalletBalance),
        totalUnrealizedProfit: parseFloat(account.totalUnrealizedProfit),
        totalMarginBalance: parseFloat(account.totalMarginBalance),
        totalInitialMargin: parseFloat(account.totalInitialMargin),
        totalMaintMargin: parseFloat(account.totalMaintMargin),
        availableBalance: parseFloat(account.availableBalance),
        maxWithdrawAmount: parseFloat(account.maxWithdrawAmount),
        assets: account.assets.map((asset: any) => ({
          asset: asset.asset,
          walletBalance: parseFloat(asset.walletBalance),
          unrealizedProfit: parseFloat(asset.unrealizedProfit),
          marginBalance: parseFloat(asset.marginBalance),
          maintMargin: parseFloat(asset.maintMargin),
          initialMargin: parseFloat(asset.initialMargin),
          positionInitialMargin: parseFloat(asset.positionInitialMargin),
          openOrderInitialMargin: parseFloat(asset.openOrderInitialMargin),
          crossWalletBalance: parseFloat(asset.crossWalletBalance),
          crossUnPnl: parseFloat(asset.crossUnPnl),
          availableBalance: parseFloat(asset.availableBalance),
          maxWithdrawAmount: parseFloat(asset.maxWithdrawAmount)
        })),
        canTrade: account.canTrade,
        canDeposit: account.canDeposit,
        canWithdraw: account.canWithdraw,
        feeTier: account.feeTier,
        updateTime: account.updateTime
      };
    } catch (error) {
      console.error('获取账户信息失败:', error);
      throw error;
    }
  }

  /**
   * 获取持仓信息
   */
  public async getPositions(symbol?: string): Promise<Position[]> {
    try {
      const positions = await this.exchange.fetchPositions(symbol ? [symbol] : undefined);
      
      return positions
        .filter(pos => parseFloat(pos.contracts || '0') !== 0)
        .map(pos => ({
          symbol: pos.symbol || '',
          positionAmt: parseFloat(pos.contracts || '0'),
          entryPrice: parseFloat(pos.entryPrice || '0'),
          markPrice: parseFloat(pos.markPrice || '0'),
          unRealizedProfit: parseFloat(pos.unrealizedPnl || '0'),
          liquidationPrice: parseFloat(pos.liquidationPrice || '0'),
          leverage: parseFloat(pos.leverage || '1'),
          maxNotionalValue: parseFloat(pos.notional || '0'),
          marginType: pos.marginMode === 'isolated' ? 'ISOLATED' : 'CROSSED',
          isolatedMargin: parseFloat(pos.initialMargin || '0'),
          isAutoAddMargin: false,
          positionSide: pos.side === 'long' ? 'LONG' : pos.side === 'short' ? 'SHORT' : 'BOTH',
          notional: parseFloat(pos.notional || '0'),
          isolatedWallet: parseFloat(pos.initialMargin || '0'),
          updateTime: Date.now()
        }));
    } catch (error) {
      console.error('获取持仓信息失败:', error);
      throw error;
    }
  }

  /**
   * 创建订单
   */
  public async createOrder(params: OrderParams): Promise<Order> {
    try {
      const orderParams: any = {
        symbol: params.symbol,
        type: params.type.toLowerCase(),
        side: params.side.toLowerCase(),
        amount: params.amount
      };

      // 添加价格（限价单需要）
      if (params.price && (params.type === 'LIMIT' || params.type.includes('STOP'))) {
        orderParams.price = params.price;
      }

      // 添加止损价格
      if (params.stopPrice) {
        orderParams.stopPrice = params.stopPrice;
      }

      // 添加时间有效性
      if (params.timeInForce) {
        orderParams.timeInForce = params.timeInForce;
      }

      // 添加仓位方向
      if (params.positionSide) {
        orderParams.positionSide = params.positionSide;
      }

      // 添加减仓标志
      if (params.reduceOnly) {
        orderParams.reduceOnly = params.reduceOnly;
      }

      // 添加平仓标志
      if (params.closePosition) {
        orderParams.closePosition = params.closePosition;
      }

      const order = await this.exchange.createOrder(
        params.symbol,
        orderParams.type,
        orderParams.side,
        orderParams.amount,
        orderParams.price,
        undefined,
        undefined,
        orderParams
      );

      // 转换为标准格式
      const standardOrder: Order = {
        orderId: order.id || '',
        symbol: order.symbol || '',
        status: this.mapOrderStatus(order.status || ''),
        clientOrderId: order.clientOrderId || '',
        price: parseFloat(order.price || '0'),
        avgPrice: parseFloat(order.average || '0'),
        origQty: parseFloat(order.amount || '0'),
        executedQty: parseFloat(order.filled || '0'),
        cumQuote: parseFloat(order.cost || '0'),
        timeInForce: (params.timeInForce || 'GTC') as TimeInForce,
        type: params.type,
        reduceOnly: params.reduceOnly || false,
        closePosition: params.closePosition || false,
        side: params.side,
        positionSide: params.positionSide || 'BOTH',
        stopPrice: parseFloat(params.stopPrice?.toString() || '0'),
        workingType: params.workingType || 'CONTRACT_PRICE',
        priceProtect: false,
        origType: params.type,
        time: order.timestamp || Date.now(),
        updateTime: order.lastTradeTimestamp || Date.now()
      };

      // 缓存订单信息
      await this.cacheOrder(standardOrder);

      return standardOrder;
    } catch (error) {
      console.error('创建订单失败:', error);
      throw error;
    }
  }

  /**
   * 取消订单
   */
  public async cancelOrder(symbol: string, orderId?: string, clientOrderId?: string): Promise<Order> {
    try {
      const order = await this.exchange.cancelOrder(orderId || clientOrderId || '', symbol);
      
      const standardOrder: Order = {
        orderId: order.id || '',
        symbol: order.symbol || '',
        status: 'CANCELED',
        clientOrderId: order.clientOrderId || '',
        price: parseFloat(order.price || '0'),
        avgPrice: parseFloat(order.average || '0'),
        origQty: parseFloat(order.amount || '0'),
        executedQty: parseFloat(order.filled || '0'),
        cumQuote: parseFloat(order.cost || '0'),
        timeInForce: 'GTC',
        type: 'LIMIT',
        reduceOnly: false,
        closePosition: false,
        side: order.side === 'buy' ? 'BUY' : 'SELL',
        positionSide: 'BOTH',
        stopPrice: 0,
        workingType: 'CONTRACT_PRICE',
        priceProtect: false,
        origType: 'LIMIT',
        time: order.timestamp || Date.now(),
        updateTime: Date.now()
      };

      // 更新缓存
      await this.cacheOrder(standardOrder);

      return standardOrder;
    } catch (error) {
      console.error('取消订单失败:', error);
      throw error;
    }
  }

  /**
   * 获取订单列表
   */
  public async getOrders(symbol?: string, limit: number = 500): Promise<Order[]> {
    try {
      const orders = await this.exchange.fetchOrders(symbol, undefined, limit);
      
      return orders.map(order => ({
        orderId: order.id || '',
        symbol: order.symbol || '',
        status: this.mapOrderStatus(order.status || ''),
        clientOrderId: order.clientOrderId || '',
        price: parseFloat(order.price || '0'),
        avgPrice: parseFloat(order.average || '0'),
        origQty: parseFloat(order.amount || '0'),
        executedQty: parseFloat(order.filled || '0'),
        cumQuote: parseFloat(order.cost || '0'),
        timeInForce: 'GTC',
        type: this.mapOrderType(order.type || ''),
        reduceOnly: false,
        closePosition: false,
        side: order.side === 'buy' ? 'BUY' : 'SELL',
        positionSide: 'BOTH',
        stopPrice: parseFloat(order.stopPrice || '0'),
        workingType: 'CONTRACT_PRICE',
        priceProtect: false,
        origType: this.mapOrderType(order.type || ''),
        time: order.timestamp || Date.now(),
        updateTime: order.lastTradeTimestamp || Date.now()
      }));
    } catch (error) {
      console.error('获取订单列表失败:', error);
      throw error;
    }
  }

  /**
   * 获取活跃订单
   */
  public async getActiveOrders(symbol?: string): Promise<Order[]> {
    try {
      const orders = await this.exchange.fetchOpenOrders(symbol);
      
      return orders.map(order => ({
        orderId: order.id || '',
        symbol: order.symbol || '',
        status: this.mapOrderStatus(order.status || ''),
        clientOrderId: order.clientOrderId || '',
        price: parseFloat(order.price || '0'),
        avgPrice: parseFloat(order.average || '0'),
        origQty: parseFloat(order.amount || '0'),
        executedQty: parseFloat(order.filled || '0'),
        cumQuote: parseFloat(order.cost || '0'),
        timeInForce: 'GTC',
        type: this.mapOrderType(order.type || ''),
        reduceOnly: false,
        closePosition: false,
        side: order.side === 'buy' ? 'BUY' : 'SELL',
        positionSide: 'BOTH',
        stopPrice: parseFloat(order.stopPrice || '0'),
        workingType: 'CONTRACT_PRICE',
        priceProtect: false,
        origType: this.mapOrderType(order.type || ''),
        time: order.timestamp || Date.now(),
        updateTime: order.lastTradeTimestamp || Date.now()
      }));
    } catch (error) {
      console.error('获取活跃订单失败:', error);
      throw error;
    }
  }

  /**
   * 修改杠杆
   */
  public async changeLeverage(symbol: string, leverage: number): Promise<void> {
    try {
      await this.exchange.setLeverage(leverage, symbol);
      
      // 缓存杠杆设置
      await this.redisService.set(`leverage:${symbol}`, leverage.toString(), 3600);
    } catch (error) {
      console.error('修改杠杆失败:', error);
      throw error;
    }
  }

  /**
   * 获取市场数据
   */
  public async getMarketData(symbol: string): Promise<MarketData> {
    try {
      const ticker = await this.exchange.fetchTicker(symbol);
      
      return {
        symbol,
        priceChange: parseFloat(ticker.change || '0'),
        priceChangePercent: parseFloat(ticker.percentage || '0'),
        weightedAvgPrice: parseFloat(ticker.vwap || '0'),
        lastPrice: parseFloat(ticker.last || '0'),
        lastQty: 0,
        openPrice: parseFloat(ticker.open || '0'),
        highPrice: parseFloat(ticker.high || '0'),
        lowPrice: parseFloat(ticker.low || '0'),
        volume: parseFloat(ticker.baseVolume || '0'),
        quoteVolume: parseFloat(ticker.quoteVolume || '0'),
        openTime: ticker.timestamp || Date.now(),
        closeTime: Date.now(),
        firstId: 0,
        lastId: 0,
        count: 0
      };
    } catch (error) {
      console.error('获取市场数据失败:', error);
      throw error;
    }
  }

  /**
   * 获取订单簿
   */
  public async getOrderBook(symbol: string, limit: number = 100): Promise<OrderBook> {
    try {
      const orderbook = await this.exchange.fetchOrderBook(symbol, limit);
      
      return {
        lastUpdateId: Date.now(),
        bids: orderbook.bids.map(([price, amount]) => [parseFloat(price.toString()), parseFloat(amount.toString())]),
        asks: orderbook.asks.map(([price, amount]) => [parseFloat(price.toString()), parseFloat(amount.toString())])
      };
    } catch (error) {
      console.error('获取订单簿失败:', error);
      throw error;
    }
  }

  /**
   * 获取K线数据
   */
  public async getKlines(symbol: string, interval: string, limit: number = 500): Promise<KlineData[]> {
    try {
      const ohlcv = await this.exchange.fetchOHLCV(symbol, interval, undefined, limit);
      
      return ohlcv.map(([timestamp, open, high, low, close, volume]) => ({
        openTime: timestamp,
        open: parseFloat(open.toString()),
        high: parseFloat(high.toString()),
        low: parseFloat(low.toString()),
        close: parseFloat(close.toString()),
        volume: parseFloat(volume.toString()),
        closeTime: timestamp + this.getIntervalMs(interval) - 1,
        quoteAssetVolume: 0,
        numberOfTrades: 0,
        takerBuyBaseAssetVolume: 0,
        takerBuyQuoteAssetVolume: 0
      }));
    } catch (error) {
      console.error('获取K线数据失败:', error);
      throw error;
    }
  }

  /**
   * 缓存交易对信息
   */
  private async cacheExchangeInfo(): Promise<void> {
    try {
      const markets = this.exchange.markets;
      await this.redisService.set('exchange:markets', JSON.stringify(markets), 3600);
    } catch (error) {
      console.error('缓存交易对信息失败:', error);
    }
  }

  /**
   * 缓存订单信息
   */
  private async cacheOrder(order: Order): Promise<void> {
    try {
      await this.redisService.set(`order:${order.orderId}`, JSON.stringify(order), 3600);
    } catch (error) {
      console.error('缓存订单信息失败:', error);
    }
  }

  /**
   * 映射订单状态
   */
  private mapOrderStatus(status: string): string {
    const statusMap: { [key: string]: string } = {
      'open': 'NEW',
      'closed': 'FILLED',
      'canceled': 'CANCELED',
      'cancelled': 'CANCELED',
      'expired': 'EXPIRED',
      'rejected': 'REJECTED'
    };
    
    return statusMap[status.toLowerCase()] || status.toUpperCase();
  }

  /**
   * 映射订单类型
   */
  private mapOrderType(type: string): OrderType {
    const typeMap: { [key: string]: OrderType } = {
      'market': 'MARKET',
      'limit': 'LIMIT',
      'stop': 'STOP',
      'stop_market': 'STOP_MARKET',
      'take_profit': 'TAKE_PROFIT',
      'take_profit_market': 'TAKE_PROFIT_MARKET'
    };
    
    return typeMap[type.toLowerCase()] || 'LIMIT';
  }

  /**
   * 获取时间间隔的毫秒数
   */
  private getIntervalMs(interval: string): number {
    const intervalMap: { [key: string]: number } = {
      '1m': 60 * 1000,
      '3m': 3 * 60 * 1000,
      '5m': 5 * 60 * 1000,
      '15m': 15 * 60 * 1000,
      '30m': 30 * 60 * 1000,
      '1h': 60 * 60 * 1000,
      '2h': 2 * 60 * 60 * 1000,
      '4h': 4 * 60 * 60 * 1000,
      '6h': 6 * 60 * 60 * 1000,
      '8h': 8 * 60 * 60 * 1000,
      '12h': 12 * 60 * 60 * 1000,
      '1d': 24 * 60 * 60 * 1000,
      '3d': 3 * 24 * 60 * 60 * 1000,
      '1w': 7 * 24 * 60 * 60 * 1000,
      '1M': 30 * 24 * 60 * 60 * 1000
    };
    
    return intervalMap[interval] || 60 * 1000;
  }

  /**
   * 获取服务器时间
   */
  public async getServerTime(): Promise<number> {
    try {
      return await this.exchange.fetchTime();
    } catch (error) {
      console.error('获取服务器时间失败:', error);
      return Date.now();
    }
  }

  /**
   * 测试连接
   */
  public async testConnectivity(): Promise<boolean> {
    try {
      await this.exchange.fetchTime();
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * 获取交易规则
   */
  public async getTradingRules(symbol?: string): Promise<any> {
    try {
      const markets = this.exchange.markets;
      
      if (symbol) {
        return markets[symbol];
      }
      
      return markets;
    } catch (error) {
      console.error('获取交易规则失败:', error);
      throw error;
    }
  }
}