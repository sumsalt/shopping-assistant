/**
 * 店铺（供应商）详情查询
 *
 * 与订单详情一样的定位：单独一个模块，避免把「店铺资料」塞进 stock-check.ts。
 * 一手需要两个端点（资料 + 商品列表），由适配器一次编排好，这里只做参数校验与能力检查。
 *
 * 匿名可用：未配置登录态时价格回落成「游客参考价」，页面照常展示，不强制登录。
 */

import { StockCheckError, StockCheckErrorType } from './types';
import type { Platform, ShopDetail, ShopGoodsPage } from './types';
import { getAdapter } from './adapters';
import type { CheckStockOptions } from './stock-check';

/** 店铺详情请求参数 */
export interface ShopDetailRequest {
  /** 平台类型 */
  platform: Platform;
  /** 供应商标识（一手 supply_id） */
  supplyId: string;
  /** 商品页码，默认 1 */
  page?: number;
  /** 每页商品数，默认 30 */
  pageSize?: number;
}

/** 店铺商品分页请求参数 */
export interface ShopGoodsRequest extends ShopDetailRequest {
  page?: number;
}

const normalizeSupplyId = (supplyId: string): string => {
  const id = String(supplyId ?? '').trim();
  if (!id) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: supplyId');
  }
  return id;
};

/**
 * 查询店铺详情（资料 + 第一页商品）
 *
 * @param request 平台 + 供应商标识
 * @param options 查询选项（账号认证配置；无登录态时价格为游客参考价）
 */
export const getShopDetail = async (
  request: ShopDetailRequest,
  options: CheckStockOptions = {}
): Promise<ShopDetail> => {
  const { platform, supplyId, page = 1, pageSize = 30 } = request;
  const { adapterConfig = {} } = options;

  if (!platform) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: platform');
  }

  const id = normalizeSupplyId(supplyId);
  const adapter = getAdapter(platform, adapterConfig);
  if (typeof adapter.getShopDetail !== 'function') {
    throw new StockCheckError(
      StockCheckErrorType.PLATFORM_NOT_SUPPORTED,
      `平台 "${platform}" 暂不支持店铺详情`
    );
  }

  return adapter.getShopDetail(id, page, pageSize);
};

/**
 * 查询店铺商品列表（单页，详情页翻页用）
 */
export const getShopGoods = async (
  request: ShopGoodsRequest,
  options: CheckStockOptions = {}
): Promise<ShopGoodsPage> => {
  const { platform, supplyId, page = 1, pageSize = 30 } = request;
  const { adapterConfig = {} } = options;

  if (!platform) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: platform');
  }

  const id = normalizeSupplyId(supplyId);
  const adapter = getAdapter(platform, adapterConfig);
  if (typeof adapter.getShopGoods !== 'function') {
    throw new StockCheckError(
      StockCheckErrorType.PLATFORM_NOT_SUPPORTED,
      `平台 "${platform}" 暂不支持店铺商品列表`
    );
  }

  return adapter.getShopGoods(id, page, pageSize);
};
