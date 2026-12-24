/**
 * 购物助手 - 核心类型定义
 */

import type { Platform } from './contract/platform';

// ==================== 平台通用类型 ====================

// 平台标识定义在共享契约层，这里 re-export，保持既有 import 不变
export type { Platform } from './contract/platform';

/**
 * 库存查询请求参数
 */
export interface StockCheckRequest {
  /** 平台类型 */
  platform: Platform;
  /** 商品ID（一手平台对应 goods_id） */
  productId: string;
  /** 可选的商品规格（颜色+尺码） */
  sku?: string;
}

/**
 * 库存查询结果
 */
export interface StockCheckResult {
  /** 平台类型 */
  platform: Platform;
  /** 商品ID */
  productId: string;
  /** 商品名称 */
  productName: string;
  /** 商品货号 */
  productNo: string;
  /** 商品规格 */
  sku?: string;
  /** 是否有货 */
  inStock: boolean;
  /** 价格 */
  price: number;
  /** 价格口径说明（如匿名查询降级后为「游客参考价」） */
  priceNote?: string;
  /** 商品链接 */
  productUrl: string;
  /** 商品主图 */
  productImage: string;
  /** 状态描述信息 */
  message: string;
  /**
   * 一手收藏标记（响应原样透传）
   *
   * `"0"` 或空串表示未收藏；非 0 数字就是 collect_id，可直接用于取消收藏。
   * 接口未返回该字段时为 undefined，调用方应按「未知」处理，不要当成未收藏。
   */
  collectId?: string;
}

// ==================== 一手平台专用类型 ====================

/**
 * 一手商品数据（精简版，仅包含需要的字段）
 */
export interface YishouGoodsData {
  /** 商品ID */
  goods_id: string;
  /** 商品货号 */
  goods_no: string;
  /** 商品名称 */
  goods_name: string;
  /** 供应商 ID（顶层字段，与 provider.provider_id 同源，用于店铺黑名单） */
  supplier_id?: string;
  /** 拿货价 */
  shop_price: string;
  /** 商品缩略图 */
  goods_thumb: string;
  /** 商品状态：1-正常，2-断货（下架看 is_apply_replenishment=4） */
  goods_status: string;
  /** 是否在售：1-在售，0-停售 */
  is_on_sale: string;
  /** 是否缺货：1-缺货，0-有货 */
  is_stockout: string;
  /**
   * 商品可售状态枚举：1-正常，2-断货，3-售罄，4-下架
   *
   * 售罄时 is_stockout / is_on_sale / goods_status 仍与正常商品一致，
   * 只有这个字段能区分，判定有货必须带上它。
   */
  is_apply_replenishment?: string;
  /** 收藏 ID：0-未收藏，非 0-已收藏（登录态下返回） */
  collect_id?: string;
  /** 颜色（可能为空） */
  color: string;
  /** 尺码（可能为空） */
  size: string;
  /** 下架提示信息 */
  remind_off_sale: string;
  /** 价格说明（如"拿货价"） */
  shop_price_note?: string;
  /** 单独购买价 */
  alone_price?: string;
  /** 门市价/零售价（仅登录态返回） */
  shoppe_price?: string;
  /** 划线价（原价，常见为 0.00 表示未设置） */
  old_price?: string;
  /** 可领红包列表（仅登录态返回） */
  coupons?: YishouCoupon[];
  /** 新版满减券列表（仅登录态返回） */
  coupons_new?: YishouCouponNew[];
  /** 登录态检查标记（仅登录态返回） */
  check_status?: string;
  /** 颜色-尺码-SKU 库存树（`get_goods_info_v2` 与加购详情接口结构一致） */
  attribute?: YishouColorAttribute[];
  /** 销量 */
  sales?: string;
  /** 累计销量 */
  sales_total?: string;
  /** 限购数量，-1 表示不限购 */
  restriction_number?: number;
  /** 限购提示文案 */
  restriction_text?: string;
  /** 商品缩略图（大图，无处理参数） */
  main_img?: string;
  /** 商品图集（已带 webp / 压缩处理参数，可直接展示） */
  goods_img?: string[];
  /** 商品视频地址 */
  video_url?: string;
  /** 商品标签，如「配可拆卸狐狸毛球围脖」 */
  goods_tags?: string[];
  /** 商品属性列表，如面料 / 版型 / 季节 */
  prop_list?: YishouGoodsProp[];
  /** 档口（供应商）信息 */
  provider?: YishouProvider;
  /** 发货地文案，如「杭州发货商品」 */
  origin_name?: string;
  /** 拼团文案，如「5件成团，已拼5件」 */
  desc?: string;
  /** 销售文案，如「今日已拼12件」 */
  sale_note?: string;
  /** 发货 / 清仓提醒（登录态才有内容） */
  remind_note?: string;
}

/** 商品属性项（prop_list） */
export interface YishouGoodsProp {
  label?: string;
  value?: string;
  fabric_display?: string;
}

/** 档口信息（provider） */
export interface YishouProvider {
  market_id?: string;
  provider_id?: string;
  provider_name?: string;
  stall_name?: string;
  provider_market?: string;
  provider_image?: string;
  supplier_address?: string;
}

/**
 * 一手红包数据
 */
export interface YishouCoupon {
  /** 红包 ID */
  coupon_id?: string;
  /** 红包类型名称 */
  coupon_type_title?: string;
  /** 红包描述 */
  coupon_title?: string;
}

/**
 * 一手新版满减券数据
 */
export interface YishouCouponNew {
  /** 券 ID */
  coupon_id?: string;
  /** 满减门槛金额 */
  condition_goods_amount?: string;
  /** 减免金额 */
  reduce_amount?: string;
  /** 是否已领取 */
  is_receive?: boolean;
}

/**
 * 一手收藏夹商品数据
 */
export interface YishouCollectionGoodsData {
  /** 商品ID */
  goods_id: string;
  /** 商品货号 */
  goods_no: string;
  /** 商品名称 */
  goods_name: string;
  /** 品牌名称 */
  brand_name: string;
  /** 拿货价 */
  shop_price: string;
  /** 商品缩略图 */
  goods_thumb: string;
  /** 商品主图 */
  goods_img: string;
  /** 商品状态：1-正常，2-断货（下架看 is_apply_replenishment=4） */
  goods_status: string;
  /** 是否在售：1-在售，0-停售 */
  is_on_sale: string;
  /** 是否缺货：1-缺货，0-有货 */
  is_stockout: string;
  /** 是否补货：1-补货中，2-未补货 */
  is_replenish: string;
  /**
   * 商品可售状态枚举：1-正常，2-断货，3-售罄，4-下架
   *
   * 售罄时 is_stockout / is_on_sale / goods_status 仍与正常商品一致，
   * 只有这个字段能区分，判定有货必须带上它。
   */
  is_apply_replenishment?: string;
  /** 收藏ID */
  collect_id?: string;
  /** 市场名称 */
  one_market_name: string;
  /** 7日销量 */
  sales_of_7: number;
  /** 商品视频URL */
  video_url: string;
}

/**
 * 一手 H5 Tab 商品列表数据
 */
export interface YishouTabGoodsData {
  /** 商品ID */
  goods_id: string;
  /** 商品货号 */
  goods_no: string;
  /** 商品名称 */
  goods_name: string;
  /** 去掉店铺/品牌名的商品名称（接口可选返回） */
  goods_name_without_brand_name?: string;
  /** 品牌名称 */
  brand_name: string;
  /** 拿货价 */
  shop_price: string;
  /** 划线价（原价候选，高于拿货价时可算折扣） */
  old_price?: string;
  /** 门市价（原价候选，仅登录态返回） */
  shoppe_price?: string;
  /** 商品缩略图 */
  goods_thumb: string;
  /** 商品主图 */
  goods_img: string;
  /** 商品状态：1-正常，2-断货（下架看 is_apply_replenishment=4） */
  goods_status: string;
  /** 是否在售：1-在售，0-停售 */
  is_on_sale: string;
  /** 是否缺货：1-缺货，0-有货 */
  is_stockout: string;
  /** 是否补货：1-补货中，2-未补货 */
  is_replenish: string;
  /**
   * 商品可售状态枚举：1-正常，2-断货，3-售罄，4-下架
   *
   * 售罄时 is_stockout / is_on_sale / goods_status 仍与正常商品一致，
   * 只有这个字段能区分，判定有货必须带上它。
   */
  is_apply_replenishment?: string;
  /** 收藏 ID：0-未收藏，非 0-已收藏（登录态下返回） */
  collect_id?: string;
  /** 商品货号 */
  goods_kh: string;
  /** 市场ID */
  market_id: string;
  /** 一级市场ID */
  market_one_id: string;
  /** 市场名称 */
  one_market_name: string;
  /** 供应商标识 */
  supply_id: string;
  /** 7日销量 */
  sales_of_7: number;
  /** 总销量 */
  sales: number;
  /** 商品视频URL */
  video_url: string;
  /** 商品类型 */
  goods_type: string;
  /** 是否新品 */
  is_new: string;
  /** 是否24H发货 */
  is_shipping_in_24h: string;
  /** 首次销售时间 */
  first_sale_period: string;
  /** 首次销售时间格式化 */
  format_first_sale_time: string;
}

/**
 * 收藏夹商品库存查询结果
 */
export interface CollectionStockResult {
  /** 平台类型 */
  platform: Platform;
  /** 商品ID */
  productId: string;
  /** 商品名称 */
  productName: string;
  /** 去掉店铺/品牌名的商品名称，用于卡片展示 */
  productNameWithoutBrand?: string;
  /** 品牌名称（多数情况下就是店铺名） */
  brandName: string;
  /** 商品货号 */
  productNo: string;
  /** 是否有货 */
  inStock: boolean;
  /** 价格（拿货价） */
  price: number;
  /** 原价（划线价 old_price / 门市价 shoppe_price，高于现价时可用） */
  originalPrice?: number;
  /** 商品链接 */
  productUrl: string;
  /** 商品主图 */
  productImage: string;
  /** 市场名称 */
  marketName: string;
  /** 供应商标识（一手 supply_id，用于店铺黑名单过滤） */
  supplyId?: string;
  /** 7日销量 */
  salesOf7: number;
  /** 一手：首次销售期号（接口 first_sale_period），用于分析列表排序 */
  firstSalePeriod?: string;
  /** 一手：上新时间文案，如「7天前上新」 */
  firstSaleText?: string;
  /** 一手：是否新品标记 */
  isNew?: boolean;
  /** 状态描述信息 */
  message: string;
  /** 收藏ID */
  collectId: string;
}

/**
 * 收藏夹库存查询总结果
 */
export interface CollectionStockCheckResult {
  /** 有货商品列表 */
  inStockItems: CollectionStockResult[];
  /** 无货商品列表 */
  outOfStockItems: CollectionStockResult[];
  /** 本页数量（收藏夹接口不返回总数） */
  total: number;
  /** 有货数量 */
  inStockCount: number;
  /** 无货数量 */
  outOfStockCount: number;
}

/**
 * 添加到收藏夹的结果
 *
 * 一手只在成功时返回 collect_id（收藏条目 ID），后续移除收藏要用它。
 */
export interface AddToCollectionResult {
  /** 一手收藏条目 ID */
  collectId: string;
}

// ==================== SKU 相关类型 ====================

/**
 * 一手 SKU 项数据（单个尺码）
 */
export interface YishouSkuItem {
  /** 尺码名称 */
  size: string;
  /** SKU ID */
  sku: string;
  /** 库存数量（`get_goods_info_v2` 返回数字，加购详情接口返回字符串） */
  stock: string | number;
  /** 可售库存（同上，两种接口类型不一致） */
  sale_stock: string | number;
  /** 排序 */
  sort: string;
  /** SKU 标签 */
  sku_tag: string;
  /** 是否显示库存 */
  is_show_stock: string;
  /** 是否现货 */
  is_stock_now: string;
}

/**
 * 一手颜色属性数据（包含多个尺码）
 */
export interface YishouColorAttribute {
  /** 颜色名称 */
  color: string;
  /** 颜色ID */
  color_id: string;
  /** 颜色卡图片 */
  color_card: string;
  /** 颜色缩略图 */
  card_thumb: string;
  /** 是否推荐 */
  is_recommend: string;
  /** 该颜色下的所有尺码 SKU */
  item: YishouSkuItem[];
}


/**
 * 通用 SKU 信息（转换后）
 */
export interface SkuInfo {
  /** SKU ID */
  skuId: string;
  /** 颜色 */
  color: string;
  /** 颜色ID */
  colorId: string;
  /** 尺码 */
  size: string;
  /** 库存数量 */
  stock: number;
  /** 可售库存 */
  saleStock: number;
  /** 是否有货 */
  inStock: boolean;
  /** 颜色缩略图 */
  colorImage: string;
}

/**
 * 商品 SKU 查询结果
 */
export interface ProductSkuResult {
  /** 平台类型 */
  platform: Platform;
  /** 商品ID */
  productId: string;
  /** 商品名称 */
  productName: string;
  /** 商品货号 */
  productNo: string;
  /** 价格 */
  price: number;
  /**
   * 原价（划线价 / 门市价）
   *
   * 取 `old_price`（划线价）优先，其次是 `shoppe_price`（门市价，仅登录态返回）；
   * 都为空或不高于现价时不下发，前端据此判断是否展示折扣。
   */
  originalPrice?: number;
  /** 价格口径说明（匿名查询时为「游客参考价」） */
  priceNote?: string;
  /** 商品主图 */
  productImage: string;
  /** 商品链接 */
  productUrl: string;
  /** 商品图集（去重、去空后，主图兜底；每项为可直接访问的图片 URL） */
  images: string[];
  /** 商品视频地址 */
  videoUrl?: string;
  /** 商品标签 */
  tags: string[];
  /** 商品属性列表（面料 / 版型 / 季节等） */
  props: Array<{ label: string; value: string }>;
  /** 档口信息 */
  provider?: {
    /** 供应商 ID（一手 supplyId / supplier_id，用于店铺黑名单） */
    supplyId: string;
    name: string;
    market: string;
    address: string;
    image: string;
  };
  /** 发货地文案 */
  originName?: string;
  /** 拼团 / 销售文案 */
  saleNote?: string;
  /** 发货 / 清仓提醒 */
  remindNote?: string;
  /** 可领红包（平台/档口/专场），仅登录态返回 */
  coupons: CouponInfo[];
  /** 新版满减券（满 threshold 减 reduce），仅登录态返回 */
  couponsNew: CouponNewInfo[];
  /**
   * 商品级可售状态（商品级权威判定：缺货/停售/下架任一成立即 false）。
   * 与 inStockSkuCount 的区别：后者只看规格 sale_stock，可能把停售但有残留库存的商品误判为可下单。
   */
  inStock: boolean;
  /** 商品级状态文案（如「商品已停售」「商品已下架」） */
  stockMessage: string;
  /** 销量 */
  sales: number;
  /** 可用颜色列表 */
  colors: string[];
  /** 可用尺码列表 */
  sizes: string[];
  /** 所有 SKU 列表 */
  skuList: SkuInfo[];
  /** 有货 SKU 数量 */
  inStockSkuCount: number;
  /** 总 SKU 数量 */
  totalSkuCount: number;
  /** 限购数量，-1表示不限购 */
  restrictionNumber: number;
  /**
   * 一手收藏标记（`get_goods_info_v2` 原样透传）
   *
   * `"0"` 表示未收藏，非 0 数字是 collect_id；匿名请求恒为 `"0"`。
   */
  collectId?: string;
}

// ==================== 价格相关类型 ====================

/**
 * 归一化后的红包信息
 */
export interface CouponInfo {
  /** 红包 ID */
  couponId: string;
  /** 红包类型名称 */
  typeTitle: string;
  /** 红包描述 */
  title: string;
}

/**
 * 归一化后的满减券信息
 */
export interface CouponNewInfo {
  /** 券 ID */
  couponId: string;
  /** 满减门槛金额 */
  threshold: number;
  /** 减免金额 */
  reduce: number;
}

/**
 * 商品价格快照
 */
export interface PriceSnapshot {
  /** 平台类型 */
  platform: Platform;
  /** 商品 ID */
  productId: string;
  /** 商品名称 */
  productName: string;
  /** 商品货号 */
  productNo: string;
  /** 商品主图 */
  productImage: string;
  /** 商品链接 */
  productUrl: string;
  /** 拿货价（登录态 shop_price） */
  shopPrice: number;
  /** 价格说明 */
  shopPriceNote?: string;
  /** 单独购买价 */
  alonePrice?: number;
  /** 门市价/零售价（仅登录态返回） */
  shoppePrice?: number;
  /** 登录态是否有效（由 coupons_new / check_status 判断） */
  authState: 'logged_in' | 'guest';
  /**
   * 商品级是否有货
   *
   * 与价格同属一次详情响应（is_stockout / is_on_sale / goods_status），
   * 价格到点自动下单前先用它挡一层：无货时连查规格、加购都不必发。
   */
  inStock?: boolean;
  /** 库存状态文案，无货时说明原因（缺货 / 已下架 / 已停售） */
  stockMessage?: string;
  /** 红包列表 */
  coupons: CouponInfo[];
  /** 满减券列表 */
  couponsNew: CouponNewInfo[];
  /** 采集时间（毫秒时间戳） */
  capturedAt: number;
}

// ==================== 错误类型 ====================

/**
 * 库存查询错误类型
 */
export enum StockCheckErrorType {
  /** 平台不支持 */
  PLATFORM_NOT_SUPPORTED = 'PLATFORM_NOT_SUPPORTED',
  /** 商品不存在 */
  PRODUCT_NOT_FOUND = 'PRODUCT_NOT_FOUND',
  /** 网络请求失败 */
  NETWORK_ERROR = 'NETWORK_ERROR',
  /** API 响应错误 */
  API_ERROR = 'API_ERROR',
  /** 登录态缺失或已失效 */
  AUTH_REQUIRED = 'AUTH_REQUIRED',
  /** 请求排队超时（全局请求闸门） */
  REQUEST_GATE_TIMEOUT = 'REQUEST_GATE_TIMEOUT',
  /** 未知错误 */
  UNKNOWN_ERROR = 'UNKNOWN_ERROR',
}

// ==================== 下单相关类型 ====================

/**
 * 一手收货地址
 */
export interface YishouAddress {
  /** 地址 ID（下单必须原样回传） */
  addressId: string;
  /** 收件人 */
  consignee: string;
  /** 省 ID（数字，不是名称） */
  province: string;
  /** 市 ID */
  city: string;
  /** 区 ID */
  district: string;
  /** 详细地址 */
  address: string;
  /** 手机号 */
  mobile: string;
  /** 地区文案：浙江省 金华市 东阳市 */
  area: string;
}

/**
 * 结算意图里的一行规格（编排层 → 适配器）
 *
 * 编排层只表达「要买哪个 SKU、几件」，不关心 selected 长什么样：
 * 加购 / 算折 / 结算 / 建单四个接口的 selected 结构各不相同，全部由适配器内部构造。
 */
export interface CheckoutLine {
  /** SKU ID */
  sku: string;
  /** 件数 */
  num: number;
}

/** 批量结算中的一个商品：要加购的规格与件数 */
export interface BatchCheckoutEntry {
  /** 商品 ID（goods_id） */
  goodsId: string;
  /** 商品货号（goods_no） */
  goodsNo: string;
  /** 选中的规格与件数 */
  lines: CheckoutLine[];
}

/** 结算确认后的一行明细（适配器 → 编排层） */
export interface CheckoutSettledItem {
  /** SKU ID */
  sku: string;
  /** 一手实际认可的可买件数（库存不足时可能小于配置件数） */
  num: number;
}

/**
 * 结算就绪结果（prepareCheckout 产物）
 *
 * 适配器内部走完「加购 → 购物车明细 → 算折 → 结算确认」，把业务结论交回编排层。
 * `protocol` 是不透明的协议上下文（recIds / cart_id / selected_express / 埋点 ID 等），
 * 编排层原样回传给 createOrder / discardCheckout，绝不解读——保证协议细节不泄漏到业务层。
 */
export interface CheckoutReady {
  /** 结算确认的实际明细（已按一手认可件数） */
  items: CheckoutSettledItem[];
  /** 实际可买总件数 */
  num: number;
  /** 商品金额（结算的 price_tolal） */
  goodsAmount?: number;
  /** 运费 */
  shippingFee?: number;
  /** 该账号可用的支付方式（结算返回的 pay_tool[]） */
  payTools: string[];
  /** 结算认可的收货地址 */
  address: YishouAddress;
  /** 不透明协议上下文 */
  protocol: unknown;
  /**
   * 本次结算实际认可的商品 ID 列表（多商品合并结算时用于识别实际进入订单的商品）
   *
   * 单商品结算可不传；批量结算时服务端会静默丢弃无货商品，
   * 调用方据此只把真正进入订单的商品记为已下单。
   */
  settledGoods?: string[];
}

/**
 * 创建订单返回
 */
export interface YishouCreateOrderData {
  /** 订单号 */
  orderSn: string;
  /** 支付状态：wait_pay / already */
  payStatus: string;
  /** 订单金额（create_order_v4 直接返回 order_amount） */
  orderAmount?: number;
  /** 支付方式 */
  payTool?: string;
  /** 支付参数：服务端实际下发的是小程序跳转参数（userName + path），不是 App 的 prepay 五元组 */
  payParams?: Record<string, unknown>;
}

// ==================== 订单列表 ====================

/** 订单里的一件商品 */
export interface OrderGoodsItem {
  /** 商品 ID */
  goodsId: string;
  /** 商品货号（详情页按它跳转） */
  goodsNo: string;
  /** 商品名称 */
  goodsName: string;
  /** 商品主图 */
  goodsImage: string;
  /** 规格文案：粉色 M ×1 / 灰色 均码 ×2 */
  specText: string;
  /**
   * SKU 维度键（`颜色|尺码`，不含件数），用于合并订单预检判断「同款同规格」。
   * 一手没给规格时为空数组。
   */
  specKeys: string[];
  /** 拿货价单价 */
  price: number;
  /** 件数 */
  num: number;
  /** 商品状态（一手原值：1 正常 / 2 已下架 等） */
  goodsStatus: string;
}

/** 订单列表项 */
export interface OrderListItem {
  /** 订单号 */
  orderSn: string;
  /** 状态码（一手原值，会变，只用于展示兜底） */
  status: string;
  /** 状态文案：待付款 / 待发货 / 待收货 / 交易关闭 ... */
  statusName: string;
  /** 下单时间，一手原始格式：2026-11-12 02:18:32 */
  addTime: string;
  /** 订单总额（含运费） */
  orderAmount?: number;
  /** 商品金额（不含运费） */
  goodsAmount?: number;
  /** 运费 */
  shippingFee?: number;
  /** 总件数 */
  totalNum: number;
  /** 支付方式码（一手原值） */
  payTool: string;
  /** 待付款的支付截止时间（毫秒时间戳） */
  cancelExpireAt?: number;
  /** 订单提示文案，如「交易关闭」 */
  message: string;
  /** 商品明细 */
  items: OrderGoodsItem[];
}

/**
 * 订单列表 tab（一手 `order_status` 的 5 个合法值）
 *
 * 传空串或非法值不会报错，服务端会静默回退成 `all`，
 * 因此调用方仍然要自己收敛一次，避免「以为筛了、其实没筛」。
 */
export type OrderStatusTab = 'all' | 'wait_pay' | 'wait_shipping' | 'wait_comfirm' | 'finish';

/** 订单列表查询结果 */
export interface OrderListResult {
  /** 订单（一手按时间倒序返回） */
  items: OrderListItem[];
  /** 当前页码，从 1 开始（一手用记录偏移量 offset，适配器内部按 pagesize 换算） */
  page: number;
  /** 本次请求的每页条数（一手上限 10） */
  pageSize: number;
  /** 本次筛选的 tab */
  status: OrderStatusTab;
  /** 是否可能还有下一页：本页满页即认为有 */
  hasMore: boolean;
}

// ==================== 订单详情 ====================

/** 订单收货信息 */
export interface OrderDetailAddress {
  /** 收件人 */
  consignee: string;
  /** 联系手机号 */
  mobile: string;
  /** 完整地址（一手给的是单行字符串，没有省市区拆分字段） */
  address: string;
}

/** 订单优惠明细（一手 derate_list：红包 / 满减 / 单件折扣等） */
export interface OrderDetailDiscount {
  /** 优惠名称，如「红包抵扣」 */
  title: string;
  /** 一手原样文案，如「-¥5.00」 */
  desc: string;
}

/**
 * 订单详情里的商品
 *
 * 在列表字段基础上补两个详情专有字段：实付单价（优惠摊到单价后的值）、已发件数。
 * 详情接口的 goods 里没有规格 attribute/selected，specText 通常为空串。
 */
export interface OrderDetailGoods extends OrderGoodsItem {
  /** 实付单价（一手 shop_price_real；原价见 price） */
  realPrice?: number;
  /** 已发货件数 */
  shippedNum: number;
  /** 供应商发货地，如「杭州发货商品」 */
  originName: string;
}

/**
 * 运费明细
 *
 * 一手把「预付 / 实际 / 实付 / 多退」拆成四个字段，页面要分开展示：
 * 预付按预估重量收，实际按称重结算，差额多退少不补。
 */
export interface OrderDetailShipping {
  /** 预付运费（一手 shipping_fee） */
  prepaidFee?: number;
  /** 实付运费（一手 paid_shipping_fee，缺省回落到预付） */
  paidFee?: number;
  /** 按实际重量结算的运费（一手 real_shipping_fee） */
  realFee?: number;
  /** 多退运费（一手 refund_shipping_fee） */
  refundFee?: number;
  /** 总重量（kg） */
  weight?: number;
  /** 计费说明，如「预付运费按预估重量计费，多退少不补」 */
  tips: string;
  /** 是否包邮 */
  freeShipping: boolean;
}

/** 快递包裹（一手 parcel[]，一单可能拆成多个包裹、多个单号） */
export interface OrderDetailParcel {
  /** 快递单号 */
  trackingNo: string;
  /** 快递公司名称，如「圆通」 */
  company: string;
  /** 快递公司编码，如「yuantong」 */
  companyCode: string;
  /** 快递公司客服电话，如「95554」 */
  phone: string;
  /** 发货时间，一手原始格式 */
  shippingTime: string;
  /** 发货地，如「杭州发货」 */
  originName: string;
  /** 本包裹件数 */
  buyNum: number;
  /** 订单总件数 */
  totalNum: number;
  /** 本包裹运费 */
  fee?: number;
  /** 包裹重量（kg） */
  weight?: number;
  /** 是否已签收 */
  completed: boolean;
}

/** 发货进度（一手 shipping_info） */
export interface OrderShippingProgress {
  /** 购买件数 */
  buyNum: number;
  /** 已发件数 */
  shippedNum: number;
  /** 已签收件数 */
  signedNum: number;
  /** 缺货件数 */
  stockoutNum: number;
}

/** 订单详情（详情页数据源，来自 order/get_order_detail_v2） */
export interface OrderDetail {
  /** 订单号 */
  orderSn: string;
  /** 状态码（一手原值） */
  status: string;
  /** 状态文案，如「已发货」 */
  statusName: string;
  /** 下单时间，一手原始格式：2026-11-17 23:13:53 */
  addTime: string;
  /** 支付方式明细（一手是多行文本，如「支付宝支付 19.43\n红包抵扣 5」） */
  payWay: string;
  /** 待付款的支付截止时间（毫秒时间戳） */
  cancelExpireAt?: number;
  /** 商品金额（不含运费） */
  goodsAmount?: number;
  /** 实付运费 */
  shippingFee?: number;
  /** 订单实付总额 */
  orderAmount?: number;
  /** 买家备注 */
  note: string;
  /** 发货选项，如「发货选项：全部囤货」 */
  deliveryOptionName: string;
  /** 收货信息 */
  address: OrderDetailAddress;
  /** 商品明细（已按供应商分组拍平） */
  items: OrderDetailGoods[];
  /** 优惠明细 */
  discounts: OrderDetailDiscount[];
  /** 优惠合计（红包 + 满减 + 单件 + 返利） */
  discountTotal?: number;
  /** 运费明细 */
  shipping: OrderDetailShipping;
  /** 已发货包裹（未发货为空数组） */
  parcels: OrderDetailParcel[];
  /** 发货进度（未发货时可能缺失） */
  progress?: OrderShippingProgress;
}

// ==================== 待支付订单续期 ====================

/**
 * 待支付订单续期确认结果（抓包 1.1 `confirm_wait_pay_order`）
 *
 * 编排层只消费 remainingSeconds / payTools / hasExpress 这几个判定字段，
 * 其余协议细节封在 protocol 不透明句柄里，原样回传 reloadWaitPayOrder。
 */
export interface WaitPayConfirmData {
  /** 订单号 */
  orderSn: string;
  /** 支付截止时间戳（毫秒，由 cancel_expire 秒级换算） */
  cancelExpireAt?: number;
  /** 服务端当前时间（秒级），与 cancel_expire 同源，避免本地时钟偏差 */
  currentTimestamp?: number;
  /**
   * 剩余可支付秒数（服务端时钟口径：cancel_expire - current_timestamp）。
   * 编排层用它复判是否进入续期窗口；缺失时回落到本地时钟。
   */
  remainingSeconds?: number;
  /** 该订单可用的支付方式（一手原值，如 ["1","4"]） */
  payTools: string[];
  /** 是否解析到默认快递；为空时不能续期（避免发空参数锁单） */
  hasExpress: boolean;
  /** 是否解析到默认地址；为空时不能续期 */
  hasAddress: boolean;
  /** 不透明协议上下文，原样回传 reloadWaitPayOrder */
  protocol: unknown;
}

/**
 * 重新提交待支付订单的结果（抓包 1.4 `reload_wait_pay_order`）
 */
export interface RenewOrderResult {
  /** 订单号（应与原单一致） */
  orderSn: string;
  /** 支付状态：wait_pay / already ... */
  payStatus: string;
  /** 订单金额 */
  orderAmount?: number;
  /** 续期后的支付截止时间戳（毫秒），响应未带时为 undefined */
  cancelExpireAt?: number;
  /** 真正的支付方式（current_pay_tool，不是内部渠道码 pay_tool） */
  payTool?: string;
  /**
   * 订单已不再是待支付（已付款 / 已关闭）：编排层据此把该单标记结束，不再续期。
   */
  finished: boolean;
}

/**
 * 自动下单配置
 */
export interface AutoOrderConfig {
  /** 是否启用自动下单 */
  enabled: boolean;
  /** 购买件数，默认 1 */
  num?: number;
  /** 收货地址 ID，不传则使用账号默认地址 */
  addressId?: string;
  /** 支付方式：1 支付宝 / 4 微信（只影响返回的支付参数，支付仍需人工完成） */
  payTool?: '1' | '4';
  /** 指定 SKU，不传则自动挑第一个有货规格 */
  sku?: string;
  /**
   * 是否要求累计买够 num 件才结束任务，默认 false。
   *
   * 关闭：下一单成功即结束（历史行为）。
   * 开启：每轮按「剩余件数 = num - 已买件数」下单，累计买够 num 件才结束。
   */
  requireFullNum?: boolean;
}

/**
 * 自动下单的一行明细
 *
 * 同一个商品可以跨规格合并成一单：按库存循环分配件数，
 * 例如用户设 5 件、规格库存 [3,3] 时，这一单会有两条明细 3 件 + 2 件。
 */
export interface AutoOrderItem {
  /** SKU ID */
  sku: string;
  /** 规格文案：蓝色 / L */
  skuLabel: string;
  /** 该规格的件数 */
  num: number;
}

/**
 * 自动下单阶段
 */
export type AutoOrderStage = 'address' | 'sku' | 'cart' | 'confirm' | 'create' | 'done';

/**
 * 自动下单结果
 */
export interface AutoOrderResult {
  /** 是否下单成功 */
  success: boolean;
  /** 失败（或成功）所处阶段 */
  stage: AutoOrderStage;
  /** 可重试：无货、被抢完等，下一轮继续监控 */
  retryable?: boolean;
  /** 结果未知：请求中断，订单可能已生成，必须人工核对，不能自动重试 */
  uncertain?: boolean;
  /** 说明信息 / 错误原因 */
  message?: string;
  /** 订单号 */
  orderSn?: string;
  /** 订单金额 */
  orderAmount?: number;
  /** 支付方式 */
  payTool?: string;
  /** 实际下单的 SKU（多规格合单时为第一行） */
  sku?: string;
  /** SKU 文案：蓝色 / M（多规格时用「、」连接） */
  skuLabel?: string;
  /** 下单明细（多规格合单时有多行，num 为各规格件数之和） */
  items?: AutoOrderItem[];
  /** 购买件数（实际下单件数，库存不足时可能小于配置件数） */
  num?: number;
  /** 用户配置的购买件数 */
  requestedNum?: number;
  /** 库存不足，已按实际可买件数下单 */
  numReduced?: boolean;
  /** 支付截止时间（毫秒时间戳） */
  expireAt?: number;
  /**
   * 建单失败后的冷却时长（毫秒）
   *
   * 一手对任何一次 create 失败都会写「订单支付中」临时锁，几分钟内同商品无法再下单，
   * 这段冷却期内只检测、不重复建单，避免撞锁后被判成服务端错误。
   */
  cooldownMs?: number;
}

/**
 * 店铺详情（一手 get_supply_main_info + supplier_detail_by_supplier_id 合并）
 */
export interface ShopDetail {
  /** 平台类型 */
  platform: Platform;
  /** 供应商标识（supply_id） */
  supplyId: string;
  /** 店铺名称 */
  name: string;
  /** 档口名（stall_name，部分店铺与 name 不同） */
  stallName: string;
  /** 所在市场，如「十三行（1~3楼）」 */
  market: string;
  /** 店铺图标 */
  image: string;
  /** 地址，如「广州-十三行（1~3楼）」 */
  address: string;
  /** 粉丝数 */
  fans: number;
  /** 综合评分（dsr_total，如 4.7） */
  dsrTotal: number;
  /** 入驻时间（YYYY-MM-DD） */
  joinedAt?: string;
  /** 店铺简介 */
  remark?: string;
  /** 是否实力商家 */
  isStrength: boolean;
  /** 直播预告文案，如「11月30日19:30开播」 */
  liveTitle?: string;
  /** 店铺标签（「严选品牌」等） */
  tags: string[];
  /** 评价标签与选择数，如「版型好 973」 */
  appraiseTags: Array<{ name: string; count: number }>;
  /** 累计评价数 */
  appraiseNum: number;
  /** 商品总数（来自商品列表接口 totals） */
  goodsTotal: number;
  /** 商品总页数 */
  goodsPageTotal: number;
  /** 商品列表（第一页） */
  goods: CollectionStockResult[];
}

/**
 * 券的领取时段状态（按拉取时刻判断）
 *
 * - active：领取中（当前时间在 pick_start_time ~ pick_end_time 内）
 * - upcoming：还没到领取时间
 * - ended：领取已结束
 * - unknown：上游没给时间，无法判断
 */
export type CouponState = 'active' | 'upcoming' | 'ended' | 'unknown'

/**
 * 优惠券档位（来自活动模板 template_marketing 与发放计划 redPacketList）
 *
 * 同一场活动下满 200 减 35 / 满 400 减 120 / 满 800 减 400 共用同一个
 * coupon_id，但档位不同，因此列表按「券 ID + 门槛 + 减免」逐条展示；
 * 券 ID 每天随活动变化（redPacketList 里是一天一张的发放计划），前端不再写死。
 */
export interface CouponListItem {
  /** 券 ID（监控任务真正使用的 coupon_id） */
  couponId: string;
  /** 使用门槛（condition_goods_amount，0 表示无门槛） */
  threshold: number;
  /** 减免金额（reduce_amount） */
  reduce: number;
  /** 展示名，如「满800减400」 */
  label: string;
  /** 领取开始 / 结束时间（毫秒时间戳，缺失为 undefined） */
  pickStartAt?: number;
  pickEndAt?: number;
  /** 已领数量 / 总量 */
  pickedNumber?: number;
  pickMax?: number;
  /** 上游状态码（1 正常，2 可能为已领完；仅展示，不做过滤） */
  status?: string;
  /** 按拉取时刻判断的领取时段状态 */
  state: CouponState;
}

/** 优惠券档位列表（按活动模板 + 发放计划合并） */
export interface CouponListResult {
  /** 平台类型 */
  platform: Platform;
  /** 使用的活动模板 ID */
  templateId: string;
  /** 拉取时间（毫秒时间戳） */
  fetchedAt: number;
  /** 判断时段状态所用的「当前时间」（毫秒，服务端时钟） */
  now: number;
  /** 领取中的券 ID（页面据此默认选中，空数组表示当前不在领券时间） */
  activeCouponIds: string[];
  /** 券档位列表：领取中 → 即将开始 → 已结束，同状态按门槛升序 */
  coupons: CouponListItem[];
}

/** 活动模板里的一个分类 Tab */
export interface TemplateTabItem {
  /** Tab ID（创建 Tab 监控用） */
  tabId: string;
  /** Tab 名称（如「羽绒服」） */
  tabName: string;
}

/**
 * 活动模板 Tab 列表（POST /template/getNewTemplateH5 的 data.tabList）
 *
 * 同一个活动模板既返回券档位也返回分类 Tab；Tab ID 会随活动调整，
 * 创建 Tab 监控前按 templateId 实时拉取，不再写死。
 */
export interface TemplateTabListResult {
  /** 平台类型 */
  platform: Platform;
  /** 使用的活动模板 ID */
  templateId: string;
  /** 拉取时间（毫秒时间戳） */
  fetchedAt: number;
  /** 模板下的分类 Tab 列表 */
  tabs: TemplateTabItem[];
}

/** 店铺商品列表分页结果 */
export interface ShopGoodsPage {
  /** 平台类型 */
  platform: Platform;
  /** 供应商标识 */
  supplyId: string;
  /** 当前页码（从 1 开始） */
  page: number;
  /** 总页数 */
  pageTotal: number;
  /** 商品总数 */
  total: number;
  /** 当前页商品 */
  goods: CollectionStockResult[];
}

/**
 * 关键词搜索结果中的商品
 *
 * 带登录态时 shop_price 为拿货价；登录态缺失时接口隐藏价格（"??.??"），
 * price 为空时前端应给兜底文案，而不是展示 0 或占位数字。
 */
export interface KeywordSearchItem {
  /** 商品 ID（goods_id） */
  productId: string;
  /** 商品货号（goods_no），用于跳站内详情页 */
  productNo: string;
  name: string;
  image: string;
  brandName: string;
  categoryName: string;
  /** 登录态缺失 / 价格被隐藏时为 undefined */
  price?: number;
  sales?: number;
  productUrl: string;
  onSale: boolean;
}

/** 关键词搜索结果（一页，默认 40 条） */
export interface KeywordSearchResult {
  keyword: string;
  items: KeywordSearchItem[];
  /** 当前页码，从 1 开始 */
  page: number;
  /** 总页数（page_total） */
  pageTotal: number;
  /** 总商品数（totals） */
  totals: number;
}

/**
 * 库存查询错误
 */
export class StockCheckError extends Error {
  public override readonly cause?: unknown;
  
  constructor(
    public readonly type: StockCheckErrorType,
    message: string,
    cause?: unknown
  ) {
    super(message);
    this.name = 'StockCheckError';
    this.cause = cause;
  }
}
