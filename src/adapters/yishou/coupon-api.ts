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

import type {
  CouponListItem,
  CouponListResult,
  Platform,
  TemplateTabItem,
  TemplateTabListResult,
} from '../../types';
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

/** 活动模板响应里的分类 Tab 原始结构 */
export interface YishouTemplateTabRaw {
  tabId?: string | number;
  tabName?: string;
  [key: string]: unknown;
}

export interface YishouCouponTemplateRaw {
  /** 活动页当前展示的楼层（字段最全） */
  template_marketing?: YishouCouponBlockRaw[];
  /** 整期券发放计划：一天一张券，带各自领取时段 */
  redPacketList?: YishouCouponTierRaw[];
  /** 活动页分类 Tab 列表（Tab 监控按它选择 tabId） */
  tabList?: YishouTemplateTabRaw[];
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
 * 数据来自两处，缺一不可：
 * - template_marketing：活动页当前展示的楼层，字段最全（含已领量 / 状态），
 *   但通常只覆盖正在进行的活动；
 * - redPacketList：整期发放计划，一天一张券（34 个 coupon_id），
 *   带每张券的领取时段，晚上 18:00 到次日 07:00。
 *
 * 只读 template_marketing 会漏掉「今天没活动、明天有券」的情况；只读
 * redPacketList 又拿不到已领量。因此两边合并，template 优先、计划补缺。
 *
 * 去重口径：同一 coupon_id + 门槛 + 减免只留一条；同一条目在不同楼层
 * 重复出现也只留一条。排序：领取中 → 即将开始（按开领时间）→ 已结束。
 *
 * @param now 判断时段状态的当前时间（毫秒），默认取本机时间
 */
export const mapCouponTemplate = (
  raw: YishouCouponTemplateRaw | undefined | null,
  platform: Platform,
  templateId: string,
  now: number = Date.now()
): CouponListResult => {
  const blocks = Array.isArray(raw?.template_marketing) ? raw.template_marketing : [];
  const schedule = Array.isArray(raw?.redPacketList) ? raw.redPacketList : [];

  const byKey = new Map<string, CouponListItem>();
  const order: string[] = [];

  /** 把一档券写进结果；已存在时只用非空字段补齐（template 先写，优先级更高） */
  const upsert = (tier: YishouCouponTierRaw, fillOnly: boolean): void => {
    const couponId = String(tier?.coupon_id ?? '').trim();
    // 没有券 ID 的条目无法监控，直接跳过（可能是纯图片 / 跳转楼层）
    if (!couponId) return;

    const threshold = toNumber(tier?.condition_goods_amount);
    const reduce = toNumber(tier?.reduce_amount);
    const key = `${couponId}:${threshold}:${reduce}`;

    const pickStartAt = toMs(tier?.pick_start_time);
    const pickEndAt = toMs(tier?.pick_end_time);
    const pickedNumber =
      tier?.picked_number === undefined ? undefined : toNumber(tier.picked_number);
    const pickMax = tier?.pick_max === undefined ? undefined : toNumber(tier.pick_max);
    const status =
      tier?.red_packet_status === undefined ? undefined : String(tier.red_packet_status);

    const existing = byKey.get(key);
    if (existing) {
      if (!fillOnly) return;
      // 补齐缺失字段；已有值（来自 template_marketing）不覆盖
      existing.pickStartAt = existing.pickStartAt ?? pickStartAt;
      existing.pickEndAt = existing.pickEndAt ?? pickEndAt;
      existing.pickedNumber = existing.pickedNumber ?? pickedNumber;
      existing.pickMax = existing.pickMax ?? pickMax;
      existing.status = existing.status ?? status;
      return;
    }

    byKey.set(key, {
      couponId,
      threshold,
      reduce,
      label: formatCouponLabel(threshold, reduce),
      pickStartAt,
      pickEndAt,
      pickedNumber,
      pickMax,
      status,
      state: 'unknown',
    });
    order.push(key);
  };

  // 1) 活动楼层：字段最全，先写
  for (const block of blocks) {
    const list = Array.isArray(block?.list) ? block.list : [];
    for (const item of list) {
      const tiers = Array.isArray(item?.data) ? item.data : [];
      for (const tier of tiers) upsert(tier, false);
    }
  }

  // 2) 发放计划：补上活动楼层没覆盖到的日期（含明天之后的券）
  for (const tier of schedule) upsert(tier, true);

  const coupons = order.map(key => byKey.get(key)!).filter(Boolean);

  // 时段状态按「当前时间」判定，不用上游的 status（那是领取量状态）
  for (const coupon of coupons) {
    if (!coupon.pickStartAt || !coupon.pickEndAt) {
      coupon.state = 'unknown';
    } else if (now < coupon.pickStartAt) {
      coupon.state = 'upcoming';
    } else if (now > coupon.pickEndAt) {
      coupon.state = 'ended';
    } else {
      coupon.state = 'active';
    }
  }

  const stateRank: Record<CouponListItem['state'], number> = {
    active: 0,
    upcoming: 1,
    ended: 2,
    unknown: 3,
  };

  coupons.sort((a, b) => {
    if (stateRank[a.state] !== stateRank[b.state]) return stateRank[a.state] - stateRank[b.state];
    // 即将开始的按「谁先开领」排，跨天的券才不会乱序
    if (a.state === 'upcoming' || a.state === 'unknown') {
      const diff = (a.pickStartAt ?? Number.MAX_SAFE_INTEGER) - (b.pickStartAt ?? Number.MAX_SAFE_INTEGER);
      if (diff !== 0) return diff;
    }
    // 已结束的按最近结束排，方便回查昨天用的是哪张
    if (a.state === 'ended') {
      const diff = (b.pickEndAt ?? 0) - (a.pickEndAt ?? 0);
      if (diff !== 0) return diff;
    }
    return a.threshold - b.threshold || a.reduce - b.reduce;
  });

  const activeCouponIds = Array.from(
    new Set(coupons.filter(coupon => coupon.state === 'active').map(coupon => coupon.couponId))
  );

  return {
    platform,
    templateId,
    fetchedAt: Date.now(),
    now,
    activeCouponIds,
    coupons,
  };
};

/**
 * 把活动模板响应里的 tabList 摊平成 Tab 列表
 *
 * 跳过空 tabId；同一 tabId 只保留第一条；名称缺失时退回「Tab {tabId}」。
 */
export const mapTemplateTabs = (
  raw: YishouCouponTemplateRaw | undefined | null,
  platform: Platform,
  templateId: string
): TemplateTabListResult => {
  const list = Array.isArray(raw?.tabList) ? raw.tabList : [];
  const seen = new Set<string>();
  const tabs: TemplateTabItem[] = [];

  for (const item of list) {
    const tabId = String(item?.tabId ?? '').trim();
    if (!tabId || seen.has(tabId)) continue;
    seen.add(tabId);
    const tabName = String(item?.tabName ?? '').trim() || `Tab ${tabId}`;
    tabs.push({ tabId, tabName });
  }

  return {
    platform,
    templateId,
    fetchedAt: Date.now(),
    tabs,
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
