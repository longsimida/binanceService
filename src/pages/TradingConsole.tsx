import React, { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { useTradingStore } from '../store/tradingStore'
import { formatCurrency, formatPercentage, formatTime, getPriceChangeColor } from '../lib/utils'
import { TrendingUp, TrendingDown, Activity, DollarSign, Target, AlertTriangle, Shield } from 'lucide-react'
import RiskMonitor from '../components/RiskMonitor'

const TradingConsole: React.FC = () => {
  const {
    user,
    isAuthenticated,
    currentSymbol,
    marketData,
    positions,
    balance,
    orders,
    activeOrders,
    isLoading,
    error,
    wsConnected,
    stats,
    setCurrentSymbol,
    openLongPosition,
    closeLongPosition,
    cancelOrder,
    fetchOrders,
    fetchPositions,
    fetchBalance,
    fetchMarketData,
    setError
  } = useTradingStore()

  const [orderForm, setOrderForm] = useState({
    quantity: '',
    price: '',
    orderType: 'market' as 'market' | 'limit'
  })

  const [selectedSymbol, setSelectedSymbol] = useState('BTCUSDT')
  const [activeTab, setActiveTab] = useState<'trading' | 'risk'>('trading')

  const symbols = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'ADAUSDT', 'SOLUSDT']

  useEffect(() => {
    if (isAuthenticated) {
      fetchOrders()
      fetchPositions()
      fetchBalance()
      fetchMarketData(currentSymbol)
    }
  }, [isAuthenticated, currentSymbol])

  useEffect(() => {
    const interval = setInterval(() => {
      if (isAuthenticated) {
        fetchMarketData(currentSymbol)
        fetchOrders()
        fetchPositions()
      }
    }, 5000)

    return () => clearInterval(interval)
  }, [isAuthenticated, currentSymbol])

  const handleSymbolChange = (symbol: string) => {
    setSelectedSymbol(symbol)
    setCurrentSymbol(symbol)
  }

  const handleOpenLong = async () => {
    if (!orderForm.quantity) {
      setError('请输入交易数量')
      return
    }

    const quantity = parseFloat(orderForm.quantity)
    const price = orderForm.orderType === 'limit' ? parseFloat(orderForm.price) : undefined

    if (isNaN(quantity) || quantity <= 0) {
      setError('请输入有效的交易数量')
      return
    }

    if (orderForm.orderType === 'limit' && (!price || isNaN(price) || price <= 0)) {
      setError('请输入有效的限价价格')
      return
    }

    const success = await openLongPosition(currentSymbol, quantity, price)
    if (success) {
      setOrderForm({ quantity: '', price: '', orderType: 'market' })
    }
  }

  const handleCloseLong = async () => {
    const position = positions.find(p => p.symbol === currentSymbol && p.side === 'long')
    if (!position) {
      setError('没有找到对应的多头持仓')
      return
    }

    const quantity = orderForm.quantity ? parseFloat(orderForm.quantity) : position.size
    const price = orderForm.orderType === 'limit' ? parseFloat(orderForm.price) : undefined

    const success = await closeLongPosition(currentSymbol, quantity, price)
    if (success) {
      setOrderForm({ quantity: '', price: '', orderType: 'market' })
    }
  }

  const handleCancelOrder = async (orderId: string) => {
    await cancelOrder(orderId)
  }

  const currentMarketData = marketData[currentSymbol]
  const currentPosition = positions.find(p => p.symbol === currentSymbol && p.side === 'long')

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Card className="w-96">
          <CardHeader>
            <CardTitle>请先登录</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-gray-600">您需要登录后才能使用交易控制台</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="p-6 space-y-6">
      {/* 头部状态栏 */}
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-4">
          <h1 className="text-2xl font-bold">交易控制台</h1>
          <div className={`flex items-center space-x-2 px-3 py-1 rounded-full text-sm ${
            wsConnected ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
          }`}>
            <div className={`w-2 h-2 rounded-full ${
              wsConnected ? 'bg-green-500' : 'bg-red-500'
            }`} />
            <span>{wsConnected ? '已连接' : '未连接'}</span>
          </div>
        </div>
        <div className="text-sm text-gray-600">
          用户: {user?.username}
        </div>
      </div>

      {/* 错误提示 */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-center space-x-2">
          <AlertTriangle className="w-5 h-5 text-red-500" />
          <span className="text-red-700">{error}</span>
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={() => setError(null)}
            className="ml-auto"
          >
            ×
          </Button>
        </div>
      )}

      {/* 统计概览 */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <DollarSign className="w-5 h-5 text-green-500" />
              <div>
                <p className="text-sm text-gray-600">账户余额</p>
                <p className="text-lg font-semibold">
                  {balance ? formatCurrency(balance.available) : '--'}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <Target className="w-5 h-5 text-blue-500" />
              <div>
                <p className="text-sm text-gray-600">活跃订单</p>
                <p className="text-lg font-semibold">{activeOrders.length}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <Activity className="w-5 h-5 text-purple-500" />
              <div>
                <p className="text-sm text-gray-600">总订单数</p>
                <p className="text-lg font-semibold">{stats.totalOrders}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              {stats.totalPnL >= 0 ? (
                <TrendingUp className="w-5 h-5 text-green-500" />
              ) : (
                <TrendingDown className="w-5 h-5 text-red-500" />
              )}
              <div>
                <p className="text-sm text-gray-600">总盈亏</p>
                <p className={`text-lg font-semibold ${
                  stats.totalPnL >= 0 ? 'text-green-600' : 'text-red-600'
                }`}>
                  {formatCurrency(stats.totalPnL)}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 标签页导航 */}
      <div className="border-b border-gray-200">
        <nav className="flex space-x-8">
          <button
            onClick={() => setActiveTab('trading')}
            className={`py-2 px-1 border-b-2 font-medium text-sm ${
              activeTab === 'trading'
                ? 'border-blue-500 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center space-x-2">
              <Activity className="w-4 h-4" />
              <span>交易面板</span>
            </div>
          </button>
          <button
            onClick={() => setActiveTab('risk')}
            className={`py-2 px-1 border-b-2 font-medium text-sm ${
              activeTab === 'risk'
                ? 'border-blue-500 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center space-x-2">
              <Shield className="w-4 h-4" />
              <span>风险监控</span>
            </div>
          </button>
        </nav>
      </div>

      {/* 标签页内容 */}
      {activeTab === 'trading' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 交易面板 */}
        <div className="lg:col-span-1">
          <Card>
            <CardHeader>
              <CardTitle>交易面板</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* 交易对选择 */}
              <div>
                <label className="block text-sm font-medium mb-2">交易对</label>
                <select 
                  value={selectedSymbol}
                  onChange={(e) => handleSymbolChange(e.target.value)}
                  className="w-full p-2 border rounded-lg"
                >
                  {symbols.map(symbol => (
                    <option key={symbol} value={symbol}>{symbol}</option>
                  ))}
                </select>
              </div>

              {/* 当前价格 */}
              {currentMarketData && (
                <div className="bg-gray-50 p-3 rounded-lg">
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-gray-600">当前价格</span>
                    <span className="font-semibold">
                      {formatCurrency(currentMarketData.price)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center mt-1">
                    <span className="text-sm text-gray-600">24h涨跌</span>
                    <span className={`text-sm font-medium ${
                      getPriceChangeColor(currentMarketData.change24h)
                    }`}>
                      {formatPercentage(currentMarketData.change24h)}
                    </span>
                  </div>
                </div>
              )}

              {/* 订单类型 */}
              <div>
                <label className="block text-sm font-medium mb-2">订单类型</label>
                <div className="flex space-x-2">
                  <Button
                    variant={orderForm.orderType === 'market' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setOrderForm(prev => ({ ...prev, orderType: 'market' }))}
                  >
                    市价单
                  </Button>
                  <Button
                    variant={orderForm.orderType === 'limit' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setOrderForm(prev => ({ ...prev, orderType: 'limit' }))}
                  >
                    限价单
                  </Button>
                </div>
              </div>

              {/* 交易数量 */}
              <div>
                <label className="block text-sm font-medium mb-2">数量</label>
                <Input
                  type="number"
                  placeholder="请输入交易数量"
                  value={orderForm.quantity}
                  onChange={(e) => setOrderForm(prev => ({ ...prev, quantity: e.target.value }))}
                />
              </div>

              {/* 限价价格 */}
              {orderForm.orderType === 'limit' && (
                <div>
                  <label className="block text-sm font-medium mb-2">价格</label>
                  <Input
                    type="number"
                    placeholder="请输入限价价格"
                    value={orderForm.price}
                    onChange={(e) => setOrderForm(prev => ({ ...prev, price: e.target.value }))}
                  />
                </div>
              )}

              {/* 交易按钮 */}
              <div className="space-y-2">
                <Button 
                  className="w-full bg-green-600 hover:bg-green-700"
                  onClick={handleOpenLong}
                  disabled={isLoading}
                >
                  {isLoading ? '处理中...' : '开多'}
                </Button>
                
                {currentPosition && (
                  <Button 
                    className="w-full bg-red-600 hover:bg-red-700"
                    onClick={handleCloseLong}
                    disabled={isLoading}
                  >
                    {isLoading ? '处理中...' : '平多'}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 持仓和订单 */}
        <div className="lg:col-span-2 space-y-6">
          {/* 当前持仓 */}
          <Card>
            <CardHeader>
              <CardTitle>当前持仓</CardTitle>
            </CardHeader>
            <CardContent>
              {positions.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left p-2">交易对</th>
                        <th className="text-left p-2">方向</th>
                        <th className="text-left p-2">数量</th>
                        <th className="text-left p-2">开仓价</th>
                        <th className="text-left p-2">当前价</th>
                        <th className="text-left p-2">盈亏</th>
                        <th className="text-left p-2">盈亏率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {positions.map((position, index) => {
                        const currentPrice = marketData[position.symbol]?.price || 0
                        const pnl = (currentPrice - position.entryPrice) * position.size
                        const pnlPercentage = ((currentPrice - position.entryPrice) / position.entryPrice) * 100
                        
                        return (
                          <tr key={index} className="border-b">
                            <td className="p-2 font-medium">{position.symbol}</td>
                            <td className="p-2">
                              <span className={`px-2 py-1 rounded text-xs ${
                                position.side === 'long' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                              }`}>
                                {position.side === 'long' ? '多头' : '空头'}
                              </span>
                            </td>
                            <td className="p-2">{position.size}</td>
                            <td className="p-2">{formatCurrency(position.entryPrice)}</td>
                            <td className="p-2">{formatCurrency(currentPrice)}</td>
                            <td className={`p-2 font-medium ${
                              pnl >= 0 ? 'text-green-600' : 'text-red-600'
                            }`}>
                              {formatCurrency(pnl)}
                            </td>
                            <td className={`p-2 font-medium ${
                              pnlPercentage >= 0 ? 'text-green-600' : 'text-red-600'
                            }`}>
                              {formatPercentage(pnlPercentage)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-gray-500 text-center py-8">暂无持仓</p>
              )}
            </CardContent>
          </Card>

          {/* 活跃订单 */}
          <Card>
            <CardHeader>
              <CardTitle>活跃订单</CardTitle>
            </CardHeader>
            <CardContent>
              {activeOrders.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left p-2">时间</th>
                        <th className="text-left p-2">交易对</th>
                        <th className="text-left p-2">类型</th>
                        <th className="text-left p-2">方向</th>
                        <th className="text-left p-2">数量</th>
                        <th className="text-left p-2">价格</th>
                        <th className="text-left p-2">状态</th>
                        <th className="text-left p-2">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeOrders.map((order) => (
                        <tr key={order.id} className="border-b">
                          <td className="p-2">{formatTime(order.createdAt)}</td>
                          <td className="p-2 font-medium">{order.symbol}</td>
                          <td className="p-2">
                            <span className={`px-2 py-1 rounded text-xs ${
                              order.type === 'market' ? 'bg-blue-100 text-blue-800' : 'bg-purple-100 text-purple-800'
                            }`}>
                              {order.type === 'market' ? '市价' : '限价'}
                            </span>
                          </td>
                          <td className="p-2">
                            <span className={`px-2 py-1 rounded text-xs ${
                              order.side === 'buy' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                            }`}>
                              {order.side === 'buy' ? '买入' : '卖出'}
                            </span>
                          </td>
                          <td className="p-2">{order.quantity}</td>
                          <td className="p-2">
                            {order.price ? formatCurrency(order.price) : '市价'}
                          </td>
                          <td className="p-2">
                            <span className={`px-2 py-1 rounded text-xs ${
                              order.status === 'pending' ? 'bg-yellow-100 text-yellow-800' :
                              order.status === 'submitted' ? 'bg-blue-100 text-blue-800' :
                              order.status === 'filled' ? 'bg-green-100 text-green-800' :
                              'bg-gray-100 text-gray-800'
                            }`}>
                              {order.status === 'pending' ? '待处理' :
                               order.status === 'submitted' ? '已提交' :
                               order.status === 'filled' ? '已成交' :
                               order.status === 'cancelled' ? '已取消' : '失败'}
                            </span>
                          </td>
                          <td className="p-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleCancelOrder(order.id)}
                              disabled={isLoading}
                            >
                              取消
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-gray-500 text-center py-8">暂无活跃订单</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      )}

      {/* 风险监控标签页 */}
      {activeTab === 'risk' && (
        <RiskMonitor userId={user?.id} />
      )}
    </div>
  )
}

export default TradingConsole