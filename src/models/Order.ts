import { database } from './database';
import { Order, SubOrder, OrderStatus, OrderSide, OrderType } from '../types';
import { logger } from '../utils/logger';

/**
 * 订单模型类
 */
export class OrderModel {
  /**
   * 创建新订单
   */
  static async create(orderData: {
    userId: string;
    symbol: string;
    side: OrderSide;
    type: OrderType;
    totalValue: number;
    splitCount: number;
  }): Promise<Order> {
    try {
      const result = await database.query(
        `INSERT INTO orders (user_id, symbol, side, type, total_value, split_count) 
         VALUES ($1, $2, $3, $4, $5, $6) 
         RETURNING *`,
        [
          orderData.userId,
          orderData.symbol,
          orderData.side,
          orderData.type,
          orderData.totalValue,
          orderData.splitCount
        ]
      );
      
      const order = result.rows[0];
      logger.logOrder('订单创建成功', {
        orderId: order.id,
        userId: orderData.userId,
        symbol: orderData.symbol,
        side: orderData.side,
        type: orderData.type,
        totalValue: orderData.totalValue,
        splitCount: orderData.splitCount
      });
      
      return {
        id: order.id,
        userId: order.user_id,
        symbol: order.symbol,
        side: order.side as OrderSide,
        type: order.type as OrderType,
        totalValue: parseFloat(order.total_value),
        filledValue: parseFloat(order.filled_value),
        status: order.status as OrderStatus,
        splitCount: order.split_count,
        subOrders: [],
        createdAt: order.created_at,
        updatedAt: order.updated_at
      };
    } catch (error) {
      logger.error('创建订单失败', { orderData, error });
      throw error;
    }
  }
  
  /**
   * 根据ID查找订单
   */
  static async findById(id: string): Promise<Order | null> {
    try {
      const result = await database.query(
        `SELECT o.*, 
                COALESCE(
                  json_agg(
                    json_build_object(
                      'id', so.id,
                      'exchangeOrderId', so.exchange_order_id,
                      'quantity', so.quantity,
                      'price', so.price,
                      'status', so.status,
                      'submittedAt', so.submitted_at,
                      'filledAt', so.filled_at,
                      'cancelledAt', so.cancelled_at
                    )
                  ) FILTER (WHERE so.id IS NOT NULL), 
                  '[]'
                ) as sub_orders
         FROM orders o
         LEFT JOIN sub_orders so ON o.id = so.parent_order_id
         WHERE o.id = $1
         GROUP BY o.id`,
        [id]
      );
      
      if (result.rows.length === 0) {
        return null;
      }
      
      const order = result.rows[0];
      return {
        id: order.id,
        userId: order.user_id,
        symbol: order.symbol,
        side: order.side as OrderSide,
        type: order.type as OrderType,
        totalValue: parseFloat(order.total_value),
        filledValue: parseFloat(order.filled_value),
        status: order.status as OrderStatus,
        splitCount: order.split_count,
        subOrders: order.sub_orders.map((so: any) => ({
          id: so.id,
          parentOrderId: id,
          exchangeOrderId: so.exchangeOrderId,
          quantity: parseFloat(so.quantity),
          price: so.price ? parseFloat(so.price) : undefined,
          status: so.status as OrderStatus,
          submittedAt: so.submittedAt,
          filledAt: so.filledAt,
          cancelledAt: so.cancelledAt
        })),
        createdAt: order.created_at,
        updatedAt: order.updated_at
      };
    } catch (error) {
      logger.error('查找订单失败', { orderId: id, error });
      throw error;
    }
  }
  
  /**
   * 获取用户订单列表
   */
  static async findByUserId(
    userId: string, 
    options: {
      symbol?: string;
      status?: OrderStatus;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<Order[]> {
    try {
      let query = `
        SELECT o.*, 
               COALESCE(
                 json_agg(
                   json_build_object(
                     'id', so.id,
                     'exchangeOrderId', so.exchange_order_id,
                     'quantity', so.quantity,
                     'price', so.price,
                     'status', so.status,
                     'submittedAt', so.submitted_at,
                     'filledAt', so.filled_at,
                     'cancelledAt', so.cancelled_at
                   )
                 ) FILTER (WHERE so.id IS NOT NULL), 
                 '[]'
               ) as sub_orders
        FROM orders o
        LEFT JOIN sub_orders so ON o.id = so.parent_order_id
        WHERE o.user_id = $1
      `;
      
      const params: any[] = [userId];
      let paramIndex = 2;
      
      if (options.symbol) {
        query += ` AND o.symbol = $${paramIndex}`;
        params.push(options.symbol);
        paramIndex++;
      }
      
      if (options.status) {
        query += ` AND o.status = $${paramIndex}`;
        params.push(options.status);
        paramIndex++;
      }
      
      query += ` GROUP BY o.id ORDER BY o.created_at DESC`;
      
      if (options.limit) {
        query += ` LIMIT $${paramIndex}`;
        params.push(options.limit);
        paramIndex++;
      }
      
      if (options.offset) {
        query += ` OFFSET $${paramIndex}`;
        params.push(options.offset);
      }
      
      const result = await database.query(query, params);
      
      return result.rows.map((order: any) => ({
        id: order.id,
        userId: order.user_id,
        symbol: order.symbol,
        side: order.side as OrderSide,
        type: order.type as OrderType,
        totalValue: parseFloat(order.total_value),
        filledValue: parseFloat(order.filled_value),
        status: order.status as OrderStatus,
        splitCount: order.split_count,
        subOrders: order.sub_orders.map((so: any) => ({
          id: so.id,
          parentOrderId: order.id,
          exchangeOrderId: so.exchangeOrderId,
          quantity: parseFloat(so.quantity),
          price: so.price ? parseFloat(so.price) : undefined,
          status: so.status as OrderStatus,
          submittedAt: so.submittedAt,
          filledAt: so.filledAt,
          cancelledAt: so.cancelledAt
        })),
        createdAt: order.created_at,
        updatedAt: order.updated_at
      }));
    } catch (error) {
      logger.error('获取用户订单列表失败', { userId, options, error });
      throw error;
    }
  }
  
  /**
   * 更新订单状态
   */
  static async updateStatus(id: string, status: OrderStatus, filledValue?: number): Promise<boolean> {
    try {
      let query = 'UPDATE orders SET status = $1, updated_at = NOW()';
      const params: any[] = [status];
      
      if (filledValue !== undefined) {
        query += ', filled_value = $2';
        params.push(filledValue);
        query += ' WHERE id = $3';
        params.push(id);
      } else {
        query += ' WHERE id = $2';
        params.push(id);
      }
      
      const result = await database.query(query, params);
      
      const success = result.rowCount > 0;
      if (success) {
        logger.logOrder('订单状态更新成功', {
          orderId: id,
          status,
          filledValue
        });
      }
      
      return success;
    } catch (error) {
      logger.error('更新订单状态失败', { orderId: id, status, error });
      throw error;
    }
  }
  
  /**
   * 创建子订单
   */
  static async createSubOrder(subOrderData: {
    parentOrderId: string;
    quantity: number;
    price?: number;
  }): Promise<SubOrder> {
    try {
      const result = await database.query(
        `INSERT INTO sub_orders (parent_order_id, quantity, price) 
         VALUES ($1, $2, $3) 
         RETURNING *`,
        [subOrderData.parentOrderId, subOrderData.quantity, subOrderData.price]
      );
      
      const subOrder = result.rows[0];
      logger.logOrder('子订单创建成功', {
        subOrderId: subOrder.id,
        parentOrderId: subOrderData.parentOrderId,
        quantity: subOrderData.quantity,
        price: subOrderData.price
      });
      
      return {
        id: subOrder.id,
        parentOrderId: subOrder.parent_order_id,
        exchangeOrderId: subOrder.exchange_order_id,
        quantity: parseFloat(subOrder.quantity),
        price: subOrder.price ? parseFloat(subOrder.price) : undefined,
        status: subOrder.status as OrderStatus,
        submittedAt: subOrder.submitted_at,
        filledAt: subOrder.filled_at,
        cancelledAt: subOrder.cancelled_at
      };
    } catch (error) {
      logger.error('创建子订单失败', { subOrderData, error });
      throw error;
    }
  }
  
  /**
   * 更新子订单
   */
  static async updateSubOrder(
    id: string, 
    updates: {
      exchangeOrderId?: string;
      status?: OrderStatus;
      submittedAt?: Date;
      filledAt?: Date;
      cancelledAt?: Date;
    }
  ): Promise<boolean> {
    try {
      const fields: string[] = [];
      const params: any[] = [];
      let paramIndex = 1;
      
      if (updates.exchangeOrderId !== undefined) {
        fields.push(`exchange_order_id = $${paramIndex}`);
        params.push(updates.exchangeOrderId);
        paramIndex++;
      }
      
      if (updates.status !== undefined) {
        fields.push(`status = $${paramIndex}`);
        params.push(updates.status);
        paramIndex++;
      }
      
      if (updates.submittedAt !== undefined) {
        fields.push(`submitted_at = $${paramIndex}`);
        params.push(updates.submittedAt);
        paramIndex++;
      }
      
      if (updates.filledAt !== undefined) {
        fields.push(`filled_at = $${paramIndex}`);
        params.push(updates.filledAt);
        paramIndex++;
      }
      
      if (updates.cancelledAt !== undefined) {
        fields.push(`cancelled_at = $${paramIndex}`);
        params.push(updates.cancelledAt);
        paramIndex++;
      }
      
      if (fields.length === 0) {
        return false;
      }
      
      const query = `UPDATE sub_orders SET ${fields.join(', ')} WHERE id = $${paramIndex}`;
      params.push(id);
      
      const result = await database.query(query, params);
      
      const success = result.rowCount > 0;
      if (success) {
        logger.logOrder('子订单更新成功', {
          subOrderId: id,
          updates
        });
      }
      
      return success;
    } catch (error) {
      logger.error('更新子订单失败', { subOrderId: id, updates, error });
      throw error;
    }
  }
  
  /**
   * 获取待处理的子订单
   */
  static async getPendingSubOrders(limit: number = 100): Promise<SubOrder[]> {
    try {
      const result = await database.query(
        `SELECT * FROM sub_orders 
         WHERE status = 'pending' 
         ORDER BY id 
         LIMIT $1`,
        [limit]
      );
      
      return result.rows.map((so: any) => ({
        id: so.id,
        parentOrderId: so.parent_order_id,
        exchangeOrderId: so.exchange_order_id,
        quantity: parseFloat(so.quantity),
        price: so.price ? parseFloat(so.price) : undefined,
        status: so.status as OrderStatus,
        submittedAt: so.submitted_at,
        filledAt: so.filled_at,
        cancelledAt: so.cancelled_at
      }));
    } catch (error) {
      logger.error('获取待处理子订单失败', { error });
      throw error;
    }
  }
  
  /**
   * 获取需要检查的已提交子订单
   */
  static async getSubmittedSubOrders(olderThanSeconds: number = 10): Promise<SubOrder[]> {
    try {
      const result = await database.query(
        `SELECT * FROM sub_orders 
         WHERE status = 'submitted' 
         AND submitted_at < NOW() - INTERVAL '${olderThanSeconds} seconds' 
         ORDER BY submitted_at`,
        []
      );
      
      return result.rows.map((so: any) => ({
        id: so.id,
        parentOrderId: so.parent_order_id,
        exchangeOrderId: so.exchange_order_id,
        quantity: parseFloat(so.quantity),
        price: so.price ? parseFloat(so.price) : undefined,
        status: so.status as OrderStatus,
        submittedAt: so.submitted_at,
        filledAt: so.filled_at,
        cancelledAt: so.cancelled_at
      }));
    } catch (error) {
      logger.error('获取已提交子订单失败', { error });
      throw error;
    }
  }
  
  /**
   * 删除订单
   */
  static async delete(id: string): Promise<boolean> {
    try {
      const result = await database.query(
        'DELETE FROM orders WHERE id = $1',
        [id]
      );
      
      const success = result.rowCount > 0;
      if (success) {
        logger.logOrder('订单删除成功', { orderId: id });
      }
      
      return success;
    } catch (error) {
      logger.error('删除订单失败', { orderId: id, error });
      throw error;
    }
  }
}

export default OrderModel;