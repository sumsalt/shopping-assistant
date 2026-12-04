/**
 * 一手原始响应 → 内部领域模型
 *
 * 纯函数、无 IO，便于单测覆盖。所有字段兼容（"1"/"0" 字符串、价格字符串等）
 * 都收敛在这里，适配器只负责发请求。
 */

import type {
  CollectionStockResult,
  OrderDetail,
  OrderDetailDiscount,
  OrderDetailGoods,
  OrderDetailParcel,
  OrderGoodsItem,
  OrderListItem,
  PriceSnapshot,
  ProductSkuResult,
  SkuInfo,
  StockCheckResult,
  YishouCollectionGoodsData,
  YishouGoodsData,
  YishouTabGoodsData,
  YishouAddress,
  KeywordSearchItem,
  KeywordSearchResult,
} from '../../types';
import { GOODS_URL_PREFIX } from './endpoints';

/** 商品链接 */
export const goodsUrl = (goodsId: string): string => `${GOODS_URL_PREFIX}${goodsId}`;

/** 字符串价格转数字，空值 / 非法值返回 undefined */
export const toOptionalNumber = (value?: string | number): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/**
 * 商品详情价格
 *
 * 匿名请求时一手不会报错，而是把 `shop_price` 静默降级成 `"??.??"`（会员字段一并清空），
 * 但 `alone_price`（单独购买价）仍然是真实可售价格，实测与登录态拿货价同值。
 * 因此按 `shop_price → alone_price` 顺序取值，并标记来源，避免把游客价当成拿货价比价。
 */
export const resolveGoodsPrice = (
  data: Pick<YishouGoodsData, 'shop_price' | 'alone_price'>
): { price: number; guest: boolean } => {
  const shopPrice = toOptionalNumber(data.shop_price);
  if (shopPrice !== undefined && shopPrice > 0) return { price: shopPrice, guest: false };

  const alonePrice = toOptionalNumber(data.alone_price);
  if (alonePrice !== undefined && alonePrice > 0) return { price: alonePrice, guest: true };

  return { price: 0, guest: false };
};

/** 一手地址原始字段（snake_case） */
export interface YishouAddressRaw {
  address_id?: string | number;
  consignee?: string;
  province?: string | number;
  city?: string | number;
  district?: string | number;
  address?: string;
  mobile?: string;
  area?: string;
}

/** 地址转内部结构 */
export const mapYishouAddress = (raw: YishouAddressRaw): YishouAddress => ({
  addressId: String(raw.address_id ?? ''),
  consignee: raw.consignee ?? '',
  province: String(raw.province ?? ''),
  city: String(raw.city ?? ''),
  district: String(raw.district ?? ''),
  address: raw.address ?? '',
  mobile: raw.mobile ?? '',
  area: raw.area ?? '',
});

// ==================== 有货判定 ====================

/**
 * 有货判定（商品详情 / 收藏夹 / Tab 列表共用）
 *
 * 任一条件成立即视为无货：
 *   1. is_apply_replenishment === '2' / '3' / '4'（断货 / 售罄 / 下架）
 *   2. is_stockout === '1'（缺货）
 *   3. is_on_sale === '0'（停售）
 *   4. goods_status === '2'（断货）
 *
 * 第 1 条是关键：售罄商品的 is_stockout / is_on_sale / goods_status 与正常商品
 * 完全一致（0 / 1 / 1），只有 is_apply_replenishment 从 1 变成 3。漏掉它就会
 * 把「已售罄」一直当有货，监控每轮都去加购结算，而 SKU 可售库存全是 0。
 *
 * 用黑名单而非白名单：一手可能新增状态值，未知值维持原有判断，避免误伤在售商品。
 * 注意 goods_in_stock 不能当判据——实测正常商品是 0、售罄商品反而是 1。
 */
const isAvailable = (data: {
  is_stockout?: string;
  is_on_sale?: string;
  goods_status?: string;
  is_apply_replenishment?: string;
}): boolean => {
  const saleState = data.is_apply_replenishment;
  if (saleState === '2' || saleState === '3' || saleState === '4') return false;
  if (data.is_stockout === '1') return false;
  if (data.is_on_sale === '0') return false;
  if (data.goods_status === '2') return false;
  return true;
};

export const isInStock = (data: YishouGoodsData): boolean => isAvailable(data);

export const isCollectionItemInStock = (data: YishouCollectionGoodsData): boolean =>
  isAvailable(data);

/** 商品详情状态文案 */
export const getStockMessage = (data: YishouGoodsData, inStock: boolean): string => {
  if (inStock) return '商品有货，可以购买';
  if (data.is_apply_replenishment === '3') return '商品已售罄';
  // 断货：goods_status=2；下架：saleState=4（详情侧断货也带 4，靠 goods_status 区分）
  if (data.goods_status === '2' || data.is_apply_replenishment === '2') return '商品已断货';
  if (data.is_apply_replenishment === '4') return data.remind_off_sale || '商品已下架';
  if (data.is_stockout === '1') return '商品暂时缺货';
  if (data.is_on_sale === '0') return '商品已停售';
  return '商品无货';
};

/** 收藏夹 / Tab 商品状态文案（收藏夹多一个「补货中」） */
export const getCollectionItemMessage = (
  data: YishouCollectionGoodsData,
  inStock: boolean
): string => {
  if (inStock) return '商品有货，可以购买';
  const saleState = data.is_apply_replenishment;
  if (saleState === '3') return '商品已售罄';
  // 收藏夹：2=断货（goods_status 也是 2），4=下架；详情侧断货同样落在 4，靠 goods_status 区分
  if (saleState === '2' || data.goods_status === '2') {
    return data.is_replenish === '1' ? '商品缺货补货中' : '商品已断货';
  }
  if (saleState === '4') return '商品已下架';
  if (data.is_stockout === '1') {
    return data.is_replenish === '1' ? '商品缺货补货中' : '商品暂时缺货';
  }
  if (data.is_on_sale === '0') return '商品已停售';
  return '商品无货';
};

// ==================== 领域映射 ====================

/** 商品详情 → 库存查询结果 */
export const mapToStockResult = (data: YishouGoodsData): StockCheckResult => {
  const inStock = isInStock(data);
  const sku =
    data.color || data.size
      ? [data.color, data.size].filter(Boolean).join(' / ')
      : undefined;
  const { price, guest } = resolveGoodsPrice(data);

  return {
    platform: 'yishou',
    productId: data.goods_id,
    productName: data.goods_name,
    productNo: data.goods_no,
    sku,
    inStock,
    price,
    ...(guest ? { priceNote: '游客参考价' } : {}),
    productUrl: goodsUrl(data.goods_id),
    productImage: data.goods_thumb,
    message: getStockMessage(data, inStock),
    // 未登录或接口未返回时不带该字段，调用方按「未知」处理
    ...(data.collect_id !== undefined && data.collect_id !== ''
      ? { collectId: String(data.collect_id) }
      : {}),
  };
};

/** 商品详情 → 价格快照（登录态下才有 coupons_new / check_status） */
export const mapToPriceSnapshot = (data: YishouGoodsData): PriceSnapshot => {
  const coupons = (data.coupons ?? []).map(coupon => ({
    couponId: String(coupon.coupon_id ?? ''),
    typeTitle: coupon.coupon_type_title ?? '',
    title: coupon.coupon_title ?? '',
  }));

  const couponsNew = (data.coupons_new ?? []).map(coupon => ({
    couponId: String(coupon.coupon_id ?? ''),
    threshold: Number(coupon.condition_goods_amount) || 0,
    reduce: Number(coupon.reduce_amount) || 0,
  }));

  const authState: PriceSnapshot['authState'] =
    Array.isArray(data.coupons_new) || typeof data.check_status === 'string'
      ? 'logged_in'
      : 'guest';

  // 价格与库存同属一次详情响应：顺手把商品级有货状态带出去，
  // 价格到点需要下单时就能先挡掉「注定买不到」的情况
  const inStock = isInStock(data);

  return {
    platform: 'yishou',
    productId: data.goods_id,
    productName: data.goods_name,
    productNo: data.goods_no,
    productImage: data.goods_thumb,
    productUrl: goodsUrl(data.goods_id),
    shopPrice: toOptionalNumber(data.shop_price) ?? 0,
    shopPriceNote: data.shop_price_note || undefined,
    alonePrice: toOptionalNumber(data.alone_price),
    shoppePrice: toOptionalNumber(data.shoppe_price),
    authState,
    inStock,
    stockMessage: getStockMessage(data, inStock),
    coupons,
    couponsNew,
    capturedAt: Date.now(),
  };
};

/** 收藏夹商品 → 库存结果 */
export const mapCollectionItemToResult = (
  data: YishouCollectionGoodsData
): CollectionStockResult => {
  const inStock = isCollectionItemInStock(data);

  return {
    platform: 'yishou',
    productId: data.goods_id,
    productName: data.goods_name,
    brandName: data.brand_name,
    productNo: data.goods_no,
    inStock,
    price: Number.parseFloat(data.shop_price) || 0,
    productUrl: goodsUrl(data.goods_id),
    productImage: data.goods_img || data.goods_thumb,
    marketName: data.one_market_name,
    salesOf7: data.sales_of_7 || 0,
    message: getCollectionItemMessage(data, inStock),
    collectId: data.collect_id || '',
  };
};

/** Tab 商品 → 库存结果 */
export const mapTabItemToResult = (data: YishouTabGoodsData): CollectionStockResult => {
  const inStock = isCollectionItemInStock(data);
  const price = Number.parseFloat(data.shop_price) || 0;
  // 原价：划线价 old_price 优先，其次门市价 shoppe_price；必须高于拿货价才算折扣（与详情页口径一致）
  const oldPrice = toOptionalNumber(data.old_price);
  const shoppePrice = toOptionalNumber(data.shoppe_price);
  const originalPrice = price > 0 ? [oldPrice, shoppePrice].find(p => p !== undefined && p > price) : undefined;

  return {
    platform: 'yishou',
    productId: data.goods_id,
    productName: data.goods_name,
    ...(data.goods_name_without_brand_name
      ? { productNameWithoutBrand: data.goods_name_without_brand_name }
      : {}),
    brandName: data.brand_name,
    productNo: data.goods_no,
    inStock,
    price,
    ...(originalPrice !== undefined ? { originalPrice } : {}),
    productUrl: goodsUrl(data.goods_id),
    productImage: data.goods_img || data.goods_thumb,
    marketName: data.one_market_name,
    ...(data.supply_id ? { supplyId: String(data.supply_id) } : {}),
    salesOf7: data.sales_of_7 || 0,
    ...(data.first_sale_period ? { firstSalePeriod: String(data.first_sale_period) } : {}),
    ...(data.format_first_sale_time ? { firstSaleText: data.format_first_sale_time } : {}),
    isNew: data.is_new === '1',
    message: getCollectionItemMessage(data, inStock),
    // 标签列表与详情接口都按当前账号返回 collect_id：0 表示未收藏
    collectId: data.collect_id ? String(data.collect_id) : '0',
  };
};

/**
 * 颜色名清洗
 *
 * 登录态的 `attribute[].color` 会带「-现货」后缀（匿名态没有），
 * 同一商品换个账号展示就变样，这里统一去掉实测到的后缀。
 */
const stripStockSuffix = (color: string): string =>
  typeof color === 'string' && color.endsWith('-现货')
    ? color.slice(0, -'-现货'.length)
    : color;

/**
 * 商品详情（`get_goods_info_v2`）→ SKU 列表
 *
 * 详情页只调这一个接口：SKU 树、价格、库存、收藏标记一次拿全。
 * 与 `mapCartDetailToSkuResult` 的差别只有两处：
 *   1. 匿名态 `shop_price` 是零售价（不是降级的 `??.??`），价格必须改读 `alone_price`；
 *   2. 颜色名要洗掉「-现货」后缀。
 */
export const mapGoodsToSkuResult = (
  data: YishouGoodsData,
  options: { guest?: boolean } = {}
): ProductSkuResult => {
  const guest = Boolean(options.guest);
  const skuList: SkuInfo[] = [];
  const colors: string[] = [];
  const sizesSet = new Set<string>();

  for (const colorAttr of data.attribute || []) {
    const color = stripStockSuffix(colorAttr.color);
    colors.push(color);

    for (const item of colorAttr.item || []) {
      sizesSet.add(item.size);

      const stock = Number(item.stock) || 0;
      const saleStock = Number(item.sale_stock) || 0;

      skuList.push({
        skuId: item.sku,
        color,
        colorId: colorAttr.color_id,
        size: item.size,
        stock,
        saleStock,
        inStock: saleStock > 0,
        colorImage: colorAttr.card_thumb || colorAttr.color_card,
      });
    }
  }

  const shopPrice = toOptionalNumber(data.shop_price);
  const alonePrice = toOptionalNumber(data.alone_price);
  // 匿名态读 shop_price 会拿到零售价，必须优先 alone_price
  const useAlonePrice = guest || !shopPrice || shopPrice <= 0;
  const price = (useAlonePrice ? alonePrice : shopPrice) ?? 0;

  // 原价：优先划线价 old_price，其次门市价 shoppe_price（仅登录态返回）；
  // 游客态 shop_price 是零售价（登录态才是拿货价），同样可以作为原价候选。
  // 必须高于现价才有折扣意义，否则不下发，前端就不展示划线价和折扣标签
  const oldPrice = toOptionalNumber(data.old_price);
  const shoppePrice = toOptionalNumber(data.shoppe_price);
  const originalCandidates = guest ? [oldPrice, shopPrice, shoppePrice] : [oldPrice, shoppePrice];
  const originalPrice =
    price > 0 ? originalCandidates.find(p => p !== undefined && p > price) : undefined;

  // 商品图集：保留一手给的图片处理参数（webp / 压缩），去重去空，主图兜底
  const images = Array.from(
    new Set((data.goods_img || []).filter(url => typeof url === 'string' && url.trim() !== ''))
  );
  if (images.length === 0) {
    const fallback = data.main_img || data.goods_thumb;
    if (fallback) images.push(fallback);
  }

  // 商品属性：优先展示用 fabric_display（如「100%狐狸毛」），其次 value
  const props = (data.prop_list || [])
    .map(prop => ({
      label: (prop.label || '').trim(),
      value: (prop.fabric_display || prop.value || '').trim(),
    }))
    .filter(prop => prop.label !== '' && prop.value !== '');

  const tags = (data.goods_tags || []).filter(tag => typeof tag === 'string' && tag.trim() !== '');

  // 优惠券：与价格快照同口径，红包 + 新版满减券（仅登录态返回，游客态为空数组）
  const coupons = (data.coupons ?? []).map(coupon => ({
    couponId: String(coupon.coupon_id ?? ''),
    typeTitle: coupon.coupon_type_title ?? '',
    title: coupon.coupon_title ?? '',
  }));
  const couponsNew = (data.coupons_new ?? []).map(coupon => ({
    couponId: String(coupon.coupon_id ?? ''),
    threshold: Number(coupon.condition_goods_amount) || 0,
    reduce: Number(coupon.reduce_amount) || 0,
  }));

  const provider = data.provider;
  const providerName = provider?.provider_name || provider?.stall_name || '';
  const providerMarket = provider?.provider_market || '';
  const providerAddress = provider?.supplier_address || '';
  const providerImage = provider?.provider_image || '';
  // 供应商 ID：详情接口顶层 supplier_id 与 provider.provider_id 同源（都等于 Tab 的 supplyId），
  // 用于店铺黑名单，优先取顶层。
  const providerSupplyId = String(data.supplier_id ?? provider?.provider_id ?? '').trim();

  return {
    platform: 'yishou',
    productId: String(data.goods_id ?? ''),
    productName: data.goods_name,
    productNo: data.goods_no,
    price,
    ...(originalPrice !== undefined ? { originalPrice } : {}),
    ...(guest ? { priceNote: '游客参考价' } : {}),
    productImage: data.goods_thumb,
    productUrl: goodsUrl(String(data.goods_id ?? '')),
    images,
    ...(data.video_url ? { videoUrl: data.video_url } : {}),
    tags,
    props,
    ...(providerName || providerMarket || providerAddress || providerImage || providerSupplyId
      ? {
          provider: {
            supplyId: providerSupplyId,
            name: providerName,
            market: providerMarket,
            address: providerAddress,
            image: providerImage,
          },
        }
      : {}),
    ...(data.origin_name ? { originName: data.origin_name } : {}),
    ...(data.sale_note || data.desc ? { saleNote: data.sale_note || data.desc } : {}),
    ...(data.remind_note ? { remindNote: data.remind_note } : {}),
    coupons,
    couponsNew,
    // 商品级权威判定：停售/下架/缺货时即便规格还有 sale_stock 也不算可售，
    // 避免详情页误把停售商品当成可下单（规格级 inStockSkuCount 只看 sale_stock）
    inStock: isInStock(data),
    stockMessage: getStockMessage(data, isInStock(data)),
    sales: Number.parseInt(data.sales ?? '', 10) || 0,
    colors,
    sizes: Array.from(sizesSet),
    skuList,
    inStockSkuCount: skuList.filter(sku => sku.inStock).length,
    totalSkuCount: skuList.length,
    restrictionNumber:
      typeof data.restriction_number === 'number' ? data.restriction_number : -1,
    ...(data.collect_id !== undefined && data.collect_id !== ''
      ? { collectId: String(data.collect_id) }
      : {}),
  };
};

// ==================== 订单列表 ====================

/** 订单里的商品原始字段 */
export interface YishouOrderGoodsRaw {
  goods_id?: string | number;
  goods_no?: string;
  goods_name?: string;
  goods_thumb?: string;
  /** 规格 JSON：{"粉色":{"M":"1"},"灰色":{"均码":"2"}} */
  attribute?: string;
  /** 规格可读文本：粉色：M/1件，\n灰色：均码/2件， */
  selected?: string;
  shop_price?: string | number;
  num?: string | number;
  goods_status?: string | number;
}

/** 订单列表原始字段（只声明用得到的） */
export interface YishouOrderRaw {
  order_sn?: string;
  order_status?: string | number;
  order_status_name?: string;
  add_time?: string;
  order_amount?: string | number;
  goods_amount?: string | number;
  shipping_fee?: string | number;
  stock_total?: string | number;
  pay_tool?: string | number;
  /** 秒级时间戳 */
  cancel_expire?: string | number;
  order_msg_text?: string;
  purchased?: YishouOrderGoodsRaw[];
}

/**
 * 规格 JSON → 可读文案
 *
 * 一手把规格存成「颜色 → 尺码 → 件数」的嵌套对象，直接展示 JSON 没法看，
 * 这里摊平成「粉色 M ×1 / 灰色 均码 ×2」。解析失败返回空串，由调用方回退到 selected。
 */
export const formatOrderAttribute = (raw?: string): string => {
  if (!raw) return '';

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return '';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';

  const parts: string[] = [];
  for (const [color, sizes] of Object.entries(parsed as Record<string, unknown>)) {
    if (sizes && typeof sizes === 'object' && !Array.isArray(sizes)) {
      for (const [size, num] of Object.entries(sizes as Record<string, unknown>)) {
        parts.push(`${color} ${size} ×${String(num)}`);
      }
    } else {
      parts.push(`${color} ×${String(sizes)}`);
    }
  }
  return parts.join(' / ');
};

/** selected 文本兜底：粉色：M/1件，\n灰色：均码/2件， → 粉色 M ×1 / 灰色 均码 ×2 */
export const formatOrderSelected = (raw?: string): string => {
  if (!raw) return '';

  return raw
    .split(/[\n,，]+/)
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => part.replace(/：/g, ' ').replace(/\/(\d+)\s*件?/, ' ×$1'))
    .join(' / ');
};

/** 规格文案：优先解析 attribute，失败再用 selected */
export const formatOrderSpec = (attribute?: string, selected?: string): string =>
  formatOrderAttribute(attribute) || formatOrderSelected(selected);

/**
 * 规格 JSON / 可读文本 → SKU 维度键（`颜色|尺码`）
 *
 * 合并预检要判断两笔订单是否含「同款同规格」商品：件数不同不算冲突，
 * 所以这里只保留颜色与尺码，丢弃件数。attribute 优先，失败回退 selected。
 * 两处都解析不出时返回空数组，由调用方决定如何兜底。
 */
export const parseOrderSpecKeys = (attribute?: string, selected?: string): string[] => {
  const keys = new Set<string>();

  if (attribute) {
    try {
      const parsed: unknown = JSON.parse(attribute);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [color, sizes] of Object.entries(parsed as Record<string, unknown>)) {
          if (sizes && typeof sizes === 'object' && !Array.isArray(sizes)) {
            for (const size of Object.keys(sizes as Record<string, unknown>)) {
              keys.add(`${color}|${size}`);
            }
          } else {
            keys.add(`${color}|`);
          }
        }
      }
    } catch {
      // JSON 不合法，交给 selected 兜底
    }
  }

  if (keys.size === 0 && selected) {
    for (const part of selected.split(/[\n,，]+/)) {
      const text = part.trim();
      if (!text) continue;
      // 粉色：M/1件 → 粉色 M
      const normalized = text.replace(/：/g, ' ').replace(/\/\s*\d+\s*件?/, '').trim();
      if (!normalized) continue;
      const [color, ...rest] = normalized.split(/\s+/);
      keys.add(`${color}|${rest.join(' ')}`);
    }
  }

  return Array.from(keys);
};

/** 订单商品 → 内部结构 */
export const mapOrderGoodsItem = (raw: YishouOrderGoodsRaw): OrderGoodsItem => ({
  goodsId: String(raw.goods_id ?? ''),
  goodsNo: raw.goods_no ?? '',
  goodsName: raw.goods_name ?? '',
  goodsImage: raw.goods_thumb ?? '',
  specText: formatOrderSpec(raw.attribute, raw.selected),
  specKeys: parseOrderSpecKeys(raw.attribute, raw.selected),
  price: toOptionalNumber(raw.shop_price) ?? 0,
  num: Number.parseInt(String(raw.num ?? ''), 10) || 0,
  goodsStatus: String(raw.goods_status ?? ''),
});

/** 订单列表项 → 内部结构 */
export const mapOrderListItem = (raw: YishouOrderRaw): OrderListItem => {
  const items = (raw.purchased ?? []).map(mapOrderGoodsItem);

  const goodsAmount = toOptionalNumber(raw.goods_amount);
  const shippingFee = toOptionalNumber(raw.shipping_fee);
  const orderAmount =
    toOptionalNumber(raw.order_amount) ??
    (goodsAmount !== undefined || shippingFee !== undefined
      ? (goodsAmount ?? 0) + (shippingFee ?? 0)
      : undefined);

  const totalNum =
    Number.parseInt(String(raw.stock_total ?? ''), 10) ||
    items.reduce((sum, item) => sum + item.num, 0);

  // cancel_expire 是秒级时间戳，统一转毫秒；0 / 非法值当作没有
  const expireSeconds = Number(raw.cancel_expire);
  const cancelExpireAt =
    Number.isFinite(expireSeconds) && expireSeconds > 0 ? expireSeconds * 1000 : undefined;

  return {
    orderSn: raw.order_sn ?? '',
    status: String(raw.order_status ?? ''),
    statusName: raw.order_status_name ?? '',
    addTime: raw.add_time ?? '',
    orderAmount,
    goodsAmount,
    shippingFee,
    totalNum,
    payTool: String(raw.pay_tool ?? ''),
    ...(cancelExpireAt ? { cancelExpireAt } : {}),
    message: raw.order_msg_text ?? '',
    items,
  };
};

// ==================== 订单详情 ====================

/**
 * 订单详情里的商品
 *
 * 详情接口的字段口径和列表不同：件数是 `buy_num_total`（列表叫 `num`），
 * 另带 `shop_price_real`（优惠摊到单价后的实付价）与 `shipped_num_total`。
 * 详情不返回 attribute / selected，所以规格文案通常为空。
 */
export interface YishouOrderDetailGoodsRaw extends YishouOrderGoodsRaw {
  buy_num_total?: string | number;
  shop_price_real?: string | number;
  shipped_num_total?: string | number;
}

/** 订单详情按供应商分组：一个订单可能来自多个发货地 */
export interface YishouOrderDetailGroupRaw {
  /** 发货地，如「杭州发货商品」 */
  origin_name?: string;
  goods?: YishouOrderDetailGoodsRaw[];
}

/** 订单包裹（一单可能拆多个包裹、多个运单号） */
export interface YishouOrderParcelRaw {
  /** 快递单号 */
  shipped_num?: string;
  /** 快递公司编码，如 yuantong */
  shipping_name?: string;
  /** 快递公司名称，如 圆通 */
  shipping_conpany?: string;
  shipping_company_telephone?: string;
  /** 发货时间 */
  shipping_time?: string;
  /** 发货地，如「杭州发货」 */
  origin_name?: string;
  buy_num?: string | number;
  total_num?: string | number;
  fee?: string | number;
  parcel_weight?: string | number;
  /** "1" 已签收 */
  is_complete?: string | number;
}

/** 订单详情原始响应（只声明用得到的字段） */
export interface YishouOrderDetailRaw {
  order_sn?: string;
  order_status?: string | number;
  order_status_name?: string;
  add_time?: string;
  /** 支付方式明细，多行文本 */
  pay_way?: string;
  /** 秒级时间戳 */
  cancel_expire?: string | number;
  goods_amount?: string | number;
  /** 预付运费 */
  shipping_fee?: string | number;
  /** 实付运费 */
  paid_shipping_fee?: string | number;
  /** 按实际重量结算的运费 */
  real_shipping_fee?: string | number;
  /** 多退的运费 */
  refund_shipping_fee?: string | number;
  order_amount?: string | number;
  consignee?: string;
  mobile?: string;
  address?: string;
  custom_note?: string;
  /** 发货选项，如「发货选项：全部囤货」 */
  delivery_option_name?: string;
  /** 红包抵扣 */
  coupon_derate?: string | number;
  /** 红包面额（一手给整数，如 5） */
  cash_coupon?: string | number;
  /** 满减 */
  full_scale_derate?: string | number;
  /** 单件折扣 */
  alone_derate?: string | number;
  /** 返利 */
  rebate_money?: string | number;
  /** 优惠明细，页面直接展示 title / desc */
  derate_list?: { title?: string; desc?: string }[];
  /** 运费详情弹窗的数据与文案 */
  shipping_pop?: {
    sub_title?: string;
    /** "1" 包邮 */
    is_pinkage?: string;
    /** 形如「(重量1.38kg)」 */
    weight_total?: string;
    /** 下面三个是带「￥」前缀的展示文案 */
    shipping_fee?: string;
    real_shipping_fee?: string;
    refund_shipping_fee?: string;
    real_pay_shipping_fee?: string;
  };
  /** 预估重量（kg 数值字符串） */
  weight_total?: string;
  parcel?: YishouOrderParcelRaw[];
  shipping_info?: {
    buy_num?: string | number;
    shipped_num?: string | number;
    signed_num?: string | number;
    stockout_num?: string | number;
  };
  purchased?: YishouOrderDetailGroupRaw[];
}

/** 计数字段统一成非负整数（"1" / 1 / "" → 1 / 0） */
const toCountOrZero = (value?: string | number): number => {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/** 从「(重量1.38kg)」这类文案里抠出重量数值 */
const parseWeightText = (text?: string): number | undefined => {
  const match = /(\d+(?:\.\d+)?)\s*kg/i.exec(String(text ?? ''));
  return match ? Number(match[1]) : undefined;
};

/** 详情商品 → 内部结构 */
const mapOrderDetailGoods = (
  raw: YishouOrderDetailGoodsRaw,
  originName: string
): OrderDetailGoods => {
  const realPrice = toOptionalNumber(raw.shop_price_real);
  return {
    goodsId: String(raw.goods_id ?? ''),
    goodsNo: raw.goods_no ?? '',
    goodsName: raw.goods_name ?? '',
    goodsImage: raw.goods_thumb ?? '',
    // 详情接口不返回规格字段，通常为空串
    specText: formatOrderSpec(raw.attribute, raw.selected),
    specKeys: parseOrderSpecKeys(raw.attribute, raw.selected),
    price: toOptionalNumber(raw.shop_price) ?? 0,
    num: toCountOrZero(raw.buy_num_total ?? raw.num),
    goodsStatus: String(raw.goods_status ?? ''),
    ...(realPrice !== undefined ? { realPrice } : {}),
    shippedNum: toCountOrZero(raw.shipped_num_total),
    originName,
  };
};

/**
 * 优惠明细
 *
 * 优先用一手 derate_list（title/desc 是给用户看的现成文案）；
 * 缺失时按四项金额兜底拼，避免有优惠却不展示。
 */
const mapOrderDetailDiscounts = (
  raw: YishouOrderDetailRaw
): { discounts: OrderDetailDiscount[]; total?: number } => {
  const discounts: OrderDetailDiscount[] = (raw.derate_list ?? [])
    .filter(item => Boolean(item?.title?.trim() || item?.desc?.trim()))
    .map(item => ({
      title: item.title?.trim() || '优惠',
      desc: item.desc?.trim() || '',
    }));

  const amounts: { title: string; value: number }[] = [
    { title: '红包抵扣', value: toOptionalNumber(raw.coupon_derate) ?? 0 },
    { title: '满减优惠', value: toOptionalNumber(raw.full_scale_derate) ?? 0 },
    { title: '单件折扣', value: toOptionalNumber(raw.alone_derate) ?? 0 },
    { title: '返利', value: toOptionalNumber(raw.rebate_money) ?? 0 },
  ].filter(item => item.value > 0);

  if (discounts.length === 0) {
    for (const item of amounts) {
      discounts.push({ title: item.title, desc: `-¥${item.value.toFixed(2)}` });
    }
  }

  const total = amounts.reduce((sum, item) => sum + item.value, 0);
  return { discounts, ...(total > 0 ? { total } : {}) };
};

/** 订单详情 → 内部结构 */
export const mapOrderDetail = (raw: YishouOrderDetailRaw): OrderDetail => {
  const items = (raw.purchased ?? []).flatMap(group =>
    (group.goods ?? []).map(goods => mapOrderDetailGoods(goods, group.origin_name ?? ''))
  );

  const { discounts, total: discountTotal } = mapOrderDetailDiscounts(raw);

  const expireSeconds = Number(raw.cancel_expire);
  const cancelExpireAt =
    Number.isFinite(expireSeconds) && expireSeconds > 0 ? expireSeconds * 1000 : undefined;

  const goodsAmount = toOptionalNumber(raw.goods_amount);
  const orderAmount = toOptionalNumber(raw.order_amount);
  const prepaidFee = toOptionalNumber(raw.shipping_fee);
  const paidFee = toOptionalNumber(raw.paid_shipping_fee) ?? prepaidFee;
  const realFee = toOptionalNumber(raw.real_shipping_fee);
  const refundFee = toOptionalNumber(raw.refund_shipping_fee);
  const shippingPop = raw.shipping_pop ?? {};
  const weight =
    parseWeightText(shippingPop.weight_total) ?? toOptionalNumber(raw.weight_total);

  const parcels: OrderDetailParcel[] = (raw.parcel ?? [])
    .map(item => ({
      trackingNo: item.shipped_num?.trim() ?? '',
      company: item.shipping_conpany ?? '',
      companyCode: item.shipping_name ?? '',
      phone: item.shipping_company_telephone ?? '',
      shippingTime: item.shipping_time ?? '',
      originName: item.origin_name ?? '',
      buyNum: toCountOrZero(item.buy_num),
      totalNum: toCountOrZero(item.total_num),
      ...(toOptionalNumber(item.fee) !== undefined ? { fee: toOptionalNumber(item.fee) } : {}),
      ...(toOptionalNumber(item.parcel_weight) !== undefined
        ? { weight: toOptionalNumber(item.parcel_weight) }
        : {}),
      completed: String(item.is_complete ?? '') === '1',
    }))
    // 没有单号也没有快递公司的空包占位不展示
    .filter(item => Boolean(item.trackingNo || item.company));

  const progressRaw = raw.shipping_info;
  const progress =
    progressRaw && Object.keys(progressRaw).length > 0
      ? {
          buyNum: toCountOrZero(progressRaw.buy_num),
          shippedNum: toCountOrZero(progressRaw.shipped_num),
          signedNum: toCountOrZero(progressRaw.signed_num),
          stockoutNum: toCountOrZero(progressRaw.stockout_num),
        }
      : undefined;

  return {
    orderSn: raw.order_sn ?? '',
    status: String(raw.order_status ?? ''),
    statusName: raw.order_status_name ?? '',
    addTime: raw.add_time ?? '',
    payWay: raw.pay_way ?? '',
    ...(cancelExpireAt ? { cancelExpireAt } : {}),
    ...(goodsAmount !== undefined ? { goodsAmount } : {}),
    ...(paidFee !== undefined ? { shippingFee: paidFee } : {}),
    ...(orderAmount !== undefined ? { orderAmount } : {}),
    note: raw.custom_note ?? '',
    deliveryOptionName: raw.delivery_option_name ?? '',
    address: {
      consignee: raw.consignee ?? '',
      mobile: raw.mobile ?? '',
      address: raw.address ?? '',
    },
    items,
    discounts,
    ...(discountTotal !== undefined ? { discountTotal } : {}),
    shipping: {
      ...(prepaidFee !== undefined ? { prepaidFee } : {}),
      ...(paidFee !== undefined ? { paidFee } : {}),
      ...(realFee !== undefined ? { realFee } : {}),
      ...(refundFee !== undefined ? { refundFee } : {}),
      ...(weight !== undefined ? { weight } : {}),
      tips: shippingPop.sub_title ?? '',
      // 有实付运费且大于 0 就不算包邮；否则看一手 is_pinkage
      freeShipping: paidFee === undefined ? shippingPop.is_pinkage === '1' : paidFee === 0,
    },
    parcels,
    ...(progress ? { progress } : {}),
  };
};

// ==================== 关键词搜索 ====================

/** 关键词搜索返回的原始商品 */
export interface YishouSearchGoodsRaw {
  goods_id?: string;
  goods_no?: string;
  goods_name?: string;
  goods_img?: string;
  goods_thumb?: string;
  brand_name?: string;
  cat_name?: string;
  shop_price?: string;
  sales?: string | number;
  is_on_sale?: string;
}

/** 关键词搜索返回的 data */
export interface YishouKeywordSearchData {
  goods_list?: YishouSearchGoodsRaw[];
  page_total?: string | number;
  totals?: string | number;
}

/** 把 "539" / 539 / "" 统一成非负整数，非法值归 0 */
const toCount = (value: string | number | undefined): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};

/**
 * 关键词搜索响应 → 领域模型
 *
 * 登录态下 shop_price 是拿货价；匿名接口把它写成 "??.??"
 * （toOptionalNumber 会解析成 NaN → undefined），这里归一成「没有 price」，
 * 由前端兜底，避免展示 0 或假价格。
 */
export const mapKeywordSearchResult = (
  data: YishouKeywordSearchData | undefined,
  keyword: string,
  page: number
): KeywordSearchResult => {
  const items: KeywordSearchItem[] = (data?.goods_list ?? []).map(raw => {
    const productId = String(raw.goods_id ?? '');
    const price = toOptionalNumber(raw.shop_price);
    const sales = toOptionalNumber(raw.sales);

    return {
      productId,
      productNo: String(raw.goods_no ?? ''),
      name: String(raw.goods_name ?? ''),
      image: String(raw.goods_img || raw.goods_thumb || ''),
      brandName: String(raw.brand_name ?? ''),
      categoryName: String(raw.cat_name ?? ''),
      ...(price !== undefined && price > 0 ? { price } : {}),
      ...(sales !== undefined ? { sales } : {}),
      productUrl: goodsUrl(productId),
      onSale: String(raw.is_on_sale ?? '') === '1',
    };
  });

  return {
    keyword,
    items,
    page,
    pageTotal: toCount(data?.page_total),
    totals: toCount(data?.totals),
  };
};
