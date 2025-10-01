import React from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import Login from './pages/Login'
import TradingConsole from './pages/TradingConsole'
import { useTradingStore } from './store/tradingStore'

// 受保护的路由组件
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated } = useTradingStore()
  
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }
  
  return <>{children}</>
}

function App() {
  return (
    <Router>
      <div className="min-h-screen bg-gray-50">
        <Routes>
          {/* 默认路由重定向到登录页 */}
          <Route path="/" element={<Navigate to="/login" replace />} />
          
          {/* 登录页面 */}
          <Route path="/login" element={<Login />} />
          
          {/* 交易控制台 - 需要登录 */}
          <Route 
            path="/trading" 
            element={
              <ProtectedRoute>
                <TradingConsole />
              </ProtectedRoute>
            } 
          />
          
          {/* 404页面 */}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        
        {/* 全局通知组件 */}
        <Toaster 
          position="top-right"
          richColors
          closeButton
          duration={4000}
        />
      </div>
    </Router>
  )
}

export default App
