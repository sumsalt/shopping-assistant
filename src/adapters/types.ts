/**
 * 平台适配器 - 类型定义
 */

import type {
  Platform,
  StockCheckResult,
  CollectionStockCheckResult,
  ProductSkuResult,
  PriceSnapshot,
  OrderListResult,
  OrderStatusTab,
  OrderDetail,
  RenewOrderResult,
  WaitPayConfirmData,
  KeywordSearchResult,
  TemplateTabListResult,
  AddToCollectionResult,
  ShopDetail,
  ShopGoodsPage,
  CouponListResult,
} from '../types';
import type { GateFlow } from '../utils/request-gate';

/**
 * 平台适配器接口
 * 所有平台适配器必须实现此接口
 */
export interface PlatformAdapter {
  /** 平台标识 */
  readonly platform: Platform;

  /**
   * 查询商品库存状态
   * @param productId 商品ID
   * @param sku 可选的商品规格（颜色+尺码）
   * @returns 库存查询结果
   */
  checkStock(productId: string, sku?: string, flow?: GateFlow): Promise<StockCheckResult>;

  /**
   * 查询收藏夹内商品的库存状态
   * @param page 页码，默认为1
   * @param pageSize 每页数量，默认为20
   * @returns 收藏夹库存查询结果
   */
  checkCollectionStock(page?: number, pageSize?: number, flow?: GateFlow): Promise<CollectionStockCheckResult>;

  /**
   * 获取商品的所有 SKU 信息
   * @param productNo 商品货号
   * @returns 商品 SKU 查询结果
   */
  getProductSkus(productId: string, flow?: GateFlow): Promise<ProductSkuResult>;

  /**
   * 获取商品价格快照（必须携带登录态）
   * @param productId 商品ID
   * @returns 价格快照
   */
  getPriceInfo(productId: string): Promise<PriceSnapshot>;

  /**
   * 把商品加入收藏夹（必须携带登录态）
   *
   * @param productNo 商品货号
   *
   * 不是所有平台都支持：未实现时调用方应提示「当前平台不支持收藏」。
   * 已收藏时服务端会返回业务错误（一手文案「该商品已收藏」），由调用方原样提示。
   */
  addCollection?(productNo: string): Promise<AddToCollectionResult>;

  /**
   * 从收藏夹移除商品（必须携带登录态）
   *
   * @param productNo 商品货号（一手 del 接口按 goods_no + collect_id 定位）
   * @param collectId 收藏条目 ID（详情页/列表的 collect_id）
   * @param productId 商品 ID（一手抓包同时带 goods_id，有则带上对齐真机）
   *
   * 未实现时调用方应提示「当前平台不支持」。商品已不在收藏夹时一手会返回业务错误，
   * 由调用方决定是否当成幂等成功处理。
   */
  removeCollection?(productNo: string, collectId: string, productId?: string): Promise<void>;

  /**
   * 查询订单列表（必须携带登录态）
   *
   * @param page 页码，从 1 开始
   * @param pageSize 每页数量
   * @param status 订单状态 tab，不传按「全部」
   *
   * 不是所有平台都有订单能力：未实现时调用方应提示「当前平台不支持」。
   */
  getOrderList?(page?: number, pageSize?: number, status?: OrderStatusTab): Promise<OrderListResult>;

  /**
   * 查询单笔订单详情（完整字段，必须携带登录态）
   *
   * 比列表多出：收货地址、优惠明细、运费拆分（预付/实付/实际/多退）、包裹与运单号。
   * 不是所有平台都支持；未实现时调用方应提示「当前平台不支持订单详情」。
   */
  getOrderDetailFull?(orderSn: string): Promise<OrderDetail>;

  /**
   * 查询店铺详情（资料 + 第一页商品；匿名可用，登录态价格为拿货价）
   *
   * 不是所有平台都支持；未实现时调用方应提示「当前平台不支持店铺详情」。
   */
  getShopDetail?(supplyId: string, page?: number, pageSize?: number): Promise<ShopDetail>;

  /** 查询店铺商品列表（单页，用于详情页翻页 / 加载更多） */
  getShopGoods?(supplyId: string, page?: number, pageSize?: number): Promise<ShopGoodsPage>;

  /**
   * 查询优惠券档位列表（活动模板）
   *
   * 券 ID 每天变化，创建优惠券监控前用它实时拉取；匿名可用。
   * 未实现时调用方应提示「当前平台不支持优惠券列表」。
   */
  getCouponList?(templateId?: string): Promise<CouponListResult>;

  /**
   * 查询活动模板分类 Tab 列表（Tab 监控用）
   *
   * 与优惠券同源（/template/getNewTemplateH5 的 data.tabList），匿名可用。
   * 未实现时调用方应提示「当前平台不支持活动模板 Tab 列表」。
   */
  getTemplateTabList?(templateId?: string): Promise<TemplateTabListResult>;

  /**
   * 关键词搜索商品（匿名可用；不是所有平台都支持）
   *
   * 未实现时调用方应提示「当前平台不支持」，不要混进必须的库存查询能力。
   */
  searchByKeyword?(keyword: string, page?: number): Promise<KeywordSearchResult>;
}

/**
 * 待支付订单续期能力（独立于自动下单）
 *
 * 单独定义、单独做能力检测，不塞进 AutoOrderAdapter：
 * 自动下单的契约测试里 mock 的 adapter 只有下单那几个方法，混在一起会让
 * 所有自动下单测试失去能力；而且续期是「查订单 + 重新提交支付」，语义与建单不同。
 */
export interface RenewOrderAdapter {
  /** 翻页扫待支付订单（登录态，每页上限 10） */
  getOrderList(page?: number, pageSize?: number, status?: OrderStatusTab): Promise<OrderListResult>;
  /** 抓包 1.1：取重新结算上下文与服务端剩余时长 */
  confirmWaitPayOrder(orderSn: string): Promise<WaitPayConfirmData>;
  /** 抓包 1.4：重新提交支付单刷新有效期 */
  reloadWaitPayOrder(protocol: unknown): Promise<RenewOrderResult>;
  /** 续期后回查支付截止时间（可选，用于确认有效期确实后移） */
  getOrderDetail?(orderSn: string): Promise<{ expireAt?: number; orderAmount?: number }>;
}

/**
 * 平台适配器配置
 *
 * 定义在共享契约层，这里 re-export，保持既有 import 不变。
 */
export type { AdapterConfig } from '../contract/platform';
