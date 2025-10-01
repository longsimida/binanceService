import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { 
  User, 
  Order, 
  SubOrder, 
  TradingConfig, 
  MarketData, 
  Position, 
  Balance 
} from '@/types'

interface TradingState {
  // 用户相关
  user: User | null
  isAuthenticated: boolean
  
  // 交易配置
  tradingConfig: TradingConfig | null
  
  // 订单相关
  orders: Order[]
  subOrders: SubOrder[]
  activeOrders: Order[]
  
  // 市场数据
  marketData: Record<string, MarketData>
  currentSymbol: string
  
  // 持仓和余额
  positions: Position[]
  balance: Balance | null
  
  // UI状态
  isLoading: boolean
  error: string | null
  
  // WebSocket连接状态
  wsConnected: boolean
  
  // 交易统计
  stats: {
    totalOrders: number
    successfulOrders: number
    failedOrders: number
    totalVolume: number
    totalPnL: number
  }
}

interface TradingActions {
  // 用户操作
  setUser: (user: User | null) => void
  setAuthenticated: (authenticated: boolean) => void
  login: (username: string, password: string) => Promise<boolean>
  logout: () => void
  
  // 交易配置
  setTradingConfig: (config: TradingConfig) => void
  updateTradingConfig: (updates: Partial<TradingConfig>) => void
  
  // 订单操作
  addOrder: (order: Order) => void
  updateOrder: (orderId: string, updates: Partial<Order>) => void
  removeOrder: (orderId: string) => void
  setOrders: (orders: Order[]) => void
  
  // 子订单操作
  addSubOrder: (subOrder: SubOrder) => void
  updateSubOrder: (subOrderId: string, updates: Partial<SubOrder>) => void
  setSubOrders: (subOrders: SubOrder[]) => void
  
  // 市场数据
  updateMarketData: (symbol: string, data: MarketData) => void
  setCurrentSymbol: (symbol: string) => void
  
  // 持仓和余额
  setPositions: (positions: Position[]) => void
  updatePosition: (symbol: string, updates: Partial<Position>) => void
  setBalance: (balance: Balance) => void
  
  // UI状态
  setLoading: (loading: boolean) => void
  setError: (error: string | null) => void
  
  // WebSocket
  setWsConnected: (connected: boolean) => void
  
  // 交易操作
  openLongPosition: (symbol: string, quantity: number, price?: number) => Promise<boolean>
  closeLongPosition: (symbol: string, quantity?: number, price?: number) => Promise<boolean>
  cancelOrder: (orderId: string) => Promise<boolean>
  
  // 数据获取
  fetchOrders: () => Promise<void>
  fetchPositions: () => Promise<void>
  fetchBalance: () => Promise<void>
  fetchMarketData: (symbol: string) => Promise<void>
  
  // 统计更新
  updateStats: (updates: Partial<TradingState['stats']>) => void
  
  // 重置状态
  reset: () => void
}

type TradingStore = TradingState & TradingActions

const initialState: TradingState = {
  user: null,
  isAuthenticated: false,
  tradingConfig: null,
  orders: [],
  subOrders: [],
  activeOrders: [],
  marketData: {},
  currentSymbol: 'BTCUSDT',
  positions: [],
  balance: null,
  isLoading: false,
  error: null,
  wsConnected: false,
  stats: {
    totalOrders: 0,
    successfulOrders: 0,
    failedOrders: 0,
    totalVolume: 0,
    totalPnL: 0
  }
}

export const useTradingStore = create<TradingStore>()(devtools(
  (set, get) => ({
    ...initialState,
    
    // 用户操作
    setUser: (user) => set({ user }),
    setAuthenticated: (authenticated) => set({ isAuthenticated: authenticated }),
    
    login: async (username, password) => {
      set({ isLoading: true, error: null })
      try {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        })
        
        if (response.ok) {
          const { user, token } = await response.json()
          localStorage.setItem('token', token)
          set({ user, isAuthenticated: true, isLoading: false })
          return true
        } else {
          const { message } = await response.json()
          set({ error: message, isLoading: false })
          return false
        }
      } catch (error) {
        set({ error: '登录失败，请检查网络连接', isLoading: false })
        return false
      }
    },
    
    logout: () => {
      localStorage.removeItem('token')
      set(initialState)
    },
    
    // 交易配置
    setTradingConfig: (config) => set({ tradingConfig: config }),
    updateTradingConfig: (updates) => set((state) => ({
      tradingConfig: state.tradingConfig ? { ...state.tradingConfig, ...updates } : null
    })),
    
    // 订单操作
    addOrder: (order) => set((state) => ({
      orders: [...state.orders, order],
      activeOrders: order.status === 'pending' || order.status === 'submitted' 
        ? [...state.activeOrders, order] 
        : state.activeOrders
    })),
    
    updateOrder: (orderId, updates) => set((state) => ({
      orders: state.orders.map(order => 
        order.id === orderId ? { ...order, ...updates } : order
      ),
      activeOrders: state.activeOrders.map(order => 
        order.id === orderId ? { ...order, ...updates } : order
      ).filter(order => order.status === 'pending' || order.status === 'submitted')
    })),
    
    removeOrder: (orderId) => set((state) => ({
      orders: state.orders.filter(order => order.id !== orderId),
      activeOrders: state.activeOrders.filter(order => order.id !== orderId)
    })),
    
    setOrders: (orders) => set({ 
      orders,
      activeOrders: orders.filter(order => 
        order.status === 'pending' || order.status === 'submitted'
      )
    }),
    
    // 子订单操作
    addSubOrder: (subOrder) => set((state) => ({
      subOrders: [...state.subOrders, subOrder]
    })),
    
    updateSubOrder: (subOrderId, updates) => set((state) => ({
      subOrders: state.subOrders.map(subOrder => 
        subOrder.id === subOrderId ? { ...subOrder, ...updates } : subOrder
      )
    })),
    
    setSubOrders: (subOrders) => set({ subOrders }),
    
    // 市场数据
    updateMarketData: (symbol, data) => set((state) => ({
      marketData: { ...state.marketData, [symbol]: data }
    })),
    
    setCurrentSymbol: (symbol) => set({ currentSymbol: symbol }),
    
    // 持仓和余额
    setPositions: (positions) => set({ positions }),
    updatePosition: (symbol, updates) => set((state) => ({
      positions: state.positions.map(position => 
        position.symbol === symbol ? { ...position, ...updates } : position
      )
    })),
    
    setBalance: (balance) => set({ balance }),
    
    // UI状态
    setLoading: (loading) => set({ isLoading: loading }),
    setError: (error) => set({ error }),
    
    // WebSocket
    setWsConnected: (connected) => set({ wsConnected: connected }),
    
    // 交易操作
    openLongPosition: async (symbol, quantity, price) => {
      const { user } = get()
      if (!user) return false
      
      set({ isLoading: true, error: null })
      try {
        const response = await fetch('/api/trading/open-long', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          },
          body: JSON.stringify({ symbol, quantity, price })
        })
        
        if (response.ok) {
          const order = await response.json()
          get().addOrder(order)
          set({ isLoading: false })
          return true
        } else {
          const { message } = await response.json()
          set({ error: message, isLoading: false })
          return false
        }
      } catch (error) {
        set({ error: '开仓失败，请检查网络连接', isLoading: false })
        return false
      }
    },
    
    closeLongPosition: async (symbol, quantity, price) => {
      const { user } = get()
      if (!user) return false
      
      set({ isLoading: true, error: null })
      try {
        const response = await fetch('/api/trading/close-long', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          },
          body: JSON.stringify({ symbol, quantity, price })
        })
        
        if (response.ok) {
          const order = await response.json()
          get().addOrder(order)
          set({ isLoading: false })
          return true
        } else {
          const { message } = await response.json()
          set({ error: message, isLoading: false })
          return false
        }
      } catch (error) {
        set({ error: '平仓失败，请检查网络连接', isLoading: false })
        return false
      }
    },
    
    cancelOrder: async (orderId) => {
      set({ isLoading: true, error: null })
      try {
        const response = await fetch(`/api/trading/cancel/${orderId}`, {
          method: 'DELETE',
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          }
        })
        
        if (response.ok) {
          get().updateOrder(orderId, { status: 'cancelled' })
          set({ isLoading: false })
          return true
        } else {
          const { message } = await response.json()
          set({ error: message, isLoading: false })
          return false
        }
      } catch (error) {
        set({ error: '取消订单失败，请检查网络连接', isLoading: false })
        return false
      }
    },
    
    // 数据获取
    fetchOrders: async () => {
      const { user } = get()
      if (!user) return
      
      try {
        const response = await fetch('/api/orders', {
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          }
        })
        
        if (response.ok) {
          const orders = await response.json()
          get().setOrders(orders)
        }
      } catch (error) {
        console.error('获取订单失败:', error)
      }
    },
    
    fetchPositions: async () => {
      const { user } = get()
      if (!user) return
      
      try {
        const response = await fetch('/api/positions', {
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          }
        })
        
        if (response.ok) {
          const positions = await response.json()
          get().setPositions(positions)
        }
      } catch (error) {
        console.error('获取持仓失败:', error)
      }
    },
    
    fetchBalance: async () => {
      const { user } = get()
      if (!user) return
      
      try {
        const response = await fetch('/api/balance', {
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          }
        })
        
        if (response.ok) {
          const balance = await response.json()
          get().setBalance(balance)
        }
      } catch (error) {
        console.error('获取余额失败:', error)
      }
    },
    
    fetchMarketData: async (symbol) => {
      try {
        const response = await fetch(`/api/market/${symbol}`)
        
        if (response.ok) {
          const data = await response.json()
          get().updateMarketData(symbol, data)
        }
      } catch (error) {
        console.error('获取市场数据失败:', error)
      }
    },
    
    // 统计更新
    updateStats: (updates) => set((state) => ({
      stats: { ...state.stats, ...updates }
    })),
    
    // 重置状态
    reset: () => set(initialState)
  }),
  {
    name: 'trading-store'
  }
))

export default useTradingStore