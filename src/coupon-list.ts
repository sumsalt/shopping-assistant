/**
 * 优惠券档位查询
 *
 * 用途：创建「满 800 减 400」这类优惠券监控前，先拿到当天活动的券 ID。
 * 一手券 ID 每天随活动变化，写死会导致任务监控到一张不存在的券（列表恒为空）。
 *
 * 与店铺详情一样单独成模块，不塞进 stock-check；匿名可用，不强制登录。
 */

import { StockCheckError, StockCheckErrorType } from './types';
import type { CouponListResult, Platform } from './types';
import { getAdapter } from './adapters';
import type { CheckStockOptions } from './stock-check';

/** 优惠券列表请求参数 */
export interface CouponListRequest {
  /** 平台类型 */
  platform: Platform;
  /** 活动模板 ID（缺省由适配器用默认值） */
  templateId?: string;
}

/**
 * 查询优惠券档位列表
 *
 * @param request 平台 + 可选模板 ID
 * @param options 查询选项（账号认证配置；有登录态时数据更完整）
 */
export const getCouponList = async (
  request: CouponListRequest,
  options: CheckStockOptions = {}
): Promise<CouponListResult> => {
  const { platform, templateId } = request;
  const { adapterConfig = {} } = options;

  if (!platform) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: platform');
  }

  const adapter = getAdapter(platform, adapterConfig);
  if (typeof adapter.getCouponList !== 'function') {
    throw new StockCheckError(
      StockCheckErrorType.PLATFORM_NOT_SUPPORTED,
      `平台 "${platform}" 暂不支持优惠券列表`
    );
  }

  const id = String(templateId ?? '').trim();
  return id ? adapter.getCouponList(id) : adapter.getCouponList();
};
