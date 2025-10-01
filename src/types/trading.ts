// 基础交易类型定义

// 订单状态
export type OrderStatus = 'NEW' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'REJECTED' | 'EXPIRED';

// 订单类型
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP' | 'STOP_MARKET' | 'TAKE_PROFIT' | 'TAKE_PROFIT_MARKET';

// 订单方向
export type OrderSide = 'BUY' | 'SELL';

// 仓位方向
export type PositionSide = 'BOTH' | 'LONG' | 'SHORT';

// 时间有效性
export type TimeInForce = 'GTC' | 'IOC' | 'FOK' | 'GTX';

// 工作类型
export type WorkingType = 'MARK_PRICE' | 'CONTRACT_PRICE';

// 订单接口
export interface Order {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  price?: number;
  stopPrice?: number;
  timeInForce: TimeInForce;
  status: OrderStatus;
  leverage?: number;
  positionSide?: PositionSide;
  reduceOnly?: boolean;
  closePosition?: boolean;
  activationPrice?: number;
  callbackRate?: number;
  workingType?: WorkingType;
  priceProtect?: boolean;
  origQty: number;
  executedQty: number;
  cumQuote: number;
  avgPrice?: number;
  origType: OrderType;
  updateTime: number;
  time: number;
  commission?: number;
  commissionAsset?: string;
  realizedPnl?: number;
  // 自定义字段
  parentOrderId?: string; // 父订单ID（用于订单拆分）
  isSubOrder?: boolean; // 是否为子订单
  splitIndex?: number; // 拆分索引
  totalSplits?: number; // 总拆分数
  autoResubmit?: boolean; // 是否自动重新提交
  resubmitCount?: number; // 重新提交次数
  maxResubmits?: number; // 最大重新提交次数
  createdAt: number;
  updatedAt: number;
}

// 仓位接口
export interface Position {
  symbol: string;
  positionAmt: number;
  entryPrice: number;
  markPrice: number;
  unRealizedProfit: number;
  liquidationPrice: number;
  leverage: number;
  maxNotionalValue: number;
  marginType: 'isolated' | 'cross';
  isolatedMargin: number;
  isAutoAddMargin: boolean;
  positionSide: PositionSide;
  notional: number;
  isolatedWallet: number;
  updateTime: number;
  // 计算字段
  unrealizedPnl: number;
  realizedPnl?: number;
  pnlPercentage: number;
  marginRatio: number;
}

// 账户信息接口
export interface AccountInfo {
  feeTier: number;
  canTrade: boolean;
  canDeposit: boolean;
  canWithdraw: boolean;
  updateTime: number;
  totalWalletBalance: number;
  totalUnrealizedProfit: number;
  totalMarginBalance: number;
  totalPositionInitialMargin: number;
  totalOpenOrderInitialMargin: number;
  totalCrossWalletBalance: number;
  totalCrossUnPnl: number;
  availableBalance: number;
  maxWithdrawAmount: number;
  assets: AccountAsset[];
  positions: Position[];
}

// 账户资产接口
export interface AccountAsset {
  asset: string;
  walletBalance: number;
  unrealizedProfit: number;
  marginBalance: number;
  maintMargin: number;
  initialMargin: number;
  positionInitialMargin: number;
  openOrderInitialMargin: number;
  crossWalletBalance: number;
  crossUnPnl: number;
  availableBalance: number;
  maxWithdrawAmount: number;
  marginAvailable: boolean;
  updateTime: number;
}

// 市场数据接口
export interface MarketData {
  symbol: string;
  price: number;
  priceChange: number;
  priceChangePercent: number;
  weightedAvgPrice: number;
  prevClosePrice: number;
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

// 订单簿接口
export interface OrderBook {
  symbol: string;
  lastUpdateId: number;
  bids: [string, string][]; // [price, quantity]
  asks: [string, string][]; // [price, quantity]
  timestamp: number;
}

// K线数据接口
export interface Kline {
  symbol: string;
  interval: string;
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  trades: number;
  takerBuyBaseVolume: number;
  takerBuyQuoteVolume: number;
}

// 交易配置
export interface TradingConfig {
  symbol: string;
  leverage: number;
  orderType: 'MARKET' | 'LIMIT';
  timeInForce: 'GTC' | 'IOC' | 'FOK';
  quantity: number;
  price?: number;
  stopPrice?: number;
  reduceOnly?: boolean;
  closePosition?: boolean;
  activationPrice?: number;
  callbackRate?: number;
  workingType?: 'MARK_PRICE' | 'CONTRACT_PRICE';
}

// 风险配置
export interface RiskConfig {
  maxOrderSize: number; // 单笔订单最大金额
  maxPositionRatio: number; // 最大仓位比例
  maxDrawdownRatio: number; // 最大回撤比例
  warningDrawdownRatio: number; // 回撤警告比例
  minMarginRatio: number; // 最小保证金率
  warningMarginRatio: number; // 保证金警告比例
  maxDailyTradingAmount: number; // 日最大交易金额
  maxPositionsPerSymbol: number; // 每个交易对最大仓位数
  maxConcentrationRatio: number; // 最大集中度比例
}

// 资金配置
export interface FundConfig {
  maxUtilizationRatio: number; // 最大资金利用率
  warningUtilizationRatio: number; // 资金利用率警告线
  reserveRatio: number; // 资金储备比例
  feeRate: number; // 手续费率
  maxPositionRatio: number; // 单个仓位最大资金比例
  emergencyReserveRatio: number; // 紧急储备比例
  rebalanceThreshold: number; // 再平衡阈值
}

// 交易统计接口
export interface TradingStats {
  totalOrders: number;
  filledOrders: number;
  canceledOrders: number;
  totalVolume: number;
  totalPnL: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  sharpeRatio: number;
  totalFees: number;
  avgOrderSize: number;
  avgHoldingTime: number;
  lastUpdateTime: number;
}

// WebSocket 消息类型
export interface WSMessage {
  stream: string;
  data: any;
}

// 用户认证信息
export interface UserAuth {
  userId: string;
  username: string;
  apiKey: string;
  secretKey: string;
  isTestnet: boolean;
  permissions: string[];
  createdAt: number;
  lastLoginAt: number;
}

// API 响应基础接口
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  code?: number;
  message?: string;
  timestamp: number;
}

// 分页接口
export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// 分页响应接口
export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  pagination: Pagination;
}

// 订单创建请求
export interface CreateOrderRequest {
  symbol: string;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  price?: number;
  timeInForce?: TimeInForce;
  reduceOnly?: boolean;
  newClientOrderId?: string;
  stopPrice?: number;
  closePosition?: boolean;
  activationPrice?: number;
  callbackRate?: number;
  workingType?: WorkingType;
  priceProtect?: boolean;
  newOrderRespType?: 'ACK' | 'RESULT' | 'FULL';
  // 自定义字段
  splitCount?: number; // 拆分数量
  splitInterval?: number; // 拆分间隔（毫秒）
  autoResubmit?: boolean; // 自动重新提交
  maxResubmits?: number; // 最大重新提交次数
}

// 订单更新请求
export interface UpdateOrderRequest {
  orderId?: string;
  origClientOrderId?: string;
  symbol: string;
  side: OrderSide;
  quantity: number;
  price: number;
}

// 取消订单请求
export interface CancelOrderRequest {
  symbol: string;
  orderId?: string;
  origClientOrderId?: string;
}

// 批量取消订单请求
export interface CancelAllOrdersRequest {
  symbol: string;
}

// 修改杠杆请求
export interface ChangeLeverageRequest {
  symbol: string;
  leverage: number;
}

// 修改保证金模式请求
export interface ChangeMarginTypeRequest {
  symbol: string;
  marginType: 'ISOLATED' | 'CROSSED';
}

// 调整逐仓保证金请求
export interface PositionMarginRequest {
  symbol: string;
  positionSide?: PositionSide;
  amount: number;
  type: 1 | 2; // 1: 增加逐仓保证金，2: 减少逐仓保证金
}

// 系统状态
export interface SystemStatus {
  status: 'NORMAL' | 'SYSTEM_MAINTENANCE';
  msg: string;
}

// 交易规则
export interface ExchangeInfo {
  timezone: string;
  serverTime: number;
  futuresType: string;
  rateLimits: RateLimit[];
  exchangeFilters: any[];
  symbols: SymbolInfo[];
}

// 限流规则
export interface RateLimit {
  rateLimitType: string;
  interval: string;
  intervalNum: number;
  limit: number;
}

// 交易对信息
export interface SymbolInfo {
  symbol: string;
  pair: string;
  contractType: string;
  deliveryDate: number;
  onboardDate: number;
  status: string;
  maintMarginPercent: string;
  requiredMarginPercent: string;
  baseAsset: string;
  quoteAsset: string;
  marginAsset: string;
  pricePrecision: number;
  quantityPrecision: number;
  baseAssetPrecision: number;
  quotePrecision: number;
  underlyingType: string;
  underlyingSubType: string[];
  settlePlan: number;
  triggerProtect: string;
  filters: SymbolFilter[];
  orderTypes: OrderType[];
  timeInForce: TimeInForce[];
  liquidationFee: string;
  marketTakeBound: string;
}

// 交易对过滤器
export interface SymbolFilter {
  filterType: string;
  [key: string]: any;
}