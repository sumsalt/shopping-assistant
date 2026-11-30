/**
 * 优惠券档位列表（活动模板）
 *
 * 抓包来自小程序：POST /template/getNewTemplateH5，body 只有
 * `{ version_name, templateId: '120509', tabId: '', page: 1, page_size: 20 }`，
 * 券信息埋在 data.template_marketing[].list[].data[] 里。
 *
 * 关键事实：券 ID 每天随活动更换（同一场活动下 200/400/800 三档共用一个 coupon_id），
 * 所以创建「800-400」监控时不能写死 ID，必须先拉本接口再选档位。
 *
 * 匿名也能返回，但登录态下数据更完整，因此调用方有账号时优先带登录态。
 */

import type { CouponListItem, CouponListResult, Platform } from '../../types';
import type { GateFlow } from '../../utils/request-gate';
import type { YishouClient } from './client';
import { withErrorContext } from './client';
import { TEMPLATE_H5 } from './endpoints';

/** 模板响应里一档券的原始结构（只声明用到的字段） */
export interface YishouCouponTierRaw {
  coupon_id?: string | number;
  condition_goods_amount?: string | number;
  reduce_amount?: string | number;
  pick_start_time?: string | number;
  pick_end_time?: string | number;
  picked_number?: string | number;
  pick_max?: string | number;
  red_packet_status?: string | number;
  [key: string]: unknown;
}

export interface YishouCouponBlockRaw {
  start_time?: string | number;
  end_time?: string | number;
  list?: Array<{
    id?: string | number;
    data?: YishouCouponTierRaw[];
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export interface YishouCouponTemplateRaw {
  template_marketing?: YishouCouponBlockRaw[];
  [key: string]: unknown;
}

/** 秒级时间戳（字符串）→ 毫秒时间戳；非法值返回 undefined */
const toMs = (value: unknown): number | undefined => {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  // 上游偶尔给毫秒，超过 1e12 视为已经是毫秒
  return num > 1e12 ? num : num * 1000;
};

const toNumber = (value: unknown): number => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

/** 「满800减400」/ 无门槛时「立减35」 */
export const formatCouponLabel = (threshold: number, reduce: number): string => {
  if (threshold > 0 && reduce > 0) return `满${threshold}减${reduce}`;
  if (reduce > 0) return `立减${reduce}`;
  if (threshold > 0) return `满${threshold}`;
  return '优惠券';
};

/**
 * 把活动模板响应摊平成券档位列表
 *
 * 去重口径：同一 coupon_id + 门槛 + 减免只留一条（模板里同一档可能被多个楼层引用）。
 * 排序：门槛升序，同门槛按减免升序，方便核对 200 / 400 / 800 三档。
 */
export const mapCouponTemplate = (
  raw: YishouCouponTemplateRaw | undefined | null,
  platform: Platform,
  templateId: string
): CouponListResult => {
  const blocks = Array.isArray(raw?.template_marketing) ? raw.template_marketing : [];
  const seen = new Set<string>();
  const coupons: CouponListItem[] = [];

  for (const block of blocks) {
    const list = Array.isArray(block?.list) ? block.list : [];
    for (const item of list) {
      const tiers = Array.isArray(item?.data) ? item.data : [];
      for (const tier of tiers) {
        const couponId = String(tier?.coupon_id ?? '').trim();
        // 没有券 ID 的条目无法监控，直接跳过（可能是纯图片 / 跳转楼层）
        if (!couponId) continue;

        const threshold = toNumber(tier?.condition_goods_amount);
        const reduce = toNumber(tier?.reduce_amount);
        const key = `${couponId}:${threshold}:${reduce}`;
        if (seen.has(key)) continue;
        seen.add(key);

        coupons.push({
          couponId,
          threshold,
          reduce,
          label: formatCouponLabel(threshold, reduce),
          pickStartAt: toMs(tier?.pick_start_time),
          pickEndAt: toMs(tier?.pick_end_time),
          pickedNumber: tier?.picked_number === undefined ? undefined : toNumber(tier.picked_number),
          pickMax: tier?.pick_max === undefined ? undefined : toNumber(tier.pick_max),
          status: tier?.red_packet_status === undefined ? undefined : String(tier.red_packet_status),
        });
      }
    }
  }

  coupons.sort((a, b) => a.threshold - b.threshold || a.reduce - b.reduce);

  return {
    platform,
    templateId,
    fetchedAt: Date.now(),
    coupons,
  };
};

/**
 * 拉取优惠券档位列表原始响应
 *
 * @param templateId 活动模板 ID，缺省用抓包里的 120509
 * @param flow 闸门 flow；页面低频率查看走 manual（bypass）
 */
export const fetchCouponTemplate = async (
  client: YishouClient,
  templateId: string,
  flow: GateFlow = 'manual'
): Promise<YishouCouponTemplateRaw> =>
  client
    .post<YishouCouponTemplateRaw>(
      TEMPLATE_H5,
      {
        // 抓包快照里已经带了版本号时不覆盖，避免与快照渠道不一致
        ...(client.captured ? {} : { version_name: '7.65.0' }),
        templateId,
        tabId: '',
        page: '1',
        page_size: '20',
      },
      flow
    )
    .catch(withErrorContext('获取优惠券列表失败'));
