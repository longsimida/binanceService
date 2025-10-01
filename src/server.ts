#!/usr/bin/env node

/**
 * 币安合约交易系统服务器入口文件
 * 负责启动整个交易系统
 */

import TradingApp from './app';
import * as dotenv from 'dotenv';
import * as path from 'path';

// 加载环境变量
dotenv.config({ path: path.resolve(__dirname, '../.env') });

/**
 * 验证必要的环境变量
 */
function validateEnvironment(): void {
  const requiredEnvVars = [
    'BINANCE_API_KEY',
    'BINANCE_API_SECRET',
    'JWT_SECRET',
    'DATABASE_URL',
    'REDIS_URL'
  ];

  const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);
  
  if (missingVars.length > 0) {
    console.error('❌ 缺少必要的环境变量:');
    missingVars.forEach(varName => {
      console.error(`   - ${varName}`);
    });
    console.error('\n请检查 .env 文件配置');
    process.exit(1);
  }

  console.log('✅ 环境变量验证通过');
}

/**
 * 主启动函数
 */
async function main(): Promise<void> {
  try {
    console.log('🚀 启动币安合约交易系统...');
    console.log('='.repeat(50));
    
    // 验证环境变量
    validateEnvironment();
    
    // 创建应用实例
    const app = new TradingApp();
    
    // 获取端口号
    const port = parseInt(process.env.PORT || '3001');
    
    // 启动服务器
    await app.start(port);
    
  } catch (error) {
    console.error('❌ 服务器启动失败:', error);
    process.exit(1);
  }
}

// 启动应用
if (require.main === module) {
  main();
}

export default main;