/**
 * 一手接口端点表
 *
 * 所有 URL 收敛到这里，适配器与下单 API 只引用常量，
 * 避免 URL 散落在多个方法里、改域名时到处搜。
 */

const BASE = 'https://api.yishouapp.com';

/** 商品详情（按 goods_id 查，库存 / 价格都用它） */
export const GOODS_INFO = `${BASE}/goods/get_goods_info_v2`;

/** 收藏夹商品列表 */
export const COLLECTION_LIST = `${BASE}/users/get_goods_collection_list`;

/**
 * 添加到收藏夹（iOS 原生 / Android H5 同一端点）
 *
 * 抓包：iOS form 编码 `app_code=0&goods_no=xxx`；Android H5 用 JSON
 * `{version_name,goods_no,goods_id,collect_id:"0",token,uid}`。
 * 服务端两种都认，这里按 iOS 的 form 形态发（最少参数），响应回 collect_id。
 * 重复添加会返回业务错误「该商品已收藏」。
 */
export const ADD_COLLECTION = `${BASE}/users/add_goods_collection`;

/** 从收藏夹移除（按 collect_id + goods_no） */
export const DEL_COLLECTION = `${BASE}/users/del_goods_collection`;

/**
 * 下单取商品规格（App 通道，登录态）
 *
 * 抓包 2.1 `cart/add_cart_goods_info`：返回 attribute[] 原始规格，
 * 是加购 selected 的构造原料。与 `get_goods_info_v2` 的 `attribute` 结构一致，
 * 但下单链路必须用这个端点才能拿到与真机一致的完整规格字段。
 */
export const CART_GOODS_INFO = `${BASE}/cart/add_cart_goods_info`;

/** 购物车明细（按供应商分组）：结算 selected 的来源，抓包 2.6 */
export const CARTS_BY_SUPPLY = `${BASE}/cart/get_carts_by_supply`;

/** H5 Tab 商品列表 */
export const TAB_GOODS_LIST = `${BASE}/template/getNewTemplateH5Tab`;

/**
 * 优惠券商品列表（App 通道）
 *
 * 抓包：POST /coupon/getGoodsList，入参 coupon_id + 分页；
 * 登录态返回真实 shop_price，匿名态返回完整商品列表但价格降级为 "??.??"。
 * 商品字段与 Tab 接口同源，复用 mapTabItemToResult。
 */
export const COUPON_GOODS_LIST = `${BASE}/coupon/getGoodsList`;

/**
 * 专题商品列表（App 抓包 POST /goods/get_goods）
 *
 * 入参 app_code=0 + special_id + 分页 pageindex/pagesize + sort（0~5）；
 * 响应 data.goods 字段与 Tab 接口同源，复用 mapTabItemToResult。
 */
export const SPECIAL_GOODS_LIST = `${BASE}/goods/get_goods`;

/**
 * 优惠券活动模板（小程序抓包 POST /template/getNewTemplateH5）
 *
 * 入参只有 templateId + 分页，返回 data.template_marketing[].list[].data[]，
 * 每条是一档券：coupon_id / condition_goods_amount / reduce_amount / 领取时间。
 * 券 ID 每天随活动变化，页面创建监控前用它实时拉取，不再写死。
 */
export const TEMPLATE_H5 = `${BASE}/template/getNewTemplateH5`;

/** 优惠券活动模板 ID：抓包里的 120509（「大促领券」页），可在代码里换 */
export const DEFAULT_COUPON_TEMPLATE_ID = '120509';

/** 活动模板默认 ID：满2000减1100（抓包 125386），同时提供券档位与分类 tabList */
export const DEFAULT_ACTIVITY_TEMPLATE_ID = '125386';

/**
 * 关键词搜索商品列表（抓包来自 iOS App，路径首字母大写）
 *
 * 带 uid/token 时返回真实 shop_price（拿货价）；不带登录信息也能返回
 * goods_list，但 shop_price 会降级成 "??.??"。
 */
export const KEYWORD_SEARCH = `${BASE}/Goods/keyword_search`;

/** 收货地址列表 */
export const ADDRESS_LIST = `${BASE}/userAddress/get_user_address`;

/** 加入购物车 */
export const CART_ADD = `${BASE}/cart/add_goods_to_cart`;

/** 删除购物车商品 */
export const CART_DELETE = `${BASE}/cart/del_cart`;

/** 结算确认（只算钱、不建单、可反复调用） */
export const ORDER_CONFIRM = `${BASE}/order/confirm_order_v4`;

/** 创建订单（失败会锁单，调用前必须先 confirm） */
export const ORDER_CREATE = `${BASE}/order/create_order_v4`;

/** 订单列表（登录态；每页最多 10 条，无总数） */
export const ORDER_LIST = `${BASE}/order/get_order_list`;

/** 订单详情 */
export const ORDER_DETAIL = `${BASE}/order/get_order_detail_v2`;

/**
 * 编辑待支付订单商品（合并订单用，抓包路径首字母大写 Order）
 *
 * 关闭该待支付订单、把里面的商品按原规格数量退回购物车，返回 data.rec_ids
 * （实测值是商品的 goods_no，如 1375202425）。逐笔调用后，购物车即凑齐待合并商品。
 * 注意：这是写操作，会真实关闭订单，不可并发、失败需冷却。
 */
export const ORDER_EDIT_PENDING_GOODS = `${BASE}/Order/edit_pending_order_goods`;

/**
 * 待支付订单续期确认（抓包 1.1）
 *
 * 只传 order_sn，返回重新结算上下文：stock / default_address / order_remark /
 * pay_tool / express_options_v2 / cancel_expire / current_timestamp。
 */
export const ORDER_CONFIRM_WAIT_PAY = `${BASE}/order/confirm_wait_pay_order`;

/**
 * 重新提交待支付订单（抓包 1.4）
 *
 * 真正刷新支付有效期的一步：用 1.1 的实时上下文重新发起支付单，
 * 不新建订单、不扣款。参数由 renew.ts 的 buildReloadRequest 组装。
 */
export const ORDER_RELOAD_WAIT_PAY = `${BASE}/order/reload_wait_pay_order`;

/**
 * 账号密码登录（App 通道）
 *
 * 请求体带 mobile + password(md5) + 设备参数 + t_t，签名与其它接口一致。
 * 返回 data.user_id / data.token，可据此拼出登录态快照。
 */
export const USER_LOGIN = `${BASE}/users/login`;

/** 商品 H5 链接前缀 */
export const GOODS_URL_PREFIX = 'https://www.yishouapp.com/goods/';

/**
 * 店铺资料（抓包 POST /supplier/get_supply_main_info）
 *
 * 入参 supply_id，返回店铺名称 / 市场 / 图标 / 粉丝 / 综合评分 / 标签 / 简介。
 * 登录态下才带真实店铺数据，匿名也能返回主体字段。
 */
export const SUPPLY_MAIN_INFO = `${BASE}/supplier/get_supply_main_info`;

/**
 * 店铺商品列表（抓包 POST /Supplier/supplier_detail_by_supplier_id）
 *
 * 路径首字母大写 Supplier；入参 supplier_id + 分页。返回 data.goods（字段与
 * Tab 列表同源）与 page_total / totals。登录态下 shop_price 为拿货价。
 */
export const SUPPLIER_GOODS_LIST = `${BASE}/Supplier/supplier_detail_by_supplier_id`;

/**
 * 当前用户信息
 *
 * 必须登录，且会校验 uid + token + udid 三元组；用于账号登录态自检。
 */
export const USER_INFO = `${BASE}/users/get_user_info`;
