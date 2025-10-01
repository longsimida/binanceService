import { database } from './database';
import { UserModel } from './User';
import { OrderModel } from './Order';

export { database } from './database';
export { UserModel } from './User';
export { OrderModel } from './Order';

// 初始化数据库
export async function initializeDatabase(): Promise<boolean> {
  try {
    // 连接数据库
    const connected = await database.initialize();
    if (!connected) {
      return false;
    }
    
    // 创建表结构
    await database.createTables();
    
    return true;
  } catch (error) {
    console.error('数据库初始化失败:', error);
    return false;
  }
}

export default {
  database,
  UserModel,
  OrderModel,
  initializeDatabase
};