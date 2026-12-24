/**
 * 一手下单链路（协议适配层）
 *
 * 与查询接口的差别：必须登录、超时放宽到 20 秒。闸门策略由构造时的 flow 决定：
 * 下单链路传 'order.checkout'（bypass，抢库存排队 5 秒没有意义），
 * 续期链路传 'order.renew'（豁免闸门：订单随时会过期，等令牌毫无意义；节流靠 300ms/5s 间隔）。
 *
 * 对外只暴露三个「业务动作」，把抓包 15 步收敛成清晰的编排：
 *   - prepareCheckout：取规格 → 加购 → 购物车明细 → 算折 → 结算确认，产出 CheckoutReady
 *   - createOrder：按 prepareCheckout 的协议上下文建单
 *   - discardCheckout：放弃结算，清掉加购的商品
 *
 * selected / cart_id / selected_express / 埋点 ID 等协议细节全部委托 checkout.ts 的纯函数构造，
 * 本文件只负责「按抓包顺序发请求 + 解包 + 出错时清理购物车」。
 *
 * 【抓包对齐的接口取舍】见 checkout.ts 顶部说明。
 */

import type {
  BatchCheckoutEntry,
  CheckoutLine,
  CheckoutReady,
  CheckoutSettledItem,
  OrderDetail,
  OrderListResult,
  OrderStatusTab,
  RenewOrderResult,
  WaitPayConfirmData,
  YishouAddress,
  YishouCreateOrderData,
} from '../../types';
import type { AdapterConfig } from '../types';
import type { GateFlow } from '../../utils/request-gate';
import { StockCheckError, StockCheckErrorType } from '../../types';
import * as EP from './endpoints';
import { YishouClient, WRITE_REQUEST_TIMEOUT_MS } from './client';
import {
  mapOrderDetail,
  mapOrderListItem,
  mapYishouAddress,
  toOptionalNumber,
  type YishouAddressRaw,
  type YishouOrderDetailRaw,
  type YishouOrderRaw,
} from './mappers';
import {
  buildAddCartSelected,
  buildConfirmSelected,
  buildOrderCreateSelected,
  buildEventId,
  buildRsa,
  buildTrackingId,
  CART_ADD_SOURCE,
  CREATE_ORDER_CONSTANTS,
  pickCartGroup,
  pickCartLines,
  resolveSelectedExpress,
  resolveSettledNum,
  resolveStockWarningMethods,
  toSettledItems,
  type YishouCartGoodsInfoRaw,
  type YishouCartLineRaw,
  type YishouCartsBySupplyRaw,
  type YishouCheckoutProtocol,
  type YishouConfirmRaw,
  type YishouConfirmStockRaw,
} from './checkout';
import {
  buildReloadRequest,
  parseWaitPayConfirm,
  type YishouReloadWaitPayRaw,
  type YishouRenewProtocol,
  type YishouWaitPayConfirmRaw,
} from './renew';

/** 下单链路统一提示语：调用方据此引导用户去账号管理 */
const AUTH_MESSAGE = '自动下单需要登录态，请先在账号管理中选择带登录态的账号';

/** 订单列表需要登录态，提示文案单独给，避免让用户以为是在下单 */
const ORDER_LIST_AUTH_MESSAGE = '查看订单需要登录态，请先在账号管理中选择带登录态的账号';

/**
 * 一手订单列表每页上限
 *
 * 实测传 20 / 50 都只返回 10 条，是服务端硬限制，不是本项目的分页策略。
 */
export const ORDER_LIST_PAGE_SIZE = 10;

/** 订单列表 tab 的合法值（`wait_comfirm` 是一手上的拼写错误，必须照抄） */
export const ORDER_STATUS_TABS: readonly OrderStatusTab[] = [
  'all',
  'wait_pay',
  'wait_shipping',
  'wait_comfirm',
  'finish',
];

/** 收敛到合法 tab，非法值一律按「全部」处理 */
export const normalizeOrderStatus = (status?: string): OrderStatusTab =>
  ORDER_STATUS_TABS.find(tab => tab === status) ?? 'all';

/**
 * 解析列表返回
 *
 * 传了 `pageidx` 时 data 是 `{ list, pageidx, current_timestamp }`，不传则是裸数组。
 */
const parseOrderListPayload = (data: unknown): YishouOrderRaw[] => {
  if (Array.isArray(data)) return data as YishouOrderRaw[];
  const list = (data as { list?: unknown } | null | undefined)?.list;
  return Array.isArray(list) ? (list as YishouOrderRaw[]) : [];
};

/** prepareCheckout 的入参：编排层只表达「买这些规格、用这个地址」 */
export interface PrepareCheckoutInput {
  goodsId: string;
  goodsNo: string;
  lines: CheckoutLine[];
  address: YishouAddress;
}

export class YishouOrderApi {
  private readonly client: YishouClient;

  /**
   * @param flow 业务流标识，决定闸门策略：下单 'order.checkout' 走 bypass，
   *   续期 'order.renew' 豁免闸门（时效敏感）。默认下单。
   */
  constructor(config: AdapterConfig = {}, flow: GateFlow = 'order.checkout') {
    this.client = new YishouClient(config, { flow, timeout: WRITE_REQUEST_TIMEOUT_MS });
  }

  /**
   * 订单列表
   *
   * 实测细节：
   *   - 参数名是 `pageidx`（不是 pageindex，写错直接 500）。
   *   - **`pageidx` 是「记录偏移量 offset」，不是页码**：传 0 取第 0~9 条，
   *     传 1 取第 1~10 条（只前移 1 条，会和第一页重复 9 条）。
   *     正确翻页步长是 `pagesize`，即对外第 N 页传 `(N-1) * size`。
   *   - 响应里的 `pageidx` = 本次 offset + 本页条数，是下一页游标（本项目仍按页码建模）。
   *   - **服务端完全忽略 `pagesize`**：实测传 3 / 5 / 10 / 20 都固定返回 10 条，
   *     因此步长必须锁死为 10，不能用调用方传入的 size 算 offset（否则会重复）。
   *   - 不传 pageidx 时 data 是裸数组；没有总数，只能靠「本页是否满页」判断 hasMore。
   */
  async getOrderList(
    page: number = 1,
    pageSize: number = ORDER_LIST_PAGE_SIZE,
    status?: OrderStatusTab
  ): Promise<OrderListResult> {
    this.client.requireAuth(ORDER_LIST_AUTH_MESSAGE);

    const index = Math.max(1, Math.floor(page) || 1);
    // pageSize 保留在签名里只为兼容既有调用方；服务端忽略该参数、固定回 10 条，
    // 所以 offset 步长、pagesize 请求值、hasMore 判定都必须用同一个常量。
    void pageSize;
    const size = ORDER_LIST_PAGE_SIZE;
    const tab = normalizeOrderStatus(status);

    const data = await this.client.post<unknown>(EP.ORDER_LIST, {
      order_status: tab,
      // 一手把 pageidx 当记录偏移量：第 N 页从第 (N-1)*size 条开始取
      pageidx: `${(index - 1) * size}`,
      pagesize: `${size}`,
    });

    const items = parseOrderListPayload(data).map(mapOrderListItem);
    return { items, page: index, pageSize: size, status: tab, hasMore: items.length >= size };
  }

  /** 收货地址列表 */
  async getAddresses(): Promise<YishouAddress[]> {
    this.client.requireAuth(AUTH_MESSAGE);

    const data = await this.client.post<YishouAddressRaw[] | { list?: YishouAddressRaw[] }>(
      EP.ADDRESS_LIST
    );
    const list = Array.isArray(data) ? data : data?.list || [];
    return list.map(mapYishouAddress).filter(item => item.addressId);
  }

  /**
   * 准备结算（Android 抓包）：取规格 → 加购 → 购物车明细 → 结算确认
   *
   * 已去掉算折接口（cart/activities）：只是展示增强，结果不被结算/建单消费。
   * 任何一步失败都会把已加入的购物车条目清掉，避免残留影响下一轮下单。
   * 返回的 protocol 是不透明句柄，编排层原样回传 createOrder / discardCheckout。
   */
  async prepareCheckout(input: PrepareCheckoutInput): Promise<CheckoutReady> {
    this.client.requireAuth(AUTH_MESSAGE);

    const { goodsId, goodsNo, lines, address } = input;
    const uid = this.client.uid;
    const seconds = Math.floor(Date.now() / 1000);
    const addCartId = buildTrackingId(uid, seconds);
    const payId = buildTrackingId(uid, seconds);
    const eventId = buildEventId(uid, Date.now());

    let recIds = '';
    try {
      // ① 取商品规格原始 attribute（抓包 2.1）：加购 selected 的构造原料
      const goods = await this.client.post<YishouCartGoodsInfoRaw>(EP.CART_GOODS_INFO, {
        goods_id: goodsId,
        goods_no: goodsNo,
        from_page: '1',
      });
      const addSelected = buildAddCartSelected(goods?.attribute || [], lines);
      if (addSelected === '[]') {
        throw new StockCheckError(
          StockCheckErrorType.API_ERROR,
          '所选规格在商品详情里已不存在'
        );
      }

      // ② 加购（抓包 2.3）：补齐抓包里的来源参数与保险开关，selected 用 color+item 嵌套结构
      const cart = await this.client.post<{ rec_id?: string | number }>(EP.CART_ADD, {
        goods_id: goodsId,
        selected: addSelected,
        ...CART_ADD_SOURCE,
        add_cart_id: addCartId,
        event_id: eventId,
        landing_event_id: eventId,
      });
      recIds = String(cart?.rec_id ?? '');
      if (!recIds) {
        throw new StockCheckError(
          StockCheckErrorType.API_ERROR,
          '加入购物车失败：未返回 rec_id（商品可能已下架或该规格无货）'
        );
      }

      // ③ 购物车明细（抓包 2.6）：cart_id 的唯一来源
      const carts = await this.client.post<YishouCartsBySupplyRaw>(EP.CARTS_BY_SUPPLY);
      const group = pickCartGroup(carts, { recId: recIds, goodsId, goodsNo });
      const cartLines: YishouCartLineRaw[] = group ? pickCartLines(group, lines) : [];
      if (cartLines.length === 0) {
        throw new StockCheckError(
          StockCheckErrorType.API_ERROR,
          '购物车里找不到本次加购的规格（可能已被抢完）'
        );
      }

      // ④ 结算确认（Android confirm_order_v4）：selected 8 字段、不带 cart_id
      const confirm = await this.client.post<YishouConfirmRaw>(EP.ORDER_CONFIRM, {
        rec_ids: recIds,
        selected: buildConfirmSelected(cartLines),
        address_id: address.addressId,
      });

      const stock: YishouConfirmStockRaw[] = Array.isArray(confirm?.stock) ? confirm.stock : [];
      const items: CheckoutSettledItem[] = toSettledItems(stock);
      const num = resolveSettledNum(confirm, stock);
      const payTools = (confirm?.pay_tool || []).map(item => String(item.pay_tool ?? ''));
      const selectedExpress = resolveSelectedExpress(confirm?.express_options_v2);
      const stockWarningMethods = resolveStockWarningMethods(confirm?.stock_warning_options);

      const protocol: YishouCheckoutProtocol = {
        recIds,
        goodsId,
        goodsNo,
        stock,
        selectedExpress,
        address,
        payId,
        uid,
        ...(stockWarningMethods ? { stockWarningMethods } : {}),
      };

      return {
        items,
        num,
        goodsAmount: toOptionalNumber(confirm?.price_tolal ?? confirm?.goods_amount_total),
        shippingFee: toOptionalNumber(confirm?.shipping_fee ?? confirm?.shipping_fee_total),
        payTools,
        address: confirm?.default_address
          ? mapYishouAddress(confirm.default_address as YishouAddressRaw)
          : address,
        protocol,
      };
    } catch (error) {
      // 加购成功后任意一步失败：清掉购物车，避免残留累加
      if (recIds) {
        await this.deleteCart(recIds).catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * 批量准备结算：多个商品分别加购 → 一次购物车明细 → 一次结算确认
   *
   * 与 prepareCheckout 的差异：多个商品各自 `add_goods_to_cart` 后按 rec_ids
   * 逗号拼接统一做一次 confirm_order_v4，最终合成一笔订单。
   * 单个商品规格失效 / 加购失败会跳过它，不阻断整批；全部失败才抛错。
   * 任一步失败都会清掉本批已加入购物车的条目。
   */
  async prepareBatchCheckout(
    entries: BatchCheckoutEntry[],
    address: YishouAddress
  ): Promise<CheckoutReady> {
    this.client.requireAuth(AUTH_MESSAGE);

    const uid = this.client.uid;
    const seconds = Math.floor(Date.now() / 1000);
    const addCartId = buildTrackingId(uid, seconds);
    const payId = buildTrackingId(uid, seconds);

    const added: Array<{ goodsId: string; goodsNo: string; recId: string; lines: CheckoutLine[] }> = [];

    try {
      // ① 逐个商品加购：单个商品失败跳过，继续处理其余商品
      for (const entry of entries) {
        const goodsId = String(entry.goodsId ?? '').trim();
        const goodsNo = String(entry.goodsNo ?? '').trim();
        const lines = (entry.lines || []).filter(line => line && line.sku && line.num > 0);
        if (!goodsId || lines.length === 0) continue;

        let recId = '';
        try {
          const goods = await this.client.post<YishouCartGoodsInfoRaw>(EP.CART_GOODS_INFO, {
            goods_id: goodsId,
            goods_no: goodsNo,
            from_page: '1',
          });
          const addSelected = buildAddCartSelected(goods?.attribute || [], lines);
          if (addSelected === '[]') continue;

          const eventId = buildEventId(uid, Date.now());
          const cart = await this.client.post<{ rec_id?: string | number }>(EP.CART_ADD, {
            goods_id: goodsId,
            selected: addSelected,
            ...CART_ADD_SOURCE,
            add_cart_id: addCartId,
            event_id: eventId,
            landing_event_id: eventId,
          });
          recId = String(cart?.rec_id ?? '');
          if (!recId) continue;
          added.push({ goodsId, goodsNo, recId, lines });
        } catch {
          // 当前商品加购失败（可能刚售罄）：清掉可能残留的 rec_id 后跳过
          if (recId) await this.deleteCart(recId).catch(() => undefined);
        }
      }

      if (added.length === 0) {
        throw new StockCheckError(
          StockCheckErrorType.API_ERROR,
          '本批商品均无法加入购物车（可能已售罄或规格失效）'
        );
      }

      // ② 购物车明细：按 rec_id + 商品定位每个商品选中的规格行
      const carts = await this.client.post<YishouCartsBySupplyRaw>(EP.CARTS_BY_SUPPLY);
      const active: typeof added = [];
      const cartLines: YishouCartLineRaw[] = [];
      for (const item of added) {
        const group = pickCartGroup(carts, {
          recId: item.recId,
          goodsId: item.goodsId,
          goodsNo: item.goodsNo,
        });
        const lines = group ? pickCartLines(group, item.lines) : [];
        if (lines.length === 0) continue;
        active.push(item);
        cartLines.push(...lines);
      }
      if (cartLines.length === 0) {
        throw new StockCheckError(
          StockCheckErrorType.API_ERROR,
          '购物车里找不到本次加购的规格（可能已被抢完）'
        );
      }

      // ③ 结算确认：rec_ids 逗号拼接，selected 汇总本批所有商品规格
      const recIds = active.map(item => item.recId).join(',');
      const confirm = await this.client.post<YishouConfirmRaw>(EP.ORDER_CONFIRM, {
        rec_ids: recIds,
        selected: buildConfirmSelected(cartLines),
        address_id: address.addressId,
      });

      const stock: YishouConfirmStockRaw[] = Array.isArray(confirm?.stock) ? confirm.stock : [];
      const items: CheckoutSettledItem[] = toSettledItems(stock);
      const num = resolveSettledNum(confirm, stock);
      const payTools = (confirm?.pay_tool || []).map(item => String(item.pay_tool ?? ''));
      const selectedExpress = resolveSelectedExpress(confirm?.express_options_v2);
      const stockWarningMethods = resolveStockWarningMethods(confirm?.stock_warning_options);
      const settledGoods = Array.from(
        new Set(stock.map(item => String(item.goods_id ?? '').trim()).filter(Boolean))
      );

      const protocol: YishouCheckoutProtocol = {
        recIds,
        goodsId: '',
        goodsNo: '',
        stock,
        selectedExpress,
        address,
        payId,
        uid,
        ...(stockWarningMethods ? { stockWarningMethods } : {}),
      };

      return {
        items,
        num,
        goodsAmount: toOptionalNumber(confirm?.price_tolal ?? confirm?.goods_amount_total),
        shippingFee: toOptionalNumber(confirm?.shipping_fee ?? confirm?.shipping_fee_total),
        payTools,
        address: confirm?.default_address
          ? mapYishouAddress(confirm.default_address as YishouAddressRaw)
          : address,
        protocol,
        settledGoods,
      };
    } catch (error) {
      // 批量链路失败：逐个清理本批已加入购物车的商品，避免残留污染后续下单
      for (const item of added) {
        await this.deleteCart(item.recId).catch(() => undefined);
      }
      throw error;
    }
  }

  /** 从协议句柄里安全地取出下单上下文 */
  private readProtocol(protocol: unknown): YishouCheckoutProtocol {
    const value = protocol as YishouCheckoutProtocol | null;
    if (!value || typeof value !== 'object' || !value.recIds || !Array.isArray(value.stock)) {
      throw new StockCheckError(StockCheckErrorType.API_ERROR, '下单上下文缺失，请重新准备结算');
    }
    return value;
  }

  /**
   * 创建订单（抓包 2.15）
   *
   * 任何一次失败都会在服务端留下「订单支付中」临时锁，几分钟内无法再下单，
   * 因此调用前必须先走 prepareCheckout 结算确认。
   *
   * 严格按 Android create_order_v4 抓包发：selected（无 cart_id，带 group_id/is_alone）、
   * selected_express、rsa、pay_id、is_df/delivery_option/show_v7470_discount_info 等固定参数；
   * 不发抓包里没有的 custom_note / is_other / is_send_logistics / is_merge_order / is_no_invoice。
   * 合并订单与本方法协议一致，createMergedOrder 直接委托到这里。
   */
  async createOrder(protocol: unknown, payTool: string): Promise<YishouCreateOrderData> {
    this.client.requireAuth(AUTH_MESSAGE);
    const ctx = this.readProtocol(protocol);
    const { address } = ctx;

    const data = await this.client.post<{
      order_sn?: string;
      pay_status?: string;
      order_amount?: string;
      /** 响应里的 pay_tool 是内部渠道码（实测为 "12"），不是支付方式，别用它 */
      pay_tool?: string;
      /** 真正的支付方式（实测 "1"），与请求传入的 pay_tool 一致 */
      current_pay_tool?: string;
      pay_params?: Record<string, unknown>;
    }>(EP.ORDER_CREATE, {
      rec_ids: ctx.recIds,
      selected: buildOrderCreateSelected(ctx.stock),
      selected_express: JSON.stringify(ctx.selectedExpress),
      rsa: buildRsa(),
      pay_id: ctx.payId,
      ...CREATE_ORDER_CONSTANTS,
      // 灰度账号必须显式带上断货通知方式，否则服务端拒绝建单；非灰度账号不加
      ...(ctx.stockWarningMethods
        ? { stock_warning_methods: JSON.stringify(ctx.stockWarningMethods) }
        : {}),
      consignee: address.consignee,
      province: address.province,
      city: address.city,
      district: address.district,
      address: address.address,
      mobile: address.mobile,
      pay_tool: payTool,
      // Android create_order_v4 抓包里的固定参数（原合并链路独有，现统一为建单通用）
      is_df: '0',
      delivery_option: '1',
      show_v7470_discount_info: '1',
      h5_params: 'null',
      express_id: '-1',
      refund_insurance_goods_nos: '',
    });

    const orderSn = String(data?.order_sn ?? '');
    if (!orderSn) {
      throw new StockCheckError(StockCheckErrorType.API_ERROR, '下单失败：未返回订单号');
    }

    return {
      orderSn,
      payStatus: data?.pay_status || 'wait_pay',
      orderAmount: toOptionalNumber(data?.order_amount),
      // create 响应的 pay_tool 是内部渠道码（实测 "12"），真正的支付方式是
      // current_pay_tool，缺失时回落到请求里带去的值（编排层已按结算结果选好）。
      payTool: data?.current_pay_tool || payTool,
      payParams: data?.pay_params,
    };
  }

  // ==================== 合并订单（编辑待支付订单 → 回购物车 → 一次结算建单） ====================

  /**
   * 编辑待支付订单（抓包 /Order/edit_pending_order_goods）
   *
   * 关闭该待支付订单、把商品按原规格数量退回购物车，返回 data.rec_ids（实测为商品 goods_no）。
   * 写操作：会真实关闭订单，调用方必须串行、失败冷却，不可并发。
   */
  async editPendingOrderGoods(orderSn: string): Promise<string[]> {
    this.client.requireAuth(AUTH_MESSAGE);
    const sn = String(orderSn || '').trim();
    if (!sn) {
      throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少订单号，无法合并');
    }

    const data = await this.client.post<{ rec_ids?: unknown }>(
      EP.ORDER_EDIT_PENDING_GOODS,
      { order_sn: sn }
    );

    const raw = data?.rec_ids;
    const ids = (Array.isArray(raw) ? raw : raw ? [raw] : [])
      .map(item => String(item ?? '').trim())
      .filter(Boolean);
    if (ids.length === 0) {
      throw new StockCheckError(
        StockCheckErrorType.API_ERROR,
        `订单 ${sn} 重新编辑未返回商品，可能已支付或关闭`
      );
    }
    return ids;
  }

  /**
   * 合并结算：按退回购物车的 goods_no 直接结算确认（不经过加购/取规格）
   *
   * 与 prepareCheckout 的差异：购物车商品来自 edit 退回，selected 不带 cart_id；
   * rec_ids 是多笔订单退回商品的 goods_no 逗号拼接。
   *
   * @param goodsNos 各待支付订单 edit 返回的 goods_no（去重后）
   * @param address 建单收货地址
   */
  async prepareMergedCheckout(goodsNos: string[], address: YishouAddress): Promise<CheckoutReady> {
    this.client.requireAuth(AUTH_MESSAGE);

    const nos = Array.from(new Set(goodsNos.map(n => String(n ?? '').trim()).filter(Boolean)));
    if (nos.length === 0) {
      throw new StockCheckError(StockCheckErrorType.API_ERROR, '没有可合并的商品');
    }

    const uid = this.client.uid;
    const seconds = Math.floor(Date.now() / 1000);
    const payId = buildTrackingId(uid, seconds);

    // ① 购物车明细：edit 已把各订单商品退回，按 goods_no 取出 SKU 行
    const carts = await this.client.post<YishouCartsBySupplyRaw>(EP.CARTS_BY_SUPPLY);
    const noSet = new Set(nos);
    const cartLines: YishouCartLineRaw[] = [];
    for (const group of carts?.in_stock?.group_data || []) {
      for (const stockData of group.stock_data || []) {
        for (const item of stockData.item || []) {
          if (!noSet.has(String(item.goods_no ?? ''))) continue;
          cartLines.push(...(item.detail || []).filter(line => Number(line.num) > 0));
        }
      }
    }
    if (cartLines.length === 0) {
      throw new StockCheckError(
        StockCheckErrorType.API_ERROR,
        '购物车里找不到待合并商品，可能被其它操作清掉或缺货'
      );
    }

    // ② 结算确认：selected 用统一形态（不带 cart_id、带 is_alone），rec_ids 逗号拼接
    const recIds = nos.join(',');
    const confirm = await this.client.post<YishouConfirmRaw>(EP.ORDER_CONFIRM, {
      rec_ids: recIds,
      selected: buildConfirmSelected(cartLines),
      address_id: address.addressId,
    });

    const stock: YishouConfirmStockRaw[] = Array.isArray(confirm?.stock) ? confirm.stock : [];
    const items: CheckoutSettledItem[] = toSettledItems(stock);
    if (items.length === 0) {
      throw new StockCheckError(StockCheckErrorType.API_ERROR, '合并结算没有可下单的商品，可能已缺货');
    }
    const num = resolveSettledNum(confirm, stock);
    const payTools = (confirm?.pay_tool || []).map(item => String(item.pay_tool ?? ''));
    const selectedExpress = resolveSelectedExpress(confirm?.express_options_v2);
    const stockWarningMethods = resolveStockWarningMethods(confirm?.stock_warning_options);

    const protocol: YishouCheckoutProtocol = {
      recIds,
      goodsId: '',
      goodsNo: nos.join(','),
      stock,
      selectedExpress,
      address: confirm?.default_address
        ? mapYishouAddress(confirm.default_address as YishouAddressRaw)
        : address,
      payId,
      uid,
      ...(stockWarningMethods ? { stockWarningMethods } : {}),
    };

    return {
      items,
      num,
      goodsAmount: toOptionalNumber(confirm?.price_tolal ?? confirm?.goods_amount_total),
      shippingFee: toOptionalNumber(confirm?.shipping_fee ?? confirm?.shipping_fee_total),
      payTools,
      address: protocol.address,
      protocol,
    };
  }

  /**
   * 合并建单：与正常建单协议完全一致（selected 构造器、固定参数都相同），
   * 直接委托 createOrder。保留独立方法名只为兼容合并流程的接口语义。
   */
  async createMergedOrder(protocol: unknown, payTool: string): Promise<YishouCreateOrderData> {
    return this.createOrder(protocol, payTool);
  }

  /** 放弃结算：清掉 prepareCheckout / prepareBatchCheckout 加购的商品 */
  async discardCheckout(protocol: unknown): Promise<void> {
    const ctx = this.readProtocol(protocol);
    // 批量结算的 recIds 是逗号拼接；逐个删除比传逗号列表更稳
    const ids = String(ctx.recIds || '')
      .split(',')
      .map(id => id.trim())
      .filter(Boolean);
    for (const id of ids) {
      await this.deleteCart(id);
    }
  }

  /** 删除购物车商品（内部清理用，也供适配器委托） */
  async deleteCart(recIds: string): Promise<void> {
    this.client.requireAuth(AUTH_MESSAGE);
    await this.client.post<unknown>(EP.CART_DELETE, { rec_ids: recIds });
  }

  /**
   * 订单详情摘要（金额 + 支付截止时间）
   *
   * create_order_v4 其实已直接返回 order_amount，这里只在缺失时兜底回查；
   * cancel_expire 是秒级时间戳。
   */
  async getOrderDetail(orderSn: string): Promise<{ expireAt?: number; orderAmount?: number }> {
    this.client.requireAuth(AUTH_MESSAGE);

    const data = await this.client.post<{
      cancel_expire?: string | number;
      order_amount?: string | number;
    }>(EP.ORDER_DETAIL, { order_sn: orderSn });

    const seconds = Number(data?.cancel_expire);
    const amount = Number(data?.order_amount);

    return {
      expireAt: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined,
      orderAmount: Number.isFinite(amount) && amount > 0 ? amount : undefined,
    };
  }

  /**
   * 订单详情（完整字段，详情页用）
   *
   * 与上面的精简版分工：精简版只取 expireAt / orderAmount 给下单、续期回查；
   * 这里返回收货地址、优惠明细、运费拆分、包裹物流的完整映射结果。
   *
   * @param flow 业务流：人工查看传 'manual'（bypass），不占监控队列；缺省沿用实例 flow
   */
  async getOrderDetailFull(orderSn: string, flow?: GateFlow): Promise<OrderDetail> {
    this.client.requireAuth(ORDER_LIST_AUTH_MESSAGE);

    const data = await this.client.post<YishouOrderDetailRaw>(
      EP.ORDER_DETAIL,
      { order_sn: orderSn },
      flow
    );

    return mapOrderDetail(data ?? {});
  }

  // ==================== 待支付订单续期（抓包 1.1 / 1.4） ====================

  /**
   * 续期确认（抓包 1.1）：只传 order_sn，取回重新结算上下文
   *
   * remainingSeconds 用服务端自己的 cancel_expire - current_timestamp 计算，
   * 编排层据此判断是否进入「剩余 < 5 分钟」窗口，避免本地时钟偏差。
   */
  async confirmWaitPayOrder(orderSn: string): Promise<WaitPayConfirmData> {
    this.client.requireAuth(AUTH_MESSAGE);

    const data = await this.client.post<YishouWaitPayConfirmRaw>(EP.ORDER_CONFIRM_WAIT_PAY, {
      order_sn: orderSn,
    });

    return parseWaitPayConfirm(data, orderSn);
  }

  /** 从续期协议句柄里安全取出上下文 */
  private readRenewProtocol(protocol: unknown): YishouRenewProtocol {
    const value = protocol as YishouRenewProtocol | null;
    if (
      !value ||
      typeof value !== 'object' ||
      !value.orderSn ||
      !Array.isArray(value.stock) ||
      !value.address
    ) {
      throw new StockCheckError(
        StockCheckErrorType.API_ERROR,
        '续期上下文缺失，请重新确认待支付订单'
      );
    }
    return value;
  }

  /**
   * 重新提交待支付订单（抓包 1.4）：刷新支付有效期
   *
   * 参数全部来自 confirmWaitPayOrder 的实时响应，不放建单用的 pay_id / rec_ids。
   * 与 createOrder 一样，reload 是写操作、失败可能留下「订单支付中」临时锁，
   * 调用方必须自己控制频率与冷却。
   */
  async reloadWaitPayOrder(protocol: unknown): Promise<RenewOrderResult> {
    this.client.requireAuth(AUTH_MESSAGE);
    const ctx = this.readRenewProtocol(protocol);
    if (ctx.selectedExpress.length === 0) {
      throw new StockCheckError(
        StockCheckErrorType.API_ERROR,
        '订单未返回可用快递，跳过续期以避免提交无效参数'
      );
    }

    const data = await this.client.post<YishouReloadWaitPayRaw>(
      EP.ORDER_RELOAD_WAIT_PAY,
      buildReloadRequest(ctx)
    );

    const orderSn = String(data?.order_sn ?? ctx.orderSn);
    const payStatus = String(data?.pay_status ?? 'wait_pay');
    const seconds = Number(data?.cancel_expire);

    return {
      orderSn,
      payStatus,
      orderAmount: toOptionalNumber(data?.order_amount),
      ...(Number.isFinite(seconds) && seconds > 0 ? { cancelExpireAt: seconds * 1000 } : {}),
      // 响应里的 pay_tool 是内部渠道码（实测 "12"），真正的支付方式是 current_pay_tool
      payTool: data?.current_pay_tool ? String(data.current_pay_tool) : ctx.payTool,
      finished: payStatus !== 'wait_pay',
    };
  }
}
