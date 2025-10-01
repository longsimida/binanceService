import React, { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Button } from './ui/button'
import { AlertTriangle, Shield, TrendingUp, TrendingDown, Activity } from 'lucide-react'

interface RiskAssessment {
  riskLevel: 'low' | 'medium' | 'high' | 'critical'
  riskScore: number
  warnings: string[]
  recommendations: string[]
  canTrade: boolean
  maxAllowedSize: number
}

interface AccountRisk {
  totalBalance: number
  availableBalance: number
  usedMargin: number
  unrealizedPnl: number
  accountValue: number
  marginRatio: number
  riskLevel: 'low' | 'medium' | 'high' | 'critical'
}

interface RiskStatistics {
  totalTrades: number
  winRate: number
  avgProfit: number
  avgLoss: number
  maxDrawdown: number
  sharpeRatio: number
  dailyPnl: number
  weeklyPnl: number
  monthlyPnl: number
}

interface RiskMonitorProps {
  userId?: number
}

const RiskMonitor: React.FC<RiskMonitorProps> = ({ userId }) => {
  const [accountRisk, setAccountRisk] = useState<AccountRisk | null>(null)
  const [riskStats, setRiskStats] = useState<RiskStatistics | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isMonitoring, setIsMonitoring] = useState(false)

  // 获取账户风险信息
  const fetchAccountRisk = async () => {
    try {
      const response = await fetch('/api/risk/account', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      })
      
      if (!response.ok) {
        throw new Error('获取账户风险信息失败')
      }
      
      const data = await response.json()
      setAccountRisk(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误')
    }
  }

  // 获取风险统计信息
  const fetchRiskStatistics = async () => {
    try {
      const response = await fetch('/api/risk/statistics', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      })
      
      if (!response.ok) {
        throw new Error('获取风险统计信息失败')
      }
      
      const data = await response.json()
      setRiskStats(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误')
    }
  }

  // 启动/停止风险监控
  const toggleRiskMonitoring = async () => {
    try {
      const endpoint = isMonitoring ? '/api/risk/stop-monitoring' : '/api/risk/start-monitoring'
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      })
      
      if (!response.ok) {
        throw new Error('切换风险监控状态失败')
      }
      
      setIsMonitoring(!isMonitoring)
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误')
    }
  }

  // 获取风险等级颜色
  const getRiskLevelColor = (level: string) => {
    switch (level) {
      case 'low': return 'text-green-600'
      case 'medium': return 'text-yellow-600'
      case 'high': return 'text-orange-600'
      case 'critical': return 'text-red-600'
      default: return 'text-gray-600'
    }
  }

  // 获取风险等级图标
  const getRiskLevelIcon = (level: string) => {
    switch (level) {
      case 'low': return <Shield className="w-4 h-4 text-green-600" />
      case 'medium': return <Activity className="w-4 h-4 text-yellow-600" />
      case 'high': return <AlertTriangle className="w-4 h-4 text-orange-600" />
      case 'critical': return <AlertTriangle className="w-4 h-4 text-red-600" />
      default: return <Shield className="w-4 h-4 text-gray-600" />
    }
  }

  useEffect(() => {
    const loadData = async () => {
      setIsLoading(true)
      await Promise.all([
        fetchAccountRisk(),
        fetchRiskStatistics()
      ])
      setIsLoading(false)
    }

    loadData()

    // 每30秒刷新一次数据
    const interval = setInterval(loadData, 30000)
    return () => clearInterval(interval)
  }, [userId])

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="w-5 h-5" />
            风险监控
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
            <p className="mt-2 text-gray-600">加载风险数据中...</p>
          </div>
        </CardContent>
      </Card>
    )
  }

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-600" />
            风险监控
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-center py-8">
            <AlertTriangle className="w-12 h-12 text-red-600 mx-auto mb-4" />
            <p className="text-red-600 font-medium">{error}</p>
            <Button 
              onClick={() => window.location.reload()} 
              className="mt-4"
              variant="outline"
            >
              重新加载
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      {/* 账户风险概览 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5" />
              账户风险概览
            </div>
            <Button
              onClick={toggleRiskMonitoring}
              variant={isMonitoring ? "destructive" : "default"}
              size="sm"
            >
              {isMonitoring ? '停止监控' : '启动监控'}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {accountRisk && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="text-center">
                <div className="flex items-center justify-center gap-1 mb-1">
                  {getRiskLevelIcon(accountRisk.riskLevel)}
                  <span className={`font-medium ${getRiskLevelColor(accountRisk.riskLevel)}`}>
                    {accountRisk.riskLevel.toUpperCase()}
                  </span>
                </div>
                <p className="text-sm text-gray-600">风险等级</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold">{accountRisk.totalBalance.toFixed(2)}</p>
                <p className="text-sm text-gray-600">总余额 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold">{accountRisk.availableBalance.toFixed(2)}</p>
                <p className="text-sm text-gray-600">可用余额 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className={`text-lg font-bold ${
                  accountRisk.unrealizedPnl >= 0 ? 'text-green-600' : 'text-red-600'
                }`}>
                  {accountRisk.unrealizedPnl >= 0 ? '+' : ''}{accountRisk.unrealizedPnl.toFixed(2)}
                </p>
                <p className="text-sm text-gray-600">未实现盈亏 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold">{accountRisk.usedMargin.toFixed(2)}</p>
                <p className="text-sm text-gray-600">已用保证金 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className={`text-lg font-bold ${
                  accountRisk.marginRatio > 0.8 ? 'text-red-600' : 
                  accountRisk.marginRatio > 0.6 ? 'text-yellow-600' : 'text-green-600'
                }`}>
                  {(accountRisk.marginRatio * 100).toFixed(1)}%
                </p>
                <p className="text-sm text-gray-600">保证金率</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold">{accountRisk.accountValue.toFixed(2)}</p>
                <p className="text-sm text-gray-600">账户价值 (USDT)</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 风险统计 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5" />
            风险统计
          </CardTitle>
        </CardHeader>
        <CardContent>
          {riskStats && (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div className="text-center">
                <p className="text-lg font-bold">{riskStats.totalTrades}</p>
                <p className="text-sm text-gray-600">总交易次数</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold text-green-600">{(riskStats.winRate * 100).toFixed(1)}%</p>
                <p className="text-sm text-gray-600">胜率</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold text-green-600">+{riskStats.avgProfit.toFixed(2)}</p>
                <p className="text-sm text-gray-600">平均盈利 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold text-red-600">{riskStats.avgLoss.toFixed(2)}</p>
                <p className="text-sm text-gray-600">平均亏损 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold text-red-600">{riskStats.maxDrawdown.toFixed(2)}%</p>
                <p className="text-sm text-gray-600">最大回撤</p>
              </div>
              
              <div className="text-center">
                <p className="text-lg font-bold">{riskStats.sharpeRatio.toFixed(2)}</p>
                <p className="text-sm text-gray-600">夏普比率</p>
              </div>
              
              <div className="text-center">
                <p className={`text-lg font-bold ${
                  riskStats.dailyPnl >= 0 ? 'text-green-600' : 'text-red-600'
                }`}>
                  {riskStats.dailyPnl >= 0 ? '+' : ''}{riskStats.dailyPnl.toFixed(2)}
                </p>
                <p className="text-sm text-gray-600">今日盈亏 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className={`text-lg font-bold ${
                  riskStats.weeklyPnl >= 0 ? 'text-green-600' : 'text-red-600'
                }`}>
                  {riskStats.weeklyPnl >= 0 ? '+' : ''}{riskStats.weeklyPnl.toFixed(2)}
                </p>
                <p className="text-sm text-gray-600">本周盈亏 (USDT)</p>
              </div>
              
              <div className="text-center">
                <p className={`text-lg font-bold ${
                  riskStats.monthlyPnl >= 0 ? 'text-green-600' : 'text-red-600'
                }`}>
                  {riskStats.monthlyPnl >= 0 ? '+' : ''}{riskStats.monthlyPnl.toFixed(2)}
                </p>
                <p className="text-sm text-gray-600">本月盈亏 (USDT)</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default Risk