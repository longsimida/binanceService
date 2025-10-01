import { Router } from 'express';
import { MarketDataController } from '../controllers/MarketDataController';
import { validateRequest } from '../middleware/validation';
import { query, body } from 'express-validator';

const router = Router();
const marketDataController = new MarketDataController();

// 查询参数验证规则
const symbolValidation = [
  query('symbol')
    .optional()
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾')
];

// 多个交易对验证规则
const symbolsValidation = [
  query('symbols')
    .optional()
    .isString()
    .custom((value) => {
      if (value) {
        const symbols = value.split(',');
        for (const symbol of symbols) {
          if (!/^[A-Z]+USDT$/.test(symbol.trim())) {
            throw new Error('交易对格式不正确，必须以USDT结尾');
          }
        }
      }
      return true;
    })
];

// K线数据验证规则
const klineValidation = [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('interval')
    .isIn(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M'])
    .withMessage('时间间隔不正确'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 1500 })
    .withMessage('限制数量必须在1-1500之间')
];

// 订单簿验证规则
const orderBookValidation = [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('limit')
    .optional()
    .isInt({ min: 5, max: 1000 })
    .withMessage('限制数量必须在5-1000之间')
];

// 最近成交验证规则
const recentTradesValidation = [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 1000 })
    .withMessage('限制数量必须在1-1000之间')
];

// WebSocket订阅验证规则
const subscribeValidation = [
  body('streams')
    .isArray({ min: 1 })
    .withMessage('订阅流不能为空')
    .custom((streams) => {
      for (const stream of streams) {
        if (typeof stream !== 'string' || stream.length === 0) {
          throw new Error('订阅流格式不正确');
        }
      }
      return true;
    })
];

/**
 * @route GET /api/market/exchange-info
 * @desc 获取交易对信息
 * @access Public
 */
router.get('/exchange-info', symbolValidation, validateRequest, marketDataController.getExchangeInfo);

/**
 * @route GET /api/market/ticker/24hr
 * @desc 获取24小时价格变动统计
 * @access Public
 */
router.get('/ticker/24hr', symbolsValidation, validateRequest, marketDataController.get24hrTicker);

/**
 * @route GET /api/market/ticker/price
 * @desc 获取最新价格
 * @access Public
 */
router.get('/ticker/price', symbolsValidation, validateRequest, marketDataController.getTickerPrice);

/**
 * @route GET /api/market/depth
 * @desc 获取订单簿
 * @access Public
 */
router.get('/depth', orderBookValidation, validateRequest, marketDataController.getOrderBook);

/**
 * @route GET /api/market/trades
 * @desc 获取最近成交记录
 * @access Public
 */
router.get('/trades', recentTradesValidation, validateRequest, marketDataController.getRecentTrades);

/**
 * @route GET /api/market/klines
 * @desc 获取K线数据
 * @access Public
 */
router.get('/klines', klineValidation, validateRequest, marketDataController.getKlines);

/**
 * @route GET /api/market/premium-index
 * @desc 获取标记价格和资金费率
 * @access Public
 */
router.get('/premium-index', symbolsValidation, validateRequest, marketDataController.getPremiumIndex);

/**
 * @route GET /api/market/funding-rate
 * @desc 获取资金费率历史
 * @access Public
 */
router.get('/funding-rate', [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 1000 })
    .withMessage('限制数量必须在1-1000之间')
], validateRequest, marketDataController.getFundingRate);

/**
 * @route GET /api/market/open-interest
 * @desc 获取合约持仓量
 * @access Public
 */
router.get('/open-interest', symbolsValidation, validateRequest, marketDataController.getOpenInterest);

/**
 * @route GET /api/market/open-interest/hist
 * @desc 获取合约持仓量历史
 * @access Public
 */
router.get('/open-interest/hist', [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('period')
    .isIn(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'])
    .withMessage('时间周期不正确'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 500 })
    .withMessage('限制数量必须在1-500之间')
], validateRequest, marketDataController.getOpenInterestHist);

/**
 * @route GET /api/market/top-long-short-account-ratio
 * @desc 获取大户账户数多空比
 * @access Public
 */
router.get('/top-long-short-account-ratio', [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('period')
    .isIn(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'])
    .withMessage('时间周期不正确'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 500 })
    .withMessage('限制数量必须在1-500之间')
], validateRequest, marketDataController.getTopLongShortAccountRatio);

/**
 * @route GET /api/market/top-long-short-position-ratio
 * @desc 获取大户持仓量多空比
 * @access Public
 */
router.get('/top-long-short-position-ratio', [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('period')
    .isIn(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'])
    .withMessage('时间周期不正确'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 500 })
    .withMessage('限制数量必须在1-500之间')
], validateRequest, marketDataController.getTopLongShortPositionRatio);

/**
 * @route GET /api/market/global-long-short-account-ratio
 * @desc 获取多空持仓人数比
 * @access Public
 */
router.get('/global-long-short-account-ratio', [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('period')
    .isIn(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'])
    .withMessage('时间周期不正确'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 500 })
    .withMessage('限制数量必须在1-500之间')
], validateRequest, marketDataController.getGlobalLongShortAccountRatio);

/**
 * @route GET /api/market/taker-long-short-ratio
 * @desc 获取合约主动买卖量
 * @access Public
 */
router.get('/taker-long-short-ratio', [
  query('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('period')
    .isIn(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'])
    .withMessage('时间周期不正确'),
  query('startTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('开始时间必须是正整数'),
  query('endTime')
    .optional()
    .isInt({ min: 0 })
    .withMessage('结束时间必须是正整数'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 500 })
    .withMessage('限制数量必须在1-500之间')
], validateRequest, marketDataController.getTakerLongShortRatio);

/**
 * @route GET /api/market/stats
 * @desc 获取市场数据统计
 * @access Public
 */
router.get('/stats', marketDataController.getMarketStats);

/**
 * @route GET /api/market/websocket/status
 * @desc 获取WebSocket连接状态
 * @access Public
 */
router.get('/websocket/status', marketDataController.getWebSocketStatus);

/**
 * @route POST /api/market/websocket/subscribe
 * @desc 订阅市场数据
 * @access Public
 */
router.post('/websocket/subscribe', subscribeValidation, validateRequest, marketDataController.subscribeMarketData);

/**
 * @route POST /api/market/websocket/unsubscribe
 * @desc 取消订阅市场数据
 * @access Public
 */
router.post('/websocket/unsubscribe', subscribeValidation, validateRequest, marketDataController.unsubscribeMarketData);

export { router as marketRoutes };