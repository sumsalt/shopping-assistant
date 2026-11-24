/**
 * 一手下单「协议层」：selected 构造 + 原始响应类型 + 埋点 ID
 *
 * 【以 Android App 7.74 抓包为准】结算 / 建单的 selected 都是 sku 级明细，
 * 不带 cart_id；建单在结算基础上多带 group_id：
 *
 *   add_goods_to_cart   按颜色分组，item 复用 add_cart_goods_info 的原始规格，只覆盖 num
 *   confirm_order_v4    sku 级明细，带 is_alone，不带 cart_id
 *   create_order_v4     sku 级明细，带 group_id/is_alone，不带 cart_id/from/piece_together_num
 *
 * 早期 iOS 抓包里的 cart_id / from / piece_together_num 差异不影响建单流程，
 * 已按安卓抓包统一：正常下单与合并订单复用同一套 selected 构造器。
 * 待支付续期（reload_wait_pay_order）是另一条独立抓包链路，仍用 buildCreateSelected。
 *
 * 这些协议细节全部收敛在本文件的纯函数里，order-api.ts 只负责「发请求 + 调用构造器」，
 * auto-order.ts（编排层）完全不接触 selected / express，只表达「买哪些规格、几件」。
 *
 * 【部分缺货的容错（2026-11-25 真机探测）】
 * 一手服务端在加购层就会处理缺货：请求的 num 超过库存会 clamp 到 sale_stock，
 * 无货 SKU 会被静默丢弃；confirm 返回的 stock 只含有货明细、out_stock 恒为空。
 * 因此本链路不需要自己剔除缺货 SKU——把 allocation（已过滤 sale_stock=0）原样加购，
 * 结算/建单一律以 confirm 的 stock 为准（buildOrderCreateSelected 的输入）。
 * 唯一会中断的是整单商品全无货：加购返回「商品已售罄」或购物车明细为空。
 *
 * 【对齐抓包的接口取舍】
 * 必要：add_cart_goods_info → add_goods_to_cart → get_carts_by_supply
 *       → confirm_order_v4 → create_order_v4
 * 跳过（无数据依赖 / 纯展示 / 拼单增值）：cart/activities（算折仅展示，不影响建单）、
 *       goods_activities、get_add_cart_recommend、Goods/get_cart_recommend、get_carts_filter、
 *       get_pinkage_activity、get_order_advanced_check_list、piece_together/*、
 *       重复的 add_cart_goods_info。这些接口的结果不被后续任何一步消费。
 */

import type { CheckoutLine, CheckoutSettledItem, YishouAddress } from '../../types';

// ==================== 原始响应类型（只声明链路真正读取的字段） ====================

/** add_cart_goods_info 的 attribute[].item[]：一个尺码规格的原始结构 */
export interface YishouCartSkuRaw {
  sku: string;
  size: string;
  num: string;
  stock: number | string;
  sale_stock: number | string;
  [key: string]: unknown;
}

/** add_cart_goods_info 的 attribute[]：按颜色分组 */
export interface YishouCartColorRaw {
  color: string;
  color_id: string;
  is_recommend: string;
  item: YishouCartSkuRaw[];
  [key: string]: unknown;
}

/** add_cart_goods_info 响应 data */
export interface YishouCartGoodsInfoRaw {
  goods_id: string;
  goods_no: string;
  shop_price: string;
  attribute: YishouCartColorRaw[];
  [key: string]: unknown;
}

/** get_carts_by_supply 的 detail[]：购物车里的一行规格（cart_id 的唯一来源） */
export interface YishouCartLineRaw {
  cart_id: string;
  sku: string;
  color: string;
  size: string;
  num: string;
  goods_id: string;
  is_alone: string;
  is_stock_now: string;
  sku_tag: string;
  sale_stock_now: string;
  color_style_id: string;
  color_style_name: string;
  color_style_icon: string;
  ys_instock_num: string;
  sale_stock: string;
  add_cart_id: string;
  shop_price: string;
  [key: string]: unknown;
}

/** get_carts_by_supply 的 in_stock.group_data[].stock_data[].item[]：一个购物车商品 */
export interface YishouCartGroupItemRaw {
  goods_id: string;
  goods_no: string;
  rec_id: string;
  origin: string;
  special_id: string;
  price_total: string;
  total: string;
  is_goods_in_stock: string;
  is_new_goods: string;
  is_goods_original_price: string;
  detail: YishouCartLineRaw[];
  cart_ids: string[];
  [key: string]: unknown;
}

/** get_carts_by_supply 响应 data */
export interface YishouCartsBySupplyRaw {
  in_stock?: {
    group_data?: Array<{ stock_data?: Array<{ item?: YishouCartGroupItemRaw[] }> }>;
  };
  [key: string]: unknown;
}

/** confirm_order_v4 返回的 stock[]：真正会写进订单的行 */
export interface YishouConfirmStockRaw {
  cart_id?: string;
  sku: string;
  color: string;
  size: string;
  num: string;
  goods_id: string;
  is_stock_now: string;
  ys_instock_num: string;
  /** 合并订单建单 selected 用到（正常下单不传） */
  is_alone?: string;
  group_id?: string;
  [key: string]: unknown;
}

/** confirm_order_v4 的 express_options_v2[].express_list[] */
export interface YishouExpressOptionRaw {
  origin: number | string;
  express_list?: Array<{ express_id?: string; selected?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

/** confirm_order_v4 响应 data */
export interface YishouConfirmRaw {
  stock?: YishouConfirmStockRaw[];
  out_stock?: YishouConfirmStockRaw[];
  /** 一手把 total 拼成了 tolal，这里两个都读 */
  price_tolal?: string;
  goods_amount_total?: string;
  shipping_fee?: string;
  shipping_fee_total?: string;
  num_total?: string | number;
  pay_tool?: Array<{ pay_tool?: string | number; [key: string]: unknown }>;
  express_options_v2?: YishouExpressOptionRaw[];
  default_address?: Record<string, unknown>;
  /** 断货风险通知方式选项（灰度功能，只有部分账号返回；见 resolveStockWarningMethods） */
  stock_warning_options?: YishouStockWarningOptionRaw[];
  [key: string]: unknown;
}

/**
 * 断货风险通知选项（confirm / confirm_wait_pay_order 的 stock_warning_options）
 *
 * 只有命中灰度的账号才会返回，`selected` 是账号在 App 里上次选中的状态。
 */
export interface YishouStockWarningOptionRaw {
  /** message=一手消息 / sms=短信 / none=无需通知 */
  value?: string;
  name?: string;
  selected?: string | number;
  [key: string]: unknown;
}

// ==================== selected 构造（严格对齐抓包） ====================

/**
 * 加购 selected（抓包 2.3）
 *
 * 按颜色分组，item 直接用 add_cart_goods_info 返回的原始规格（服务端认这套完整字段），
 * 只把选中 SKU 的 num 覆盖成实际件数；未选中的规格与颜色组全部剔除。
 * 颜色组的 is_recommend 固定 "0"（抓包值）。
 */
export const buildAddCartSelected = (
  attributes: YishouCartColorRaw[],
  lines: CheckoutLine[]
): string => {
  const wanted = new Map(lines.map(line => [String(line.sku), line.num]));
  const groups: Array<Record<string, unknown>> = [];

  for (const color of attributes || []) {
    const items = (color.item || [])
      .filter(item => wanted.has(String(item.sku)))
      .map(item => ({ ...item, num: String(wanted.get(String(item.sku))) }));
    if (items.length > 0) {
      groups.push({ color: color.color, is_recommend: '0', item: items });
    }
  }

  return JSON.stringify(groups);
};

/** 从 get_carts_by_supply 里挑出本次加购商品（按 rec_id + goods_id/goods_no 定位） */
export const pickCartGroup = (
  data: YishouCartsBySupplyRaw,
  filter: { recId: string; goodsId: string; goodsNo: string }
): YishouCartGroupItemRaw | null => {
  for (const group of data?.in_stock?.group_data || []) {
    for (const stockData of group.stock_data || []) {
      for (const item of stockData.item || []) {
        const sameGoods =
          String(item.goods_id ?? '') === filter.goodsId ||
          String(item.goods_no ?? '') === filter.goodsNo;
        if (String(item.rec_id ?? '') === filter.recId && sameGoods) {
          return item;
        }
      }
    }
  }
  return null;
};

/**
 * 只保留本次要买的规格行
 *
 * 购物车里可能有上一轮没清掉的条目，用选中 SKU 集合过滤，避免把残留规格算进订单。
 */
export const pickCartLines = (
  group: YishouCartGroupItemRaw,
  lines: CheckoutLine[]
): YishouCartLineRaw[] => {
  const wanted = new Set(lines.map(line => String(line.sku)));
  return (group.detail || []).filter(line => wanted.has(String(line.sku)));
};

/**
 * 结算 selected（Android confirm_order_v4）：sku 级明细，8 字段
 *
 * 安卓抓包：color/goods_id/is_alone/is_stock_now/num/size/sku/ys_instock_num，
 * 不带 cart_id（早期 iOS 抓包带 cart_id，实测不影响建单，已按安卓统一）。
 * 正常下单与合并订单共用本构造器——两者 confirm selected 形态一致。
 */
export const buildConfirmSelected = (cartLines: YishouCartLineRaw[]): string =>
  JSON.stringify(
    cartLines.map(line => ({
      color: String(line.color ?? ''),
      goods_id: String(line.goods_id ?? ''),
      is_alone: String(line.is_alone ?? '0'),
      is_stock_now: String(line.is_stock_now ?? '0'),
      num: String(line.num ?? ''),
      size: String(line.size ?? ''),
      sku: String(line.sku ?? ''),
      ys_instock_num: String(line.ys_instock_num ?? '0'),
    }))
  );

/**
 * 待支付续期 reload_wait_pay_order 的 selected（抓包 1.4）
 *
 * 这是另一条独立链路：selected 用 from=""/piece_together_num="0" 的 9 字段，
 * 与建单的 9 字段不同（建单是 group_id/is_alone）。续期专用，不要给建单复用。
 */
export const buildCreateSelected = (stock: YishouConfirmStockRaw[]): string =>
  JSON.stringify(
    stock.map(item => ({
      from: '',
      color: String(item.color ?? ''),
      ys_instock_num: String(item.ys_instock_num ?? '1'),
      sku: String(item.sku ?? ''),
      piece_together_num: '0',
      size: String(item.size ?? ''),
      num: String(item.num ?? ''),
      is_stock_now: String(item.is_stock_now ?? '0'),
      goods_id: String(item.goods_id ?? ''),
    }))
  );

/**
 * 建单 selected（Android create_order_v4）：结算 8 字段 + group_id，共 9 字段
 *
 * 来源用 confirm 返回的 stock——库存削减后以结算认可的明细为准。
 * 正常下单与合并订单共用本构造器——两者 create selected 形态一致。
 */
export const buildOrderCreateSelected = (stock: YishouConfirmStockRaw[]): string =>
  JSON.stringify(
    stock.map(item => ({
      color: String(item.color ?? ''),
      goods_id: String(item.goods_id ?? ''),
      group_id: String(item.group_id ?? ''),
      is_alone: String(item.is_alone ?? '0'),
      is_stock_now: String(item.is_stock_now ?? '0'),
      num: String(item.num ?? ''),
      size: String(item.size ?? ''),
      sku: String(item.sku ?? ''),
      ys_instock_num: String(item.ys_instock_num ?? '0'),
    }))
  );

/**
 * selected_express（抓包 2.15）
 *
 * 从 confirm 的 express_options_v2 里取所有 selected:"1" 的快递，
 * 组回 [{origin, express_id}]；抓包里是杭州仓的「平台匹配快递」9999。
 */
export const resolveSelectedExpress = (
  options: YishouExpressOptionRaw[] | undefined
): Array<{ origin: string; express_id: string }> => {
  const result: Array<{ origin: string; express_id: string }> = [];
  for (const group of options || []) {
    for (const express of group.express_list || []) {
      if (String(express.selected ?? '') === '1' && express.express_id) {
        result.push({ origin: String(group.origin ?? ''), express_id: String(express.express_id) });
      }
    }
  }
  return result;
};

/**
 * 断货风险通知方式（stock_warning_methods，抓包 reload_wait_pay_order）
 *
 * 灰度账号的建单 / 续期都会被要求显式带上这个字段，否则服务端拒绝：
 * 「请选择断货风险通知方式，再提交订单」。
 *
 * 返回 undefined = 账号未命中灰度（没有 stock_warning_options），请求里一个字段都不加；
 * 返回 ['none'] = 命中灰度但账号从没选过，兜底「无需通知」——不打扰、不产生短信费，
 *                断货本来就由本项目自己的监控通知，不需要一手侧重复提醒。
 */
export const resolveStockWarningMethods = (
  options: YishouStockWarningOptionRaw[] | undefined
): string[] | undefined => {
  if (!Array.isArray(options)) return undefined;

  const picked = options
    .filter(item => String(item?.selected ?? '') === '1')
    .map(item => String(item?.value ?? '').trim())
    .filter(Boolean);

  return picked.length > 0 ? Array.from(new Set(picked)) : ['none'];
};

// ==================== 埋点 / 幂等 ID（对齐抓包形态） ====================

/** `${uid}_${秒级时间戳}`：add_cart_id / pay_id 用（抓包 2.3 / 2.15） */
export const buildTrackingId = (uid: string, seconds: number): string => `${uid}_${seconds}`;

/** `${uid}_${毫秒时间戳}`：event_id / landing_event_id 用（抓包 2.3） */
export const buildEventId = (uid: string, millis: number): string => `${uid}_${millis}`;

/** create_order_v4 的 rsa 埋点（抓包 2.15，固定文案） */
export const buildRsa = (): string =>
  JSON.stringify({
    previous_vc_sorce: '进货车',
    buy_channel: '支付页',
    system_os: 'APP',
    app_entrance: '支付页',
  });

/** add_goods_to_cart 加购来源参数（抓包 2.3） */
export const CART_ADD_SOURCE = {
  is_select_refund_insurance: '2',
  is_select_super_refund_insurance: '2',
  source: '3',
  sources: '3',
  position: '1',
  ss_type: '0',
} as const;

/** create_order_v4 固定参数（抓包 2.15） */
export const CREATE_ORDER_CONSTANTS = {
  is_balance_pay: '0',
  user_address_tag: '0',
} as const;

/** 结算响应 → 编排层的明细（sku + 件数） */
export const toSettledItems = (stock: YishouConfirmStockRaw[]): CheckoutSettledItem[] =>
  stock
    .map(item => ({ sku: String(item.sku ?? '').trim(), num: Number.parseInt(String(item.num ?? ''), 10) }))
    .filter(item => item.sku && Number.isFinite(item.num) && item.num > 0);

/** 结算明细里的实际总件数：优先 num_total，缺失时累加 stock[].num */
export const resolveSettledNum = (raw: YishouConfirmRaw, stock: YishouConfirmStockRaw[]): number => {
  const total = Number(raw.num_total);
  if (Number.isFinite(total) && total > 0) return total;
  return stock.reduce((sum, item) => sum + (Number.parseInt(String(item.num ?? ''), 10) || 0), 0);
};

/**
 * 不透明协议上下文：prepareCheckout 产出，createOrder / discardCheckout 消费。
 * 编排层原样透传，不解读。
 */
export interface YishouCheckoutProtocol {
  /** 加购返回的购物车商品级 ID（= goods_no），confirm / create / del_cart 都传它 */
  recIds: string;
  goodsId: string;
  goodsNo: string;
  /** 结算确认的 stock，建单 selected 来源 */
  stock: YishouConfirmStockRaw[];
  /** 选定的快递（confirm 的 express_options_v2） */
  selectedExpress: Array<{ origin: string; express_id: string }>;
  /** 结算认可的收货地址 */
  address: YishouAddress;
  /** `${uid}_秒` 幂等 ID，create 的 pay_id */
  payId: string;
  /** 登录 uid，用于埋点 */
  uid: string;
  /**
   * 断货风险通知方式（灰度账号才有）
   *
   * undefined = 未命中灰度，建单请求不带 stock_warning_methods；有值则原样回传。
   */
  stockWarningMethods?: string[];
}
