import { Router } from 'express';
import { TradingController } from '../controllers/TradingController';
import { validateRequest } from '../middleware/validation';
import { body, query } from 'express-validator';

const router = Router();
const tradingController = new TradingController();

// 创建订单验证规则
const createOrderValidation = [
  body('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  body('side')
    .isIn(['BUY', 'SELL'])
    .withMessage('订单方向必须是BUY或SELL'),
  body('type')
    .isIn(['LIMIT', 'MARKET', 'STOP', 'STOP_MARKET', 'TAKE_PROFIT', 'TAKE_PROFIT_MARKET'])
    .withMessage('订单类型不正确'),
  body('quantity')
    .isFloat({ min: 0.001 })
    .withMessage('数量必须大于0.001'),
  body('price')
    .optional()
    .isFloat({ min: 0.01 })
    .withMessage('价格必须大于0.01'),
  body('timeInForce')
    .optional()
    .isIn(['GTC', 'IOC', 'FOK', 'GTX'])
    .withMessage('时间有效性类型不正确'),
  body('reduceOnly')
    .optional()
    .isBoolean()
    .withMessage('reduceOnly必须是布尔值'),
  body('closePosition')
    .optional()
    .isBoolean()
    .withMessage('closePosition必须是布尔值'),
  body('stopPrice')
    .optional()
    .isFloat({ min: 0.01 })
    .withMessage('止损价格必须大于0.01'),
  body('workingType')
    .optional()
    .isIn(['MARK_PRICE', 'CONTRACT_PRICE'])
    .withMessage('工作类型必须是MARK_PRICE或CONTRACT_PRICE'),
  body('splitCount')
    .optional()
    .isInt({ min: 1, max: 10 })
    .withMessage('拆分数量必须在1-10之间'),
  body('splitInterval')
    .optional()
    .isInt({ min: 1000, max: 300000 })
    .withMessage('拆分间隔必须在1000-300000毫秒之间')
];

// 开多仓验证规则
const openLongValidation = [
  body('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  body('quantity')
    .isFloat({ min: 0.001 })
    .withMessage('数量必须大于0.001'),
  body('price')
    .optional()
    .isFloat({ min: 0.01 })
    .withMessage('价格必须大于0.01'),
  body('orderType')
    .optional()
    .isIn(['MARKET', 'LIMIT'])
    .withMessage('订单类型必须是MARKET或LIMIT')
];

// 平多仓验证规则
const closeLongValidation = [
  body('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  body('quantity')
    .optional()
    .isFloat({ min: 0.001 })
    .withMessage('数量必须大于0.001'),
  body('price')
    .optional()
    .isFloat({ min: 0.01 })
    .withMessage('价格必须大于0.01'),
  body('orderType')
    .optional()
    .isIn(['MARKET', 'LIMIT'])
    .withMessage('订单类型必须是MARKET或LIMIT')
];

// 取消订单验证规则
const cancelOrderValidation = [
  body('symbol')
    .notEmpty()
    .withMessage('交易对不能为空'),
  body('orderId')
    .optional()
    .isString()
    .withMessage('订单ID必须是字符串'),
  body('origClientOrderId')
    .optional()
    .isString()
    .withMessage('客户端订单ID必须是字符串')
];

// 修改杠杆验证规则
const changeLeverageValidation = [
  body('symbol')
    .notEmpty()
    .withMessage('交易对不能为空')
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  body('leverage')
    .isInt({ min: 1, max: 125 })
    .withMessage('杠杆倍数必须在1-125之间')
];

// 查询参数验证规则
const queryValidation = [
  query('symbol')
    .optional()
    .matches(/^[A-Z]+USDT$/)
    .withMessage('交易对格式不正确，必须以USDT结尾'),
  query('orderId')
    .optional()
    .isString()
    .withMessage('订单ID必须是字符串'),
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
];

/**
 * @route GET /api/trading/account
 * @desc 获取账户信息
 * @access Private
 */
router.get('/account', tradingController.getAccountInfo);

/**
 * @route GET /api/trading/positions
 * @desc 获取持仓信息
 * @access Private
 */
router.get('/positions', queryValidation, validateRequest, tradingController.getPositions);

/**
 * @route POST /api/trading/order
 * @desc 创建订单
 * @access Private
 */
router.post('/order', createOrderValidation, validateRequest, tradingController.createOrder);

/**
 * @route POST /api/trading/open-long
 * @desc 开多仓
 * @access Private
 */
router.post('/open-long', openLongValidation, validateRequest, tradingController.openLong);

/**
 * @route POST /api/trading/close-long
 * @desc 平多仓
 * @access Private
 */
router.post('/close-long', closeLongValidation, validateRequest, tradingController.closeLong);

/**
 * @route DELETE /api/trading/order
 * @desc 取消订单
 * @access Private
 */
router.delete('/order', cancelOrderValidation, validateRequest, tradingController.cancelOrder);

/**
 * @route GET /api/trading/orders
 * @desc 获取订单列表
 * @access Private
 */
router.get('/orders', queryValidation, validateRequest, tradingController.getOrders);

/**
 * @route GET /api/trading/orders/active
 * @desc 获取活跃订单
 * @access Private
 */
router.get('/orders/active', queryValidation, validateRequest, tradingController.getActiveOrders);

/**
 * @route PUT /api/trading/leverage
 * @desc 修改杠杆
 * @access Private
 */
router.put('/leverage', changeLeverageValidation, validateRequest, tradingController.changeLeverage);

/**
 * @route GET /api/trading/market-data
 * @desc 获取市场数据
 * @access Private
 */
router.get('/market-data', queryValidation, validateRequest, tradingController.getMarketData);

/**
 * @route GET /api/trading/order-book
 * @desc 获取订单簿
 * @access Private
 */
router.get('/order-book', queryValidation, validateRequest, tradingController.getOrderBook);

/**
 * @route GET /api/trading/stats
 * @desc 获取交易统计
 * @access Private
 */
router.get('/stats', tradingController.getTradingStats);

/**
 * @route GET /api/trading/risk-status
 * @desc 获取风险状态
 * @access Private
 */
router.get('/risk-status', tradingController.getRiskStatus);

/**
 * @route GET /api/trading/fund-status
 * @desc 获取资金状态
 * @access Private
 */
router.get('/fund-status', tradingController.getFundStatus);

/**
 * @route POST /api/trading/emergency-stop
 * @desc 紧急停止
 * @access Private
 */
router.post('/emergency-stop', [
  body('reason')
    .optional()
    .isString()
    .isLength({ max: 200 })
    .withMessage('原因描述不能超过200个字符')
], validateRequest, tradingController.emergencyStop);

/**
 * @route DELETE /api/trading/emergency-stop
 * @desc 清除紧急停止
 * @access Private
 */
router.delete('/emergency-stop', tradingController.clearEmergencyStop);

export { router as tradingRoutes };