import WebSocket from 'ws';
import { EventEmitter } from 'events';
import { RedisService } from './RedisService';
import { DatabaseService } from './DatabaseService';
import {
  OrderBook,
  MarketData,
  Ticker,
  WSMessage,
  Config,
  KlineData
} from '../types';

// WebSocket消息类型定义
interface WebSocketMessage {
  stream: string;
  data: any;
}

type WebSocketMessageType = 'ticker' | 'depth' | 'kline' | 'trade' | 'aggTrade' | 'markPrice';

interface SubscriptionConfig {
  symbol: string;
  streams: string[];
  callback?: (data: any) => void;
}

interface WebSocketConfig {
  baseUrl: string;
  reconnectInterval: number;
  maxReconnectAttempts: number;
  pingInterval: number;
  pongTimeout: number;
}

interface StreamData {
  stream: string;
  data: any;
}

export class WebSocketService extends EventEmitter {
  private ws: WebSocket | null = null;
  private redisService: RedisService;
  private databaseService: DatabaseService;
  private config: WebSocketConfig;
  private subscriptions: Map<string, SubscriptionConfig> = new Map();
  private reconnectAttempts: number = 0;
  private isConnecting: boolean = false;
  private isConnected: boolean = false;
  private pingTimer: NodeJS.Timeout | null = null;
  private pongTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private lastPingTime: number = 0;
  private latency: number = 0;

  constructor(config?: Partial<WebSocketConfig>) {
    super();
    this.redisService = new RedisService();
    this.databaseService = new DatabaseService();
    
    this.config = {
      baseUrl: 'wss://fstream.binance.com/ws',
      reconnectInterval: 5000,
      maxReconnectAttempts: 10,
      pingInterval: 30000, // 30秒
      pongTimeout: 10000,  // 10秒
      ...config
    };
  }

  /**
   * 初始化WebSocket服务
   */
  public async initialize(): Promise<void> {
    try {
      await this.connect();
      console.log('WebSocket服务初始化完成');
    } catch (error) {
      console.error('WebSocket服务初始化失败:', error);
      
      // 在开发模式下，允许WebSocket连接失败
      if (process.env.NODE_ENV === 'development') {
        console.warn('⚠️ 开发模式：WebSocket不可用，跳过实时数据推送');
        return;
      }
      
      throw error;
    }
  }

  /**
   * 连接WebSocket
   */
  public async connect(): Promise<void> {
    if (this.isConnecting || this.isConnected) {
      return;
    }

    this.isConnecting = true;
    
    try {
      this.ws = new WebSocket(this.config.baseUrl);
      
      this.ws.on('open', this.onOpen.bind(this));
      this.ws.on('message', this.onMessage.bind(this));
      this.ws.on('close', this.onClose.bind(this));
      this.ws.on('error', this.onError.bind(this));
      this.ws.on('pong', this.onPong.bind(this));
      
      // 等待连接建立
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('连接超时'));
        }, 10000);
        
        this.once('connected', () => {
          clearTimeout(timeout);
          resolve(void 0);
        });
        
        this.once('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
      });
      
    } catch (error) {
      this.isConnecting = false;
      throw error;
    }
  }

  /**
   * 断开连接
   */
  public disconnect(): void {
    this.isConnected = false;
    this.isConnecting = false;
    
    // 清理定时器
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
    
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    
    // 关闭WebSocket连接
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
    
    this.emit('disconnected');
  }

  /**
   * 订阅市场数据流
   */
  public async subscribe(symbol: string, streams: string[]): Promise<void> {
    const subscriptionId = `${symbol}_${streams.join('_')}`;
    
    const subscription: SubscriptionConfig = {
      symbol: symbol.toLowerCase(),
      streams: streams.map(s => `${symbol.toLowerCase()}@${s}`)
    };
    
    this.subscriptions.set(subscriptionId, subscription);
    
    // 如果已连接，立即发送订阅消息
    if (this.isConnected) {
      await this.sendSubscribeMessage(subscription.streams);
    }
    
    console.log(`订阅成功: ${subscriptionId}`);
  }

  /**
   * 取消订阅
   */
  public async unsubscribe(symbol: string, streams: string[]): Promise<void> {
    const subscriptionId = `${symbol}_${streams.join('_')}`;
    const subscription = this.subscriptions.get(subscriptionId);
    
    if (subscription && this.isConnected) {
      await this.sendUnsubscribeMessage(subscription.streams);
    }
    
    this.subscriptions.delete(subscriptionId);
    console.log(`取消订阅成功: ${subscriptionId}`);
  }

  /**
   * 订阅Ticker数据
   */
  public async subscribeTicker(symbol: string): Promise<void> {
    await this.subscribe(symbol, ['ticker']);
  }

  /**
   * 订阅深度数据
   */
  public async subscribeDepth(symbol: string, levels: number = 20): Promise<void> {
    await this.subscribe(symbol, [`depth${levels}@100ms`]);
  }

  /**
   * 订阅K线数据
   */
  public async subscribeKline(symbol: string, interval: string): Promise<void> {
    await this.subscribe(symbol, [`kline_${interval}`]);
  }

  /**
   * 订阅成交数据
   */
  public async subscribeTrade(symbol: string): Promise<void> {
    await this.subscribe(symbol, ['trade']);
  }

  /**
   * 订阅聚合成交数据
   */
  public async subscribeAggTrade(symbol: string): Promise<void> {
    await this.subscribe(symbol, ['aggTrade']);
  }

  /**
   * 订阅标记价格数据
   */
  public async subscribeMarkPrice(symbol: string): Promise<void> {
    await this.subscribe(symbol, ['markPrice@1s']);
  }

  /**
   * 批量订阅多个交易对
   */
  public async subscribeMultiple(subscriptions: { symbol: string; streams: string[] }[]): Promise<void> {
    for (const sub of subscriptions) {
      await this.subscribe(sub.symbol, sub.streams);
    }
  }

  /**
   * 获取连接状态
   */
  public getConnectionStatus(): {
    connected: boolean;
    connecting: boolean;
    reconnectAttempts: number;
    latency: number;
    subscriptions: number;
  } {
    return {
      connected: this.isConnected,
      connecting: this.isConnecting,
      reconnectAttempts: this.reconnectAttempts,
      latency: this.latency,
      subscriptions: this.subscriptions.size
    };
  }

  /**
   * 获取所有订阅
   */
  public getSubscriptions(): string[] {
    return Array.from(this.subscriptions.keys());
  }

  /**
   * WebSocket连接打开事件
   */
  private onOpen(): void {
    console.log('WebSocket连接已建立');
    this.isConnected = true;
    this.isConnecting = false;
    this.reconnectAttempts = 0;
    
    // 启动心跳
    this.startHeartbeat();
    
    // 重新订阅所有流
    this.resubscribeAll();
    
    this.emit('connected');
  }

  /**
   * WebSocket消息事件
   */
  private onMessage(data: WebSocket.Data): void {
    try {
      const message = JSON.parse(data.toString());
      
      // 处理不同类型的消息
      if (message.stream && message.data) {
        this.handleStreamData(message as StreamData);
      } else if (message.result === null && message.id) {
        // 订阅确认消息
        console.log(`订阅确认: ${message.id}`);
      } else if (message.error) {
        console.error('WebSocket错误:', message.error);
        this.emit('error', new Error(message.error.msg));
      }
    } catch (error) {
      console.error('解析WebSocket消息失败:', error);
    }
  }

  /**
   * WebSocket关闭事件
   */
  private onClose(code: number, reason: string): void {
    console.log(`WebSocket连接关闭: ${code} - ${reason}`);
    this.isConnected = false;
    this.isConnecting = false;
    
    // 清理心跳定时器
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
    
    this.emit('disconnected', { code, reason });
    
    // 自动重连
    if (this.reconnectAttempts < this.config.maxReconnectAttempts) {
      this.scheduleReconnect();
    } else {
      console.error('达到最大重连次数，停止重连');
      this.emit('maxReconnectAttemptsReached');
    }
  }

  /**
   * WebSocket错误事件
   */
  private onError(error: Error): void {
    console.error('WebSocket错误:', error);
    this.emit('error', error);
  }

  /**
   * Pong响应事件
   */
  private onPong(): void {
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
    
    // 计算延迟
    this.latency = Date.now() - this.lastPingTime;
    this.emit('pong', this.latency);
  }

  /**
   * 处理流数据
   */
  private async handleStreamData(streamData: StreamData): Promise<void> {
    const { stream, data } = streamData;
    const [symbol, streamType] = stream.split('@');
    
    try {
      switch (true) {
        case streamType === 'ticker':
          await this.handleTickerData(symbol, data);
          break;
          
        case streamType.startsWith('depth'):
          await this.handleDepthData(symbol, data);
          break;
          
        case streamType.startsWith('kline'):
          await this.handleKlineData(symbol, data);
          break;
          
        case streamType === 'trade':
          await this.handleTradeData(symbol, data);
          break;
          
        case streamType === 'aggTrade':
          await this.handleAggTradeData(symbol, data);
          break;
          
        case streamType.startsWith('markPrice'):
          await this.handleMarkPriceData(symbol, data);
          break;
          
        default:
          console.log(`未处理的流类型: ${streamType}`);
      }
    } catch (error) {
      console.error(`处理流数据失败 (${stream}):`, error);
    }
  }

  /**
   * 处理Ticker数据
   */
  private async handleTickerData(symbol: string, data: any): Promise<void> {
    const marketData: MarketData = {
      symbol: data.s,
      price: parseFloat(data.c),
      prevClosePrice: parseFloat(data.x || data.c),
      priceChange: parseFloat(data.P),
      priceChangePercent: parseFloat(data.p),
      weightedAvgPrice: parseFloat(data.w),
      lastPrice: parseFloat(data.c),
      lastQty: parseFloat(data.Q),
      bidPrice: parseFloat(data.b || '0'),
      bidQty: parseFloat(data.B || '0'),
      askPrice: parseFloat(data.a || '0'),
      askQty: parseFloat(data.A || '0'),
      openPrice: parseFloat(data.o),
      highPrice: parseFloat(data.h),
      lowPrice: parseFloat(data.l),
      volume: parseFloat(data.v),
      quoteVolume: parseFloat(data.q),
      openTime: data.O,
      closeTime: data.C,
      firstId: data.F,
      lastId: data.L,
      count: data.n
    };
    
    // 缓存到Redis
    await this.redisService.set(
      `market_data:${symbol}`,
      JSON.stringify(marketData),
      60
    );
    
    this.emit('ticker', { symbol, data: marketData });
  }

  /**
   * 处理深度数据
   */
  private async handleDepthData(symbol: string, data: any): Promise<void> {
    const orderBook: OrderBook = {
      symbol: symbol,
      lastUpdateId: data.u,
      bids: data.b.map(([price, qty]: [string, string]) => [parseFloat(price), parseFloat(qty)]),
      asks: data.a.map(([price, qty]: [string, string]) => [parseFloat(price), parseFloat(qty)]),
      timestamp: Date.now()
    };
    
    // 缓存到Redis
    await this.redisService.set(
      `order_book:${symbol}`,
      JSON.stringify(orderBook),
      10
    );
    
    this.emit('depth', { symbol, data: orderBook });
  }

  /**
   * 处理K线数据
   */
  private async handleKlineData(symbol: string, data: any): Promise<void> {
    const kline = data.k;
    const klineData: KlineData = {
      openTime: kline.t,
      open: parseFloat(kline.o),
      high: parseFloat(kline.h),
      low: parseFloat(kline.l),
      close: parseFloat(kline.c),
      volume: parseFloat(kline.v),
      closeTime: kline.T,
      quoteAssetVolume: parseFloat(kline.q),
      numberOfTrades: kline.n,
      takerBuyBaseAssetVolume: parseFloat(kline.V),
      takerBuyQuoteAssetVolume: parseFloat(kline.Q)
    };
    
    // 如果K线已完成，缓存到Redis
    if (kline.x) {
      await this.redisService.set(
        `kline:${symbol}:${kline.i}:${kline.t}`,
        JSON.stringify(klineData),
        3600
      );
    }
    
    this.emit('kline', { symbol, interval: kline.i, data: klineData, isFinal: kline.x });
  }

  /**
   * 处理成交数据
   */
  private async handleTradeData(symbol: string, data: any): Promise<void> {
    const tradeData = {
      eventType: data.e,
      eventTime: data.E,
      symbol: data.s,
      tradeId: data.t,
      price: parseFloat(data.p),
      quantity: parseFloat(data.q),
      buyerOrderId: data.b,
      sellerOrderId: data.a,
      tradeTime: data.T,
      isBuyerMaker: data.m
    };
    
    this.emit('trade', { symbol, data: tradeData });
  }

  /**
   * 处理聚合成交数据
   */
  private async handleAggTradeData(symbol: string, data: any): Promise<void> {
    const aggTradeData = {
      eventType: data.e,
      eventTime: data.E,
      symbol: data.s,
      aggTradeId: data.a,
      price: parseFloat(data.p),
      quantity: parseFloat(data.q),
      firstTradeId: data.f,
      lastTradeId: data.l,
      tradeTime: data.T,
      isBuyerMaker: data.m
    };
    
    this.emit('aggTrade', { symbol, data: aggTradeData });
  }

  /**
   * 处理标记价格数据
   */
  private async handleMarkPriceData(symbol: string, data: any): Promise<void> {
    const markPriceData = {
      eventType: data.e,
      eventTime: data.E,
      symbol: data.s,
      markPrice: parseFloat(data.p),
      indexPrice: parseFloat(data.i),
      estimatedSettlePrice: parseFloat(data.P),
      fundingRate: parseFloat(data.r),
      nextFundingTime: data.T
    };
    
    // 缓存标记价格
    await this.redisService.set(
      `mark_price:${symbol}`,
      JSON.stringify(markPriceData),
      60
    );
    
    this.emit('markPrice', { symbol, data: markPriceData });
  }

  /**
   * 发送订阅消息
   */
  private async sendSubscribeMessage(streams: string[]): Promise<void> {
    if (!this.ws || !this.isConnected) {
      throw new Error('WebSocket未连接');
    }
    
    const message = {
      method: 'SUBSCRIBE',
      params: streams,
      id: Date.now()
    };
    
    this.ws.send(JSON.stringify(message));
  }

  /**
   * 发送取消订阅消息
   */
  private async sendUnsubscribeMessage(streams: string[]): Promise<void> {
    if (!this.ws || !this.isConnected) {
      throw new Error('WebSocket未连接');
    }
    
    const message = {
      method: 'UNSUBSCRIBE',
      params: streams,
      id: Date.now()
    };
    
    this.ws.send(JSON.stringify(message));
  }

  /**
   * 重新订阅所有流
   */
  private async resubscribeAll(): Promise<void> {
    for (const subscription of this.subscriptions.values()) {
      try {
        await this.sendSubscribeMessage(subscription.streams);
      } catch (error) {
        console.error('重新订阅失败:', error);
      }
    }
  }

  /**
   * 启动心跳
   */
  private startHeartbeat(): void {
    this.pingTimer = setInterval(() => {
      if (this.ws && this.isConnected) {
        this.lastPingTime = Date.now();
        this.ws.ping();
        
        // 设置pong超时
        this.pongTimer = setTimeout(() => {
          console.error('Pong超时，关闭连接');
          this.ws?.close();
        }, this.config.pongTimeout);
      }
    }, this.config.pingInterval);
  }

  /**
   * 安排重连
   */
  private scheduleReconnect(): void {
    this.reconnectAttempts++;
    const delay = Math.min(this.config.reconnectInterval * this.reconnectAttempts, 30000);
    
    console.log(`${delay}ms后尝试重连 (${this.reconnectAttempts}/${this.config.maxReconnectAttempts})`);
    
    this.reconnectTimer = setTimeout(async () => {
      try {
        await this.connect();
      } catch (error) {
        console.error('重连失败:', error);
      }
    }, delay);
  }

  /**
   * 获取延迟
   */
  public getLatency(): number {
    return this.latency;
  }

  /**
   * 手动重连
   */
  public async reconnect(): Promise<void> {
    this.disconnect();
    await new Promise(resolve => setTimeout(resolve, 1000));
    await this.connect();
  }
}