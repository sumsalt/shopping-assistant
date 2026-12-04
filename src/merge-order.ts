/**
 * 合并订单（编排层 / 业务决策）
 *
 * 场景：多个待支付订单，逐个「重新编辑」把商品退回购物车，再一次性结算 + 建单，
 * 生成一笔新订单统一支付。抓包验证的链路（2026-11-24）：
 *   /Order/edit_pending_order_goods × N  →  /cart/get_carts_by_supply
 *   →  /order/confirm_order_v4  →  /order/create_order_v4
 *
 * 与 placeAutoOrder（自动下单）不同：这里没有加购环节，商品来自订单退回购物车；
 * selected 形态、cart_id 缺省、create 独有参数都由适配器协议层处理，本层不感知。
 *
 * 重要：edit 是写操作，会真实关闭订单，且不可回滚，因此必须串行、绝不并发。
 *
 * edit 失败的容错（2026-11-25 真机探测确认）：
 *   一手服务端在 confirm/create 阶段会静默忽略无货商品——rec_ids 里带无货商品、
 *   selected 混入无货 SKU 都能正常建单，订单只含有货明细。因此单笔 edit 失败
 *   （订单可能已支付/关闭）不再中断整批：跳过它，用已成功 edit 的商品继续合并。
 *   仅当一笔都没成功时才真正失败。跳过的订单号通过 skippedSns 回传，提示用户：
 *   失败订单仍保持原状（待支付/已关闭），可能有商品残留在购物车需手动清理。
 */

import { StockCheckError, StockCheckErrorType } from './types';
import { findMergeSkuConflicts } from './merge-sku';
import type { MergeSkuConflict, MergeSkuOrderSnapshot } from './merge-sku';
import type {
  CheckoutReady,
  OrderListResult,
  OrderStatusTab,
  YishouAddress,
  YishouCreateOrderData,
} from './types';

/** 合并订单所需的最小适配器能力（协议细节封装在适配器内部） */
export interface MergeOrderAdapter {
  /** 收货地址列表 */
  getAddresses(): Promise<YishouAddress[]>;
  /** 编辑待支付订单：关闭并退回商品，返回 goods_no 列表（写操作） */
  editPendingOrderGoods(orderSn: string): Promise<string[]>;
  /** 按退回购物车的 goods_no 直接结算确认 */
  prepareMergedCheckout(goodsNos: string[], address: YishouAddress): Promise<CheckoutReady>;
  /** 合并建单 */
  createMergedOrder(protocol: unknown, payTool: string): Promise<YishouCreateOrderData>;
  /** 订单详情（回查支付截止时间），可选 */
  getOrderDetail?(orderSn: string): Promise<{ expireAt?: number; orderAmount?: number }>;
  /** 订单列表（合并前 SKU 预检用），可选；缺失时跳过预检 */
  getOrderList?(page: number, pageSize?: number, status?: OrderStatusTab): Promise<OrderListResult>;
}

/** 合并下单参数 */
export interface MergeOrderParams {
  /** 待合并的订单号（至少 2 笔） */
  orderSns: string[];
  /** 期望支付方式（1 支付宝 / 4 微信）；结算不可用时会回落 */
  payTool?: string;
  /** 指定收货地址 ID；不传取账号默认地址 */
  addressId?: string;
}

/** 合并下单结果 */
export interface MergeOrderResult {
  success: boolean;
  /** 新订单号 */
  orderSn?: string;
  orderAmount?: number;
  payTool?: string;
  /** 支付截止时间（毫秒） */
  expireAt?: number;
  /** 参与合并的原订单数 */
  mergedCount?: number;
  /** 合并的商品种类数（去重 goods_no） */
  goodsCount?: number;
  /** 成功 edit（已关闭、商品已回购物车）的原订单号；失败时用于提示残留 */
  editedSns?: string[];
  /** edit 失败被跳过的原订单号（订单仍待支付/已关闭，未参与本次合并） */
  skippedSns?: string[];
  /** 失败阶段 */
  stage?: 'validate' | 'address' | 'edit' | 'checkout' | 'create';
  message?: string;
}

/** 默认支付方式：微信 */
const DEFAULT_PAY_TOOL = '4';

/** 结算返回的 payTools[] 才可信，选一个账号当前可用的支付方式 */
const resolvePayTool = (configured: string, available: string[]): string => {
  if (available.length === 0 || available.includes(configured)) return configured;
  if (available.includes(DEFAULT_PAY_TOOL)) return DEFAULT_PAY_TOOL;
  return available[0];
};

/** 失败结果快捷构造 */
const fail = (
  stage: NonNullable<MergeOrderResult['stage']>,
  message: string,
  editedSns: string[],
  skippedSns: string[] = []
): MergeOrderResult => ({ success: false, stage, message, editedSns, skippedSns });

/** 预检翻页上限：待支付订单远少于这个量级，防御性封顶避免死循环 */
const PRECHECK_MAX_PAGES = 10;
/** 预检每页条数（与一手固定返回的 10 条保持一致） */
const PRECHECK_PAGE_SIZE = 10;

/**
 * 合并前 SKU 预检：拉待支付列表，检测所选订单是否含同款同规格
 *
 * 列表查询失败、或某笔订单不在待支付列表里（已支付/已关闭）时视为不可判定，
 * 跳过对应订单、交给后续 edit 的容错逻辑，不因此阻断合并。
 */
const precheckSkuConflicts = async (
  adapter: MergeOrderAdapter,
  sns: string[]
): Promise<MergeSkuConflict[]> => {
  if (!adapter.getOrderList) return [];

  const wanted = new Set(sns);
  const found = new Map<string, MergeSkuOrderSnapshot>();

  for (let page = 1; page <= PRECHECK_MAX_PAGES; page++) {
    let result: OrderListResult;
    try {
      result = await adapter.getOrderList(page, PRECHECK_PAGE_SIZE, 'wait_pay');
    } catch {
      // 预检属于保护性检查，查询失败不阻断正常合并
      return [];
    }

    for (const order of result.items) {
      if (!wanted.has(order.orderSn) || found.has(order.orderSn)) continue;
      found.set(order.orderSn, {
        orderSn: order.orderSn,
        items: order.items.map(item => ({
          goodsNo: item.goodsNo,
          goodsName: item.goodsName,
          specKeys: item.specKeys,
          specText: item.specText,
        })),
      });
    }

    if (found.size >= wanted.size || !result.hasMore) break;
  }

  return findMergeSkuConflicts(Array.from(found.values()));
};

/**
 * 合并多笔待支付订单为一笔新订单
 *
 * 串行执行：逐笔 edit → 汇总 goods_no → 结算 → 建单。
 * 单笔 edit 失败会跳过、继续处理其余订单（服务端 confirm/create 会忽略无货商品）；
 * 只有一笔都没成功时才整体失败。
 */
export const mergeOrders = async (
  adapter: MergeOrderAdapter,
  params: MergeOrderParams
): Promise<MergeOrderResult> => {
  const sns = Array.from(
    new Set((params.orderSns || []).map(s => String(s ?? '').trim()).filter(Boolean))
  );
  if (sns.length < 2) {
    return fail('validate', '请至少选择两笔待支付订单进行合并', []);
  }
  if (sns.length > 20) {
    return fail('validate', '一次最多合并 20 笔订单', []);
  }

  // ① 地址
  let address: YishouAddress;
  try {
    // 指定地址已不存在时回退到第一个，不因账号地址变动而中断合并；
    // 只有账号完全没有地址才失败。
    const addresses = await adapter.getAddresses();
    const picked = (params.addressId
      ? addresses.find(item => item.addressId === params.addressId)
      : undefined) ?? addresses[0];
    if (!picked) {
      return fail('address', '一手账号没有收货地址，请先在 App 中添加', []);
    }
    address = picked;
  } catch (error) {
    return fail('address', `获取收货地址失败：${messageOf(error)}`, []);
  }

  // ①.5 SKU 预检：两笔订单含同款同规格时，第二笔 edit 会失败但订单已被关闭、
  // 商品未退回购物车（实测确认会丢件）。检测到冲突直接拒绝，不做任何 edit。
  const conflicts = await precheckSkuConflicts(adapter, sns);
  if (conflicts.length > 0) {
    const shown = conflicts.slice(0, 3).map(item => `${item.orderSns.join('、')}（${item.label}）`);
    const more = conflicts.length > 3 ? ` 等 ${conflicts.length} 处` : '';
    return fail(
      'validate',
      `所选订单含相同商品规格，合并会丢件，已阻止：${shown.join('；')}${more}。请先调整其中一笔的规格或数量后再合并。`,
      []
    );
  }

  // ② 逐笔 edit（串行、不可回滚）
  // 单笔失败不再中断：跳过该订单，用已成功 edit 的商品继续合并。
  // 真机探测证明 confirm/create 会静默忽略无货/缺失商品，剩余订单照常建单。
  const goodsNos: string[] = [];
  const editedSns: string[] = [];
  const skippedSns: string[] = [];
  const skipReasons: string[] = [];
  for (const sn of sns) {
    try {
      const nos = await adapter.editPendingOrderGoods(sn);
      goodsNos.push(...nos);
      editedSns.push(sn);
    } catch (error) {
      // 该订单 edit 失败：记录后继续下一笔，不回滚已成功的订单
      skippedSns.push(sn);
      skipReasons.push(`${sn}（${messageOf(error)}）`);
    }
  }

  // 一笔都没成功：没有可合并的商品，如实返回
  if (editedSns.length === 0) {
    return fail(
      'edit',
      `所选订单全部重新编辑失败（可能已支付/关闭）：${skipReasons.join('、')}。没有可合并的商品。`,
      editedSns,
      skippedSns
    );
  }
  const uniqueNos = Array.from(new Set(goodsNos.map(n => String(n).trim()).filter(Boolean)));

  // ③ 结算确认
  let ready: CheckoutReady;
  try {
    ready = await adapter.prepareMergedCheckout(uniqueNos, address);
  } catch (error) {
    return fail(
      'checkout',
      `合并结算失败：${messageOf(error)}。已退回购物车的商品需要手动处理。`,
      editedSns,
      skippedSns
    );
  }

  // ④ 建单
  const payTool = resolvePayTool(params.payTool || DEFAULT_PAY_TOOL, ready.payTools || []);
  try {
    const created = await adapter.createMergedOrder(ready.protocol, payTool);
    let expireAt: number | undefined;
    if (adapter.getOrderDetail) {
      try {
        const detail = await adapter.getOrderDetail(created.orderSn);
        expireAt = detail?.expireAt;
      } catch {
        // 回查失败不影响建单结果，忽略
      }
    }
    const skipNote = skippedSns.length
      ? `。${skippedSns.length} 笔订单（${skippedSns.join('、')}）编辑失败被跳过，仍保持原状，可能残留在购物车`
      : '';
    return {
      success: true,
      orderSn: created.orderSn,
      orderAmount: created.orderAmount ?? ready.goodsAmount,
      payTool: created.payTool || payTool,
      ...(expireAt ? { expireAt } : {}),
      mergedCount: editedSns.length,
      goodsCount: uniqueNos.length,
      editedSns,
      skippedSns,
      message: `成功合并 ${editedSns.length} 笔${skipNote}`,
    };
  } catch (error) {
    return fail('create', `合并建单失败：${messageOf(error)}`, editedSns, skippedSns);
  }
};

/** 统一提取错误信息 */
const messageOf = (error: unknown): string => {
  if (error instanceof StockCheckError) return error.message;
  if (error instanceof Error) return error.message;
  return '未知错误';
};
