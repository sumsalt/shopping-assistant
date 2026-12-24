/**
 * 自动下单（编排层 / 业务决策）
 *
 * 这一层只负责业务决策，不碰任何一手协议细节：
 *   - 挑地址、挑规格、按可售库存分配件数（能买多少买多少 + 多规格合单）
 *   - 把「买哪些规格、几件」交给适配器 prepareCheckout（加购→购物车→算折→结算一次做完）
 *   - 结算结果校验（库存削减 / 购物车残留）、失败语义、支付方式回落、清购物车
 *   - createOrder 用 prepareCheckout 返回的协议上下文建单
 *
 * selected 的三种形态、cart_id、selected_express、埋点 ID 全部由适配器协议层处理，
 * 这里完全不感知——换平台或改协议时编排层无需改动。
 *
 * 支付（微信小程序 / 支付宝 SDK）必须由人在 App 内完成，服务端只能把订单建出来锁住库存，
 * 因此目标是「尽最大可能在有货瞬间把单建出来」，然后立刻通知人去付款。
 *
 * 失败语义：
 * - retryable=true：当前没货 / 被抢完 / 规格下架，下一轮继续监控
 * - uncertain=true：建单请求中断（超时、5xx），订单可能已经生成，绝不能自动重试
 * - 其他：配置或登录态问题，任务应当停下并告警
 */

import { StockCheckError, StockCheckErrorType } from './types';
import type {
  AutoOrderConfig,
  AutoOrderItem,
  AutoOrderResult,
  AutoOrderStage,
  BatchCheckoutEntry,
  CheckoutLine,
  CheckoutReady,
  CheckoutSettledItem,
  ProductSkuResult,
  SkuInfo,
  YishouAddress,
  YishouCreateOrderData,
} from './types';

/** 订单详情里自动下单关心的字段（create 已返回金额，回查主要拿支付截止时间） */
export interface AutoOrderOrderBrief {
  /** 支付截止时间（毫秒时间戳） */
  expireAt?: number;
  /** 订单实际应付金额 */
  orderAmount?: number;
}

/** prepareCheckout 的入参：编排层只表达业务意图 */
export interface PrepareCheckoutInput {
  goodsId: string;
  goodsNo: string;
  lines: CheckoutLine[];
  address: YishouAddress;
}

/** 自动下单所需的最小适配器能力（协议细节已封装在适配器内部） */
export interface AutoOrderAdapter {
  /** 收货地址列表 */
  getAddresses(): Promise<YishouAddress[]>;
  /** 下单预检用的商品 SKU 列表（按 goods_id 查；实现走 bypass 闸门的时效敏感通道） */
  getOrderProductSkus(productId: string): Promise<ProductSkuResult>;
  /** 准备结算：加购 → 购物车明细 → 算折 → 结算确认，产出业务结论 + 不透明协议上下文 */
  prepareCheckout(input: PrepareCheckoutInput): Promise<CheckoutReady>;
  /** 用 prepareCheckout 的协议上下文建单 */
  createOrder(protocol: unknown, payTool: string): Promise<YishouCreateOrderData>;
  /** 放弃结算，清掉加购的商品 */
  discardCheckout(protocol: unknown): Promise<void>;
  /** 订单详情（回查支付截止时间），可选 */
  getOrderDetail?(orderSn: string): Promise<AutoOrderOrderBrief>;
}

/** 下单参数 */
export interface PlaceOrderParams {
  /** 商品 ID（goods_id） */
  goodsId: string;
  /** 商品货号（goods_no），收藏与下单入参用 */
  goodsNo: string;
  /** 自动下单配置 */
  config: AutoOrderConfig;
  /**
   * 只在这些规格中挑选（skuId 列表，优先于 config.sku）
   *
   * 传入后只会在这些规格里找有货的那个下单，不会回退到未选中的规格。
   */
  skus?: string[];
}

/** 预检结果（只准备结算 + 结算，不建单） */
export interface PrecheckOrderResult {
  success: boolean;
  message?: string;
  /** 命中的规格（多规格合单时为第一行） */
  sku?: string;
  skuLabel?: string;
  /** 下单明细（多规格合单时有多行） */
  items?: AutoOrderItem[];
  /** 购买件数（实际可买数量） */
  num?: number;
  /** 用户配置的购买件数 */
  requestedNum?: number;
  /** 库存不足，实际件数少于配置件数 */
  numReduced?: boolean;
  /** 商品金额 */
  goodsAmount?: number;
  /** 运费 */
  shippingFee?: number;
  /** 可用支付方式 */
  payTools?: string[];
  /** 收货地址文案 */
  addressText?: string;
  /** 失败阶段 */
  stage?: AutoOrderStage;
  /** 是否属于「暂时没货」 */
  retryable?: boolean;
}

/** 默认支付方式：微信（一手 App 走小程序支付，1 为支付宝） */
export const DEFAULT_AUTO_ORDER_PAY_TOOL = '4';

/** 单次最多购买件数（防止配置错误一下买一堆） */
export const MAX_AUTO_ORDER_NUM = 99;

/** 手动「一键下单」的件数上限：按规格循环分配，合计不超过此数 */
export const MANUAL_ORDER_MAX_NUM = 5;

/**
 * 建单失败后的冷却时长
 *
 * 一手对任何一次 create_order_v4 失败（含 500）都会写「订单支付中」临时锁，
 * 实测 3-5 分钟内同商品无法再下单。冷却期内继续检测、不重复建单。
 */
export const CREATE_LOCK_COOLDOWN_MS = 3 * 60_000;

/** 判断错误是否属于「暂时没货，可以继续等」 */
const isOutOfStockMessage = (message: string): boolean =>
  /库存不足|售罄|抢完|已售完|下架|补货|无货|已抢光|该规格|不存在/.test(message);

/**
 * 结算优惠变动后的重新结算间隔
 *
 * 平台在「确认结算 → 提交订单」之间会复核补贴/优惠，促销名额或档位一变就拒绝
 * 按旧价建单。这类失败还不算没货，下一轮重新走加购 + 结算即可拿到新价；
 * 但重试前必须重新准备结算，给 30 秒缓冲既避免 1 秒监控间隔下连续打建单接口，
 * 也不用像「订单支付中」锁单那样等满 3 分钟。
 */
export const DISCOUNT_RECHECK_COOLDOWN_MS = 30_000;

/** 判断错误是否属于「结算优惠变了，需要按新价重新结算」 */
const isDiscountChangedMessage = (message: string): boolean =>
  /补贴|优惠.{0,8}(变动|变化|调整)|优惠价格已重新计算/.test(message);

/** 判断错误是否属于登录态问题 */
const isAuthMessage = (message: string): boolean => /登录|token|未授权/i.test(message);

/** 判断错误是否属于「请求中断、结果未知」 */
const isUncertainError = (error: unknown): boolean => {
  if (error instanceof StockCheckError) {
    return (
      error.type === StockCheckErrorType.NETWORK_ERROR ||
      error.type === StockCheckErrorType.REQUEST_GATE_TIMEOUT
    );
  }
  return error instanceof Error && /超时|timeout|ECONNRESET|socket hang up/i.test(error.message);
};

/** 判断是否是一手服务端 5xx（建单 5xx 会留下「订单支付中」锁，不能自动重试） */
const isServerError = (error: unknown): boolean =>
  error instanceof StockCheckError &&
  error.type === StockCheckErrorType.API_ERROR &&
  /HTTP 请求失败: 5\d\d|服务异常|系统繁忙/.test(error.message);

/** 结算没给金额时用商品金额 + 运费估算（不含券/活动抵扣） */
const estimateAmount = (ready: CheckoutReady): number | undefined => {
  if (ready.goodsAmount === undefined) {
    return undefined;
  }
  return Math.round((ready.goodsAmount + (ready.shippingFee ?? 0)) * 100) / 100;
};

/**
 * 选一个结算认可的支付方式
 *
 * 结算返回的 payTools[] 才是该账号当前可用的方式（实测只有 1 支付宝 / 4 微信），
 * 配置里选的方式不可用时回落到微信，再不行用第一个，避免建单直接 400。
 */
const resolvePayTool = (configured: string, available: string[]): string => {
  if (available.length === 0 || available.includes(configured)) {
    return configured;
  }
  if (available.includes(DEFAULT_AUTO_ORDER_PAY_TOOL)) {
    return DEFAULT_AUTO_ORDER_PAY_TOOL;
  }
  return available[0];
};

/** 规范化购买件数（导出供累计件数判断复用） */
export const normalizeNum = (num?: number): number => {
  const value = Math.floor(Number(num ?? 1));
  if (!Number.isFinite(value) || value < 1) {
    return 1;
  }
  return Math.min(value, MAX_AUTO_ORDER_NUM);
};

/**
 * 本轮应当下单的件数
 *
 * - 非累计模式：始终按配置件数买。
 * - 累计模式（requireFullNum）：只买还差的数量，避免一轮买超导致凑不满或浪费。
 */
export const orderNumForRound = (
  config: AutoOrderConfig,
  orderedNum: number
): number => {
  const target = normalizeNum(config.num);
  if (!config.requireFullNum) return target;
  return Math.max(1, target - Math.max(0, Math.floor(orderedNum)));
};

/** 累计模式下是否已买够设定件数 */
export const isFullNumReached = (
  config: AutoOrderConfig,
  orderedNum: number
): boolean => Boolean(config.requireFullNum) && orderedNum >= normalizeNum(config.num);

/** 规格文案：蓝色 / L */
const skuLabelOf = (sku: SkuInfo): string =>
  [sku.color, sku.size].filter(Boolean).join(' / ') || sku.skuId;

/**
 * 按规格循环分配件数（round-robin）
 *
 * 每一轮在所有有货规格上各取 1 件，重复多轮直到凑满 requestedNum 或库存耗尽：
 * - 库存 [2,1,1]、要 5 件 → 买满全部 4 件（[2,1,1]）
 * - 库存 [3,3,3]、要 5 件 → [2,2,1]
 *
 * 自动下单与手动下单统一走这一套口径，不区分链路。
 */
const allocateItems = (
  candidates: SkuInfo[],
  requestedNum: number
): Array<{ sku: SkuInfo; num: number }> => {
  // 每个规格的可售库存（向下取整、负数视为 0）
  const stock = candidates.map(item => Math.max(0, Math.floor(Number(item.saleStock) || 0)));
  const take = candidates.map(() => 0);
  let remaining = requestedNum;

  // 循环分配：一轮给每个还有库存的规格各加 1 件，直到凑满或无货可加
  while (remaining > 0) {
    let addedThisRound = false;
    for (let i = 0; i < candidates.length && remaining > 0; i++) {
      if (stock[i] <= 0) continue;
      stock[i] -= 1;
      take[i] += 1;
      remaining -= 1;
      addedThisRound = true;
    }
    if (!addedThisRound) break;
  }

  return candidates
    .map((sku, i) => ({ sku, num: take[i] }))
    .filter(item => item.num > 0);
};

/** 结算明细 → 下单明细（规格文案用本次查到的 SKU 列表补齐） */
const toOrderItems = (
  settled: CheckoutSettledItem[],
  labelOf: Map<string, string>
): AutoOrderItem[] =>
  settled
    .filter(item => item.sku && item.num > 0)
    .map(item => ({ sku: item.sku, skuLabel: labelOf.get(item.sku) || item.sku, num: item.num }));

/** 构造失败结果 */
const failure = (
  stage: AutoOrderStage,
  message: string,
  extra: Partial<AutoOrderResult> = {}
): AutoOrderResult => ({
  success: false,
  stage,
  message,
  ...extra,
});

/** 结算准备后的中间态 */
interface PreparedOrder {
  address: YishouAddress;
  /** 下单明细（多规格合单时有多行） */
  items: AutoOrderItem[];
  /** 实际下单件数（已被库存削减） */
  num: number;
  /** 用户配置的件数 */
  requestedNum: number;
  /** 结算就绪结果（含不透明协议上下文，建单/清购物车都要用） */
  ready: CheckoutReady;
}

type PrepareOutcome =
  | { ok: true; prepared: PreparedOrder }
  | { ok: false; result: AutoOrderResult };

/**
 * 准备阶段：规格 → 地址 → 结算准备（适配器内部完成加购/购物车/算折/结算）
 *
 * 先查规格再取地址：规格级无货是最常见的失败（收藏夹通道尤其明显——商品级说有货，
 * 每个规格的 saleStock 却都是 0），先查能省掉一次取地址请求，失败阶段也更准确。
 *
 * 适配器 prepareCheckout 内部会自己清理失败时残留的购物车；
 * 这里只在「结算成功但业务校验不通过」时主动 discardCheckout。
 */
const prepareOrder = async (
  adapter: AutoOrderAdapter,
  params: PlaceOrderParams
): Promise<PrepareOutcome> => {
  const { goodsId, goodsNo, config, skus } = params;
  const requestedNum = normalizeNum(config.num);
  let num = requestedNum;
  const wantedSkus = (skus || []).filter(Boolean);
  let ready: CheckoutReady | null = null;
  let stage: AutoOrderStage = 'sku';

  try {
    // ① 规格：指定了 SKU 就只在这些里挑，否则全部规格都可参与。
    // 下单预检走适配器的 bypass 通道（order.checkout），不受闸门排队拖慢；
    // 库存监控的检测链路走闸门，两条链路互不影响。
    stage = 'sku';
    const skuResult = await adapter.getOrderProductSkus(goodsId);

    // 商品级闸门：停售 / 下架 / 缺货时，即便规格还挂着 sale_stock 也不下单。
    // 用 === false 严格判断，兼容未下发该字段的旧适配器（undefined 视为未知，不拦截）。
    if (skuResult.inStock === false) {
      return {
        ok: false,
        result: failure('sku', skuResult.stockMessage || '商品当前不可下单', {
          retryable: true,
          num: requestedNum,
        }),
      };
    }

    const candidates = wantedSkus.length
      ? skuResult.skuList.filter(item => wantedSkus.includes(item.skuId))
      : config.sku
        ? skuResult.skuList.filter(item => item.skuId === config.sku)
        : skuResult.skuList;

    const allocation = allocateItems(candidates, requestedNum);

    if (allocation.length === 0) {
      const hasFilter = wantedSkus.length > 0 || Boolean(config.sku);
      return {
        ok: false,
        result: failure('sku', hasFilter ? '所选规格当前都没有货' : '该商品当前没有可售规格', {
          retryable: true,
          num: requestedNum,
        }),
      };
    }

    num = allocation.reduce((total, item) => total + item.num, 0);
    const skuLabel = allocation.map(item => skuLabelOf(item.sku)).join('、');
    const addedSkus = new Set(allocation.map(item => item.sku.skuId));

    // ② 地址：优先用指定地址；指定地址已被删除/改 ID 时回退到第一个，
    //    避免账号地址变动就让自动下单整个失败。仅当账号完全无地址才报错。
    stage = 'address';
    const addresses = await adapter.getAddresses();
    const address = (config.addressId
      ? addresses.find(item => item.addressId === config.addressId)
      : undefined) ?? addresses[0];

    if (!address) {
      return {
        ok: false,
        result: failure('address', '一手账号没有收货地址，请先在 App 中添加', { num: requestedNum }),
      };
    }

    // ③ 结算准备：协议层一次做完加购 → 购物车明细 → 算折 → 结算确认
    stage = 'cart';
    ready = await adapter.prepareCheckout({
      goodsId,
      goodsNo,
      lines: allocation.map(item => ({ sku: item.sku.skuId, num: item.num })),
      address,
    });
    stage = 'confirm';

    const labelOf = new Map(skuResult.skuList.map(item => [item.skuId, skuLabelOf(item)]));
    const items = toOrderItems(ready.items, labelOf);
    const actualNum = ready.num > 0 ? ready.num : items.reduce((total, item) => total + item.num, 0);

    // 结算时一手会按剩余库存结算：只要还有可买件数就继续建单；
    // 完全没货才放弃，避免触发一手那边的锁单。
    if (ready.items.length === 0 || actualNum <= 0) {
      await adapter.discardCheckout(ready.protocol).catch(() => undefined);
      ready = null;
      return {
        ok: false,
        result: failure('confirm', '结算时该商品已无库存（可能刚被抢完）', {
          retryable: true,
          sku: allocation[0].sku.skuId,
          skuLabel,
          num,
        }),
      };
    }

    // 结算里出现本次没加购的规格、或件数比加购的还多，说明购物车有残留：清掉重来。
    const hasUnexpectedSku = items.some(item => !addedSkus.has(item.sku));
    if (hasUnexpectedSku || actualNum > num) {
      await adapter.discardCheckout(ready.protocol).catch(() => undefined);
      ready = null;
      return {
        ok: false,
        result: failure('confirm', '购物车存在残留商品，已清理，下一轮重新下单', {
          retryable: true,
          sku: allocation[0].sku.skuId,
          skuLabel,
          num,
        }),
      };
    }

    // 结算明细缺失时用计划明细兜底，保证结果里仍有规格与件数
    const finalItems =
      items.length > 0
        ? items
        : allocation.map(item => ({ sku: item.sku.skuId, skuLabel: skuLabelOf(item.sku), num: item.num }));

    return {
      ok: true,
      prepared: { address, items: finalItems, num: actualNum, requestedNum, ready },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // 结算成功之后才抛的异常，协议上下文已在手上，需要主动清理购物车
    if (ready) {
      await adapter.discardCheckout(ready.protocol).catch(() => undefined);
    }

    if (isAuthMessage(message)) {
      return { ok: false, result: failure(stage, `一手登录态失效：${message}`, { num }) };
    }
    if (isOutOfStockMessage(message)) {
      return { ok: false, result: failure(stage, message, { retryable: true, num }) };
    }
    return { ok: false, result: failure(stage, message, { num }) };
  }
};

/**
 * 执行一次自动下单
 */
export const placeAutoOrder = async (
  adapter: AutoOrderAdapter,
  params: PlaceOrderParams
): Promise<AutoOrderResult> => {
  const configuredPayTool = params.config.payTool || DEFAULT_AUTO_ORDER_PAY_TOOL;
  const prepared = await prepareOrder(adapter, params);

  if (!prepared.ok) {
    return prepared.result;
  }

  const { items, num, requestedNum, ready } = prepared.prepared;
  const skuLabel = items.map(item => item.skuLabel).join('、');
  const payTool = resolvePayTool(configuredPayTool, ready.payTools);

  try {
    const created = await adapter.createOrder(ready.protocol, payTool);

    // create_order_v4 已直接返回金额；回查订单详情只补支付截止时间，查不到不影响下单结果
    let expireAt: number | undefined;
    let orderAmount = created.orderAmount ?? estimateAmount(ready);

    if (adapter.getOrderDetail) {
      const detail = await adapter.getOrderDetail(created.orderSn).catch(() => undefined);
      expireAt = detail?.expireAt;
      orderAmount = detail?.orderAmount ?? orderAmount;
    }

    return {
      success: true,
      stage: 'done',
      orderSn: created.orderSn,
      orderAmount,
      payTool: created.payTool || payTool,
      sku: items[0]?.sku,
      skuLabel,
      items,
      num,
      requestedNum,
      numReduced: num < requestedNum,
      expireAt,
      message:
        num < requestedNum
          ? `已创建待付款订单（库存不足，按实际可买 ${num} 件下单）`
          : '已创建待付款订单',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // 建单失败时购物车里还留着刚加的商品，不清理的话下一轮加购会累加数量，可能买多件。
    // 结果未知（超时/中断）时先不动，避免干扰可能已经存在的订单。
    if (!isUncertainError(error)) {
      await adapter.discardCheckout(ready.protocol).catch(() => undefined);
    }

    if (isAuthMessage(message)) {
      return failure('create', `一手登录态失效：${message}`, { num });
    }
    if (isUncertainError(error)) {
      return failure('create', `建单请求中断，订单可能已生成，请到 App 核对：${message}`, {
        uncertain: true,
        cooldownMs: CREATE_LOCK_COOLDOWN_MS,
        num,
      });
    }
    // 建单 5xx：一手会在服务端写入「订单支付中」临时锁，几分钟内同商品无法再下单
    if (isServerError(error)) {
      return failure(
        'create',
        `建单返回服务端错误，订单未确认且可能已触发锁单（3-5 分钟内同商品无法再下单），请先到 App「我的订单」核对：${message}`,
        { uncertain: true, cooldownMs: CREATE_LOCK_COOLDOWN_MS, num }
      );
    }
    if (isOutOfStockMessage(message)) {
      return failure('create', message, { retryable: true, cooldownMs: CREATE_LOCK_COOLDOWN_MS, num });
    }
    // 优惠变动不是没货，商品仍在架；下一轮重新结算拿新价即可，不必停任务
    if (isDiscountChangedMessage(message)) {
      return failure('create', message, {
        retryable: true,
        cooldownMs: DISCOUNT_RECHECK_COOLDOWN_MS,
        num,
      });
    }
    return failure('create', message, { cooldownMs: CREATE_LOCK_COOLDOWN_MS, num });
  }
};

/**
 * 预检：完整走一遍「规格 → 地址 → 结算准备」，然后清掉购物车
 *
 * 用来在创建监控任务前确认参数正确、大概多少钱，不会生成订单。
 */
export const precheckAutoOrder = async (
  adapter: AutoOrderAdapter,
  params: PlaceOrderParams
): Promise<PrecheckOrderResult> => {
  const prepared = await prepareOrder(adapter, params);

  if (!prepared.ok) {
    return {
      success: false,
      message: prepared.result.message,
      stage: prepared.result.stage,
      retryable: prepared.result.retryable,
    };
  }

  const { address, items, num, requestedNum, ready } = prepared.prepared;
  const skuLabel = items.map(item => item.skuLabel).join('、');
  const detail = items.map(item => `${item.skuLabel} × ${item.num}`).join('、');

  // 预检不建单，把购物车清干净
  await adapter.discardCheckout(ready.protocol).catch(() => undefined);

  return {
    success: true,
    sku: items[0]?.sku,
    skuLabel,
    items,
    num,
    requestedNum,
    numReduced: num < requestedNum,
    goodsAmount: ready.goodsAmount,
    shippingFee: ready.shippingFee,
    payTools: ready.payTools,
    addressText: [address.area, address.address].filter(Boolean).join(' '),
    message:
      num < requestedNum
        ? `库存不足，将按 ${num} 件下单（${detail}）`
        : `可以下单（${detail}，共 ${num} 件）`,
  };
};

/** 批量折扣自动下单：每个商品固定购买的件数 */
export const BATCH_AUTO_ORDER_NUM = 5;

/** 批量下单所需的能力（在自动下单能力之上增加多商品合并结算） */
export interface BatchAutoOrderAdapter extends AutoOrderAdapter {
  /** 批量准备结算：多个商品分别加购 → 一次结算确认，合并为一笔订单 */
  prepareBatchCheckout(entries: BatchCheckoutEntry[], address: YishouAddress): Promise<CheckoutReady>;
}

/** 批量下单的商品入参 */
export interface BatchOrderGoods {
  goodsId: string;
  goodsNo?: string;
}

/** 批量下单参数 */
export interface BatchAutoOrderParams {
  goods: BatchOrderGoods[];
  /** 支付方式，默认微信 */
  payTool?: string;
  /** 收货地址 ID，缺省用账号默认地址 */
  addressId?: string;
}

/** 批量下单中实际进入订单的单个商品摘要 */
export interface BatchAutoOrderGoodsResult {
  goodsId: string;
  goodsNo: string;
  /** 该商品分配的总件数（库存不足时可能少于 5 件） */
  num: number;
  /** 规格明细 */
  items: AutoOrderItem[];
  /** 规格文案 */
  skuLabel: string;
}

/** 批量下单结果 */
export interface BatchAutoOrderResult {
  success: boolean;
  stage: AutoOrderStage;
  /** 说明 / 错误原因 */
  message?: string;
  orderSn?: string;
  orderAmount?: number;
  payTool?: string;
  /** 支付截止时间（毫秒时间戳） */
  expireAt?: number;
  /** 实际进入订单的商品（结算时被静默忽略的无货商品不含在内） */
  orderedGoods?: BatchAutoOrderGoodsResult[];
  /** 查规格阶段被跳过的商品（无货 / 无可售规格） */
  skipped?: Array<{ goodsId: string; message: string }>;
  /** 可重试：暂时没货 / 被抢完，下一轮继续 */
  retryable?: boolean;
  /** 结果未知：建单请求中断 / 5xx，订单可能已生成，绝不能自动重试 */
  uncertain?: boolean;
}

/**
 * 批量折扣自动下单：多个商品合并成一笔订单
 *
 * 与 placeAutoOrder 的区别：
 * - 每个商品各自查规格、按固定 5 件分配（多规格轮询分配、库存不足按实际可买）；
 * - 所有商品统一交给适配器 prepareBatchCheckout，一次结算 + 一次建单；
 * - 单个商品无货 / 未进入结算时跳过它，其余商品仍可成单。
 */
export const placeBatchAutoOrder = async (
  adapter: BatchAutoOrderAdapter,
  params: BatchAutoOrderParams
): Promise<BatchAutoOrderResult> => {
  const configuredPayTool = params.payTool || DEFAULT_AUTO_ORDER_PAY_TOOL;

  // 去重、去空：同一商品一单只买一次
  const seenIds = new Set<string>();
  const goodsList: Array<{ goodsId: string; goodsNo: string }> = [];
  for (const item of params.goods || []) {
    const goodsId = String(item?.goodsId ?? '').trim();
    const goodsNo = String(item?.goodsNo ?? '').trim();
    if (!goodsId || seenIds.has(goodsId)) continue;
    seenIds.add(goodsId);
    goodsList.push({ goodsId, goodsNo });
  }
  if (goodsList.length === 0) {
    return { success: false, stage: 'sku', message: '没有可下单的商品' };
  }

  // ① 地址：与单商品自动下单一致，指定地址失效时回退第一个
  let address: YishouAddress | undefined;
  try {
    const addresses = await adapter.getAddresses();
    address =
      (params.addressId ? addresses.find(item => item.addressId === params.addressId) : undefined) ??
      addresses[0];
    if (!address) {
      return { success: false, stage: 'address', message: '一手账号没有收货地址，请先在 App 中添加' };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, stage: 'address', message: `获取收货地址失败：${message}` };
  }

  // ② 逐个商品查规格并按 5 件分配
  const entries: BatchCheckoutEntry[] = [];
  const planned = new Map<string, BatchAutoOrderGoodsResult>();
  const labelMap = new Map<string, string>();
  const skipped: Array<{ goodsId: string; message: string }> = [];

  for (const goods of goodsList) {
    try {
      const skuResult = await adapter.getOrderProductSkus(goods.goodsId);
      if (skuResult.inStock === false) {
        skipped.push({
          goodsId: goods.goodsId,
          message: skuResult.stockMessage || '商品当前不可下单',
        });
        continue;
      }

      const allocation = allocateItems(skuResult.skuList, BATCH_AUTO_ORDER_NUM);
      if (allocation.length === 0) {
        skipped.push({ goodsId: goods.goodsId, message: '该商品当前没有可售规格' });
        continue;
      }

      for (const sku of skuResult.skuList) {
        labelMap.set(sku.skuId, skuLabelOf(sku));
      }

      const items: AutoOrderItem[] = allocation.map(item => ({
        sku: item.sku.skuId,
        skuLabel: skuLabelOf(item.sku),
        num: item.num,
      }));
      const num = items.reduce((total, item) => total + item.num, 0);
      entries.push({
        goodsId: goods.goodsId,
        goodsNo: goods.goodsNo,
        lines: allocation.map(item => ({ sku: item.sku.skuId, num: item.num })),
      });
      planned.set(goods.goodsId, {
        goodsId: goods.goodsId,
        goodsNo: goods.goodsNo,
        num,
        items,
        skuLabel: items.map(item => item.skuLabel).join('、'),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      skipped.push({ goodsId: goods.goodsId, message });
    }
  }

  if (entries.length === 0) {
    return {
      success: false,
      stage: 'sku',
      message: '本批商品当前均无可售规格',
      retryable: true,
      skipped,
    };
  }

  // ③ 一次批量结算准备：适配器内部完成多商品加购 + 合并结算确认
  let ready: CheckoutReady;
  try {
    ready = await adapter.prepareBatchCheckout(entries, address);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      stage: 'confirm',
      message,
      ...(isOutOfStockMessage(message) ? { retryable: true } : {}),
      skipped,
    };
  }

  if (ready.items.length === 0 || ready.num <= 0) {
    await adapter.discardCheckout(ready.protocol).catch(() => undefined);
    return {
      success: false,
      stage: 'confirm',
      message: '结算时本批商品已无库存（可能刚被抢完）',
      retryable: true,
      skipped,
    };
  }

  // ④ 建单：失败语义与单商品自动下单保持一致
  const payTool = resolvePayTool(configuredPayTool, ready.payTools || []);
  try {
    const created = await adapter.createOrder(ready.protocol, payTool);

    let expireAt: number | undefined;
    let orderAmount = created.orderAmount ?? estimateAmount(ready);
    if (adapter.getOrderDetail) {
      const detail = await adapter.getOrderDetail(created.orderSn).catch(() => undefined);
      expireAt = detail?.expireAt;
      orderAmount = detail?.orderAmount ?? orderAmount;
    }

    // 实际进入订单的商品：以结算认可的 goods_id 为准；适配器未返回时按本批全部商品
    const settledGoods = new Set(
      ready.settledGoods && ready.settledGoods.length > 0
        ? ready.settledGoods
        : entries.map(entry => entry.goodsId)
    );
    const orderedGoods: BatchAutoOrderGoodsResult[] = [];
    for (const entry of entries) {
      const item = planned.get(entry.goodsId);
      if (item && settledGoods.has(item.goodsId)) {
        orderedGoods.push(item);
      }
    }

    return {
      success: true,
      stage: 'done',
      orderSn: created.orderSn,
      orderAmount,
      payTool: created.payTool || payTool,
      expireAt,
      orderedGoods,
      skipped,
      message: `已创建待付款订单（${orderedGoods.length} 个商品）`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // 结果未知时不动购物车（可能已生成订单）；其他失败清掉本批加购
    if (!isUncertainError(error)) {
      await adapter.discardCheckout(ready.protocol).catch(() => undefined);
    }

    if (isAuthMessage(message)) {
      return { success: false, stage: 'create', message: `一手登录态失效：${message}`, skipped };
    }
    if (isUncertainError(error)) {
      return {
        success: false,
        stage: 'create',
        message: `建单请求中断，订单可能已生成，请到 App 核对：${message}`,
        uncertain: true,
        skipped,
      };
    }
    if (isServerError(error)) {
      return {
        success: false,
        stage: 'create',
        message: `建单返回服务端错误，订单未确认且可能已触发锁单（3-5 分钟内同商品无法再下单），请先到 App「我的订单」核对：${message}`,
        uncertain: true,
        skipped,
      };
    }
    if (isOutOfStockMessage(message)) {
      return { success: false, stage: 'create', message, retryable: true, skipped };
    }
    if (isDiscountChangedMessage(message)) {
      return { success: false, stage: 'create', message, retryable: true, skipped };
    }
    return { success: false, stage: 'create', message, skipped };
  }
};
