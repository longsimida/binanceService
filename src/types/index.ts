// 基础类型定义
export interface User {
  id: string;
  username: string;
  apiKey: string;
  apiSecret: string;
  createdAt: Date;
  updatedAt: Date;
}

// 交易配置类型
export interface TradingConfig {
  id: string;
  userId: string;
  symbol: string;
  maxPositionValue: number;
  leverage: number;
  orderIntervalSeconds: number;
  autoTradingEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// 订单相关类型
export type OrderSide = 'buy' | 'sell';
export type OrderType = 'limit' | 'market';
export type OrderStatus = 'pending' | 'partial' | 'filled' | 'cancelled' | 'failed' | 'processing';

// 订单类型
export interface Order {
  id: string;
  userId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  totalValue: number;
  filledValue?: number;
  status: OrderStatus;
  splitCount: number;
  createdAt: Date;
  updatedAt: Date;
  subOrders?: SubOrder[];
}

// 子订单类型
export interface SubOrder {
  id: string;
  parentOrderId: string;
  exchangeOrderId?: string;
  quantity: number;
  price?: number;
  status: 'pending' | 'submitted' | 'filled' | 'cancelled' | 'failed';
  submittedAt?: Date;
  filledAt?: Date;
  cancelledAt?: Date;
}

// 风险规则类型
export interface RiskRule {
  id: string;
  configId: string;
  ruleType: string;
  thresholdValue: number;
  action: string;
  enabled: boolean;
}

// 市场数据类型
export interface OrderBook {
  symbol: string;
  lastUpdateId: number;
  bids: [number, number][];
  asks: [number, number][];
  timestamp: number;
}

export interface MarketData {
  symbol: string;
  price: number;
  prevClosePrice: number;
  priceChange: number;
  priceChangePercent: number;
  weightedAvgPrice: number;
  lastPrice: number;
  lastQty: number;
  bidPrice: number;
  bidQty: number;
  askPrice: number;
  askQty: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
  openTime: number;
  closeTime: number;
  firstId: number;
  lastId: number;
  count: number;
}

export interface KlineData {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
  quoteAssetVolume: number;
  numberOfTrades: number;
  takerBuyBaseAssetVolume: number;
  takerBuyQuoteAssetVolume: number;
}

export interface Ticker {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  timestamp: number;
}

// 交易请求类型
export interface OpenLongRequest {
  symbol: string;
  totalValue: number;
  orderType: 'limit' | 'market';
  splitCount?: number;
}

export interface CloseLongRequest {
  symbol: string;
  quantity?: number; // 如果不提供，则全部平仓
  orderType: 'limit' | 'market';
}

// API响应类型
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

// WebSocket消息类型
export interface WSMessage {
  type: 'orderbook' | 'ticker' | 'order_update' | 'error';
  data: any;
  timestamp: number;
}

// 交易统计类型
export interface TradingStats {
  totalTrades: number;
  successfulTrades: number;
  failedTrades: number;
  totalVolume: number;
  totalPnl: number;
  winRate: number;
}

// 持仓信息类型
export interface Position {
  symbol: string;
  side: 'long' | 'short';
  size: number;
  entryPrice: number;
  markPrice: number;
  unrealizedPnl: number;
  percentage: number;
  leverage: number;
}

// 账户余额类型
export interface Balance {
  asset: string;
  free: number;
  locked: number;
  total: number;
}

// 交易对信息类型
export interface Symbol {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  status: string;
  minQty: number;
  maxQty: number;
  stepSize: number;
  tickSize: number;
}

// 配置类型
export interface Config {
  port: number;
  nodeEnv: string;
  binance: {
    apiKey: string;
    apiSecret: string;
    testnet: boolean;
  };
  database: {
    url: string;
    host: string;
    port: number;
    name: string;
    user: string;
    password: string;
  };
  redis: {
    url: string;
    host: string;
    port: number;
    password?: string;
  };
  jwt: {
    secret: string;
    expiresIn: string;
  };
  trading: {
    defaultOrderInterval: number;
    defaultSplitCount: number;
    maxPositionValue: number;
    defaultLeverage: number;
  };
  risk: {
    maxLossPercentage: number;
    maxDailyTrades: number;
    riskCheckInterval: number;
  };
  websocket: {
    reconnectInterval: number;
    pingInterval: number;
  };
  logging: {
    level: string;
    file: string;
  };
}