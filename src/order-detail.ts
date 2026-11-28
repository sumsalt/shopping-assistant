/**
 * 订单详情查询
 *
 * 与 getOrderList 同一套账号口径：必须登录态，不做匿名降级。
 * 单独一个文件是因为详情字段（地址 / 优惠 / 运费拆分 / 包裹）与列表差异大，
 * 塞进 stock-check.ts 会把「查询列表」和「展示详情」两种契约混在一起。
 */

import { StockCheckError, StockCheckErrorType } from './types';
import type { OrderDetail, Platform } from './types';
import { getAdapter } from './adapters';
import type { CheckStockOptions } from './stock-check';

/** 订单详情请求参数 */
export interface OrderDetailRequest {
  /** 平台类型 */
  platform: Platform;
  /** 订单号 */
  orderSn: string;
}

/**
 * 查询单笔订单详情
 *
 * @param request 平台 + 订单号
 * @param options 查询选项（账号认证配置）
 * @returns 订单详情（地址、商品、优惠、运费、包裹）
 */
export const getOrderDetail = async (
  request: OrderDetailRequest,
  options: CheckStockOptions = {}
): Promise<OrderDetail> => {
  const { platform, orderSn } = request;
  const { adapterConfig = {} } = options;

  if (!platform) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: platform');
  }

  const sn = String(orderSn ?? '').trim();
  if (!sn) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: orderSn');
  }

  const adapter = getAdapter(platform, adapterConfig);
  if (typeof adapter.getOrderDetailFull !== 'function') {
    throw new StockCheckError(
      StockCheckErrorType.PLATFORM_NOT_SUPPORTED,
      `平台 "${platform}" 暂不支持查询订单详情`
    );
  }

  return adapter.getOrderDetailFull(sn);
};
