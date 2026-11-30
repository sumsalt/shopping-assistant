/**
 * 一手店铺（供应商）详情与店铺商品列表
 *
 * 抓包两个端点，缺一不可：
 *   - POST /supplier/get_supply_main_info  （入参 supply_id）→ 店铺资料 / 标签 / 评分 / 粉丝
 *   - POST /Supplier/supplier_detail_by_supplier_id（入参 supplier_id + 分页）→ 店铺商品列表
 *
 * 两个接口登录态下才有真实 shop_price；未登录也能返回数据，但价格会降级成「??.??」，
 * 因此页面层不强制登录，匿名时按游客参考价展示（与商品详情口径一致）。
 *
 * 商品字段与 Tab / 优惠券列表同源，直接复用 mapTabItemToResult，避免第三份映射逻辑。
 */

import type {
  CollectionStockResult,
  Platform,
  ShopDetail,
  ShopGoodsPage,
  YishouTabGoodsData,
} from '../../types';
import type { GateFlow } from '../../utils/request-gate';
import * as EP from './endpoints';
import { withErrorContext, type YishouClient } from './client';
import { mapTabItemToResult } from './mappers';

/** 店铺标签块（严选品牌等，content 是文字片段数组） */
interface YishouSupplyTagRaw {
  content?: Array<{ text?: string }>;
}

/** 评价标签（版型好 973） */
interface YishouSupplyAppraiseTagRaw {
  tag_name?: string;
  select_num?: number | string;
}

/** get_supply_main_info 的 data.supply_main_info */
export interface YishouSupplyMainInfoRaw {
  supply_id?: string;
  provider_id?: string;
  provider_name?: string;
  stall_name?: string;
  provider_market?: string;
  provider_image?: string;
  avatar?: string;
  supplier_address?: string;
  fans?: number | string;
  dsr_total?: number | string;
  cop_date?: string;
  remark?: string;
  is_strength?: number | string;
  is_live?: number | string;
  live_title?: string;
  live_status_name?: string;
  supply_tag_list?: YishouSupplyTagRaw[];
  supply_appraise?: {
    appraise_tag_list?: YishouSupplyAppraiseTagRaw[];
    appraise_num?: number | string;
  };
}

/** supplier_detail_by_supplier_id 的 data */
export interface YishouSupplierGoodsRaw {
  goods?: YishouTabGoodsData[];
  /** 总页数 */
  page_total?: number | string;
  /** 商品总数 */
  totals?: number | string;
  supplier_id?: string;
  provider_name?: string;
  full_market_name?: string;
  brand_name?: string;
}

/** 兼容 "973" / 973 / "" 三种形态 */
const toNumber = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** 店铺资料映射（不含商品，商品由调用方合并） */
export const mapSupplyMainInfo = (
  raw: YishouSupplyMainInfoRaw,
  platform: Platform = 'yishou'
): Omit<ShopDetail, 'goods' | 'goodsTotal' | 'goodsPageTotal'> => {
  const tags = (raw.supply_tag_list || [])
    .map(tag => (tag.content || []).map(item => String(item.text || '').trim()).join(''))
    .map(text => text.trim())
    .filter(Boolean);

  const appraiseTags = (raw.supply_appraise?.appraise_tag_list || [])
    .map(tag => ({
      name: String(tag.tag_name || '').trim(),
      count: toNumber(tag.select_num),
    }))
    .filter(tag => tag.name);

  return {
    platform,
    supplyId: String(raw.supply_id ?? raw.provider_id ?? '').trim(),
    name: String(raw.provider_name || raw.stall_name || '').trim(),
    stallName: String(raw.stall_name || '').trim(),
    market: String(raw.provider_market || '').trim(),
    image: String(raw.provider_image || raw.avatar || '').trim(),
    address: String(raw.supplier_address || '').trim(),
    fans: toNumber(raw.fans),
    dsrTotal: toNumber(raw.dsr_total),
    ...(raw.cop_date ? { joinedAt: String(raw.cop_date).trim() } : {}),
    ...(raw.remark ? { remark: String(raw.remark).trim() } : {}),
    isStrength: String(raw.is_strength ?? '0') === '1',
    ...(raw.live_status_name || raw.live_title
      ? { liveTitle: String(raw.live_status_name || raw.live_title).trim() }
      : {}),
    tags,
    appraiseTags,
    appraiseNum: toNumber(raw.supply_appraise?.appraise_num),
  };
};

/** 店铺商品列表映射 */
export const mapSupplierGoods = (
  raw: YishouSupplierGoodsRaw,
  page: number,
  supplyId: string,
  platform: Platform = 'yishou'
): ShopGoodsPage => {
  const goods: CollectionStockResult[] = (raw.goods || [])
    // 该端点的 sales 是字符串，与 Tab 类型的 number 声明不一致；映射只用到 sales_of_7，
    // 这里做一次结构转换，避免影响共用的 mapTabItemToResult。
    .map(item => mapTabItemToResult({ ...item, sales: toNumber(item.sales) }));

  return {
    platform,
    supplyId: supplyId || String(raw.supplier_id || '').trim(),
    page,
    pageTotal: toNumber(raw.page_total),
    total: toNumber(raw.totals),
    goods,
  };
};

/** 拉取店铺资料（不含商品） */
export const fetchSupplyMainInfo = async (
  client: YishouClient,
  supplyId: string,
  flow?: GateFlow
): Promise<YishouSupplyMainInfoRaw> => {
  const data = await client
    .post<{ supply_main_info?: YishouSupplyMainInfoRaw }>(
      EP.SUPPLY_MAIN_INFO,
      { supply_id: supplyId },
      flow
    )
    .catch(withErrorContext('获取店铺资料失败'));

  return data?.supply_main_info || {};
};

/** 拉取店铺商品列表（一页） */
export const fetchSupplierGoods = async (
  client: YishouClient,
  supplyId: string,
  page: number,
  pageSize: number,
  flow?: GateFlow
): Promise<YishouSupplierGoodsRaw> => {
  const index = Math.max(1, Math.floor(page) || 1);
  const size = Math.max(1, Math.floor(pageSize) || 30);

  return client
    .post<YishouSupplierGoodsRaw>(
      EP.SUPPLIER_GOODS_LIST,
      {
        supplier_id: supplyId,
        goods_type: '0',
        // 抓包里 page / pageindex / pageSize / pagesize / psize 同时出现，
        // 服务端以哪个为准取决于版本，全部同值最稳（与优惠券列表同样的处理）。
        page: `${index}`,
        pageindex: `${index}`,
        pageSize: `${size}`,
        pagesize: `${size}`,
        psize: `${size}`,
      },
      flow
    )
    .catch(withErrorContext('获取店铺商品失败'));
};
