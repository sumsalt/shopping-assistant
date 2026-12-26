/**
 * Tab商品列表监控 - 监控Tab商品列表变化并发送邮件通知
 */

import { YishouAdapter } from './adapters';
import type { AdapterConfig } from './adapters/types';
import type { CollectionStockCheckResult, CollectionStockResult } from './types';
import { sleepInterruptible } from './utils/async';
import {
  sendTabEmail,
  createTabChangeTemplate,
  configureEmailService,
  configureTabEmailService,
  loadEmailConfigFromEnv,
  loadTabEmailConfigFromEnv,
} from './email';
// SMTP 配置来自环境变量（SMTP_PASS 等），代码里不保存授权码
const emailConfig = loadEmailConfigFromEnv();
if (emailConfig) {
  configureEmailService(emailConfig);
}

// Tab 提醒可以用独立发件账号（TAB_SMTP_USER，例如 foxmail 别名），未配置则沿用默认账号
const tabEmailConfig = loadTabEmailConfigFromEnv();
if (tabEmailConfig) {
  configureTabEmailService(tabEmailConfig);
}

/**
 * Tab监控配置
 */
export interface TabMonitorConfig {
  /** 循环间隔时间（秒），默认 5 秒（每轮抓取首页） */
  interval?: number;
  /** 循环总时长（秒），不传则无限循环 */
  duration?: number;
  /** 平台认证配置 */
  adapterConfig?: AdapterConfig;
  /**
   * 监控来源：
   * - tab（默认）：H5 Tab 商品列表接口
   * - coupon：App 优惠券商品列表接口（按 couponId 拉取）
   */
  source?: 'tab' | 'coupon';
  /** 优惠券 ID（source === 'coupon' 时必填） */
  couponId?: string;
  /** Tab ID */
  tabId: string;
  /** 页码，默认为1 */
  page?: number;
  /** 每页数量，默认为20 */
  pageSize?: number;
  /**
   * 每抓取多少次首页后执行一次全量抓取（默认 20 次）
   *
   * 常规轮次只抓首页（第 1 页）；累计每抓满 N 次首页，下一轮补抓剩余页做一次
   * 全量抓取（最多 MAX_TAB_FULL_SCAN_PAGE_COUNT 页），用于全量对比与在售状态对账。
   * 值会被归一化到 >= 1。
   */
  fullScanEvery?: number;
  /** 排序方式，默认为1 */
  sort?: number;
  /** 最低价格，默认为0 */
  minPrice?: number;
  /** 最高价格，默认为0 */
  maxPrice?: number;
  /**
   * 监控模式：
   * - accumulate（默认）：任务内记住所有出现过的商品，累计新商品达到阈值才提醒，反复上下架不重复提醒
   * - diff：每轮与上一轮对比，新增 + 下架数量达到阈值就提醒
   */
  mode?: TabMonitorMode;
  /** 触发提醒的阈值（accumulate 下是累计新增数，diff 下是单轮变化数，默认10） */
  minChangeCount?: number;
  /**
   * 每天重建基线的时刻列表（本地时间 "HH:mm"，支持分钟粒度）。
   * 默认 ['04:00', '16:40']（凌晨 4 点和下午 4 点 40 分）。
   *
   * 任务跨天运行时，每天到这些点会清空已见记录并重新全量抓取，
   * 以当下在售的商品作为新一轮的起点：期间已下架的商品被移出记录，
   * 之后重新上架会再次计入新商品。
   * 可配置一个或多个时刻；优先级高于旧字段 dailyResetHour / dailyResetHours。
   */
  dailyResetTimes?: string[];
  /**
   * 每天重建基线的时刻列表（本地时间 0-23 整点，旧配置兼容）。
   * 新任务请用 dailyResetTimes（支持分钟）；仅在未传 dailyResetTimes 时生效。
   */
  dailyResetHours?: number[];
  /**
   * 每天重建基线的单个整点（本地时间 0-23，旧配置兼容）。
   * 仅在未传 dailyResetTimes / dailyResetHours 时生效。
   */
  dailyResetHour?: number;
  /** 是否启用每日重建基线，默认开启 */
  dailyResetEnabled?: boolean;
  /**
   * 首次启动时是否翻页抓取全部商品来建立完整基线（仅累计模式使用）
   *
   * 打开后初始化会一直翻页到空页为止（最多 MAX_TAB_FULL_SCAN_PAGE_COUNT 页），
   * 把 Tab 里已有的商品全部记为「已见」；续跑时不要打开，
   * 否则每次重启都要全量翻一遍。
   */
  fullInitialScan?: boolean;
  /** 续跑时已记录过的商品（含首次发现时间） */
  initialSeenProducts?: TabSeenProduct[];
  /** 续跑时已记录过的商品 ID（兼容旧任务，只有 ID 没有时间） */
  initialSeenProductIds?: string[];
  /** 续跑时的已检测次数（重启后继续累加，避免进度归零） */
  initialCheckCount?: number;
  /** 续跑时的已通知次数 */
  initialDetectedCount?: number;
  /** 任务 ID（用于全局请求闸门的公平调度） */
  taskId?: string;
  /**
   * 店铺黑名单（供应商标识集合）的读取函数
   *
   * 每轮抓取前调用一次，返回需要过滤掉的 supplyId：
   * - 命中黑名单的商品不参与比对、不记入累计商品、不触发提醒
   * - 传函数而不是数组，是为了让用户在任务运行中把店铺加入黑名单后立即生效
   */
  getBlacklistedSuppliers?: () => string[] | Promise<string[]>;
  /**
   * 手动全量抓取请求的读取函数（可选）
   *
   * 运行中每秒轮询一次；返回 true 表示收到一次请求（读取方应同时清掉标记）。
   * 收到后主循环立刻抓全部页、以当前在售商品重建一次基线：
   * 新商品只记入已见集合，不进待提醒队列，也不发邮件。
   * 任务停止时也可以留着请求，下次续跑的第一轮会先执行它。
   */
  consumeFullScanRequest?: () => boolean | Promise<boolean>;
  /**
   * 每翻完一页的回调（仅常规监控轮次触发，可选）
   *
   * 初始化基线、每日重建、手动全量抓取不触发，只在这几类之外的主循环
   * （含因新商品触发的补抓页）逐页调用；回调按页顺序串行 await，
   * 传入已去重、已过滤黑名单店铺的本页商品，用于按页筛选并自动下单。
   */
  onPageScanned?: (items: CollectionStockResult[]) => void | Promise<void>;
}

/**
 * 任务内记录过的商品（用于「查看累计商品」按首次发现时间倒序展示）
 */
export interface TabSeenProduct {
  /** 商品 ID */
  productId: string;
  /** 商品名称 */
  productName: string;
  /** 商品货号（一手接口的 goods_no，用于跳转系统内 SKU 详情页） */
  productNo?: string;
  /** 不带店铺名的商品名称（接口 goods_name_without_brand_name，用于卡片展示） */
  shortName?: string;
  /** 价格（拿货价） */
  price: number;
  /** 原价（划线价/门市价，高于拿货价时可用于展示折扣） */
  originalPrice?: number;
  /** 商品图片 */
  productImage?: string;
  /** 商品链接 */
  productUrl?: string;
  /** 供应商标识（用于店铺黑名单） */
  supplyId?: string;
  /** 店铺名称（一手接口的 brand_name，多数情况下就是档口/店铺名） */
  shopName?: string;
  /** 市场名称（辅助识别店铺） */
  marketName?: string;
  /**
   * 抓取时的有货状态（一手 is_stockout / is_on_sale / goods_status 判定）
   *
   * 老记录没有该字段，按「未知」展示，不做补查——列表接口本身带这些字段，
   * 后续新抓的条目自然就有。
   */
  inStock?: boolean;
  /**
   * 抓取时的收藏状态（一手 collect_id 原样）
   *
   * `"0"` 表示未收藏，非 0 表示已收藏；老记录没有该字段，按「未知」展示，
   * 不做补查——列表接口本身带这个字段，后续新抓的条目自然就有。
   */
  collectId?: string;
  /** 首次发现时间（ISO 字符串，落盘后仍可读） */
  firstSeenAt: string;
}

/**
 * 监控任务
 */
export interface TabMonitorTask {
  /** 收件人邮箱地址 */
  recipient: string;
  /** 邮件主题（可选） */
  subject?: string;
  /** Tab 名称（可选，用于邮件标题） */
  tabName?: string;
}

/**
 * Tab 监控模式
 */
export type TabMonitorMode = 'accumulate' | 'diff';

/** 全量抓取时最多翻多少页（每页 40 条，200 页约 8000 个商品） */
export const MAX_TAB_FULL_SCAN_PAGE_COUNT = 200;

/** 默认检测间隔（秒）：每轮抓取首页 */
export const DEFAULT_TAB_INTERVAL_SECONDS = 5;

/** 默认每抓取多少次首页后执行一次全量抓取 */
export const DEFAULT_TAB_FULL_SCAN_EVERY = 20;

/**
 * 全量抓取周期归一：未配置 / 非法按默认 20 次；低于 1 抬到 1
 */
export const normalizeTabFullScanEvery = (value: unknown): number => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return DEFAULT_TAB_FULL_SCAN_EVERY;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TAB_FULL_SCAN_EVERY;
  }
  return Math.max(1, Math.floor(parsed));
};

/** 任务内最多记录多少个商品详情（去重仍按全部 ID 进行，超出后只记 ID 不再记详情） */
export const MAX_TAB_SEEN_PRODUCTS = 10000;

/**
 * 商品去重键：优先用一手货号 goods_no（productNo），缺失时退回商品 ID。
 *
 * 一手商品重新上架会换 goods_id（productId），但 goods_no 不变；若按 productId 去重，
 * 重新上架的同款会被当成新商品重复记录。用命名空间前缀区分两类键，避免某商品的
 * productNo 恰好等于另一商品的 productId 时误合并。
 */
export const tabDedupeKey = (item: { productId: string; productNo?: string }): string => {
  const no = String(item.productNo ?? '').trim();
  return no ? `no:${no}` : `id:${item.productId}`;
};

/**
 * 已见商品的在售状态同步（纯函数，便于单测）
 *
 * 两种口径：
 * - `full: true`（完整全量快照）：列表里出现的商品按**条目自身状态**判定
 *   （inStock 来自 is_apply_replenishment / is_stockout / is_on_sale / goods_status）；
 *   本次全量未出现的已见商品视为下架/无货，重新出现的按条目状态恢复有货。
 *   优惠券列表会返回售罄商品（`is_apply_replenishment=3`），这些商品仍在列表里但
 *   条目本身是 `inStock=false`，因此必须按条目状态，不能只凭「是否出现」。
 * - `full: false`（部分页抓取 / 全量被页数上限截断）：只同步本次抓到的商品，
 *   未出现的已见商品保持原状，避免把后面页的在售商品误标为无货。
 *
 * @param seenProducts 历史已见商品（会被原地更新 inStock）
 * @param items 本次抓到的商品列表（带各自的有货状态）
 * @param options.full 是否为完整全量快照，默认 true
 * @returns 发生状态变化的商品增量更新（未变化的不会产生）
 */
export const reconcileSeenStock = (
  seenProducts: TabSeenProduct[],
  items: Array<{ productId: string; productNo?: string; inStock?: boolean }>,
  options: { full?: boolean } = {}
): TabSeenStockUpdate[] => {
  const full = options.full ?? true;
  const inStockByKey = new Map<string, boolean>();
  for (const item of items) {
    // 列表条目缺省按有货处理（与旧口径兼容）；明确的 false 才视为无货
    inStockByKey.set(tabDedupeKey(item), item.inStock !== false);
  }

  const updates: TabSeenStockUpdate[] = [];

  for (const record of seenProducts) {
    const key = tabDedupeKey(record);
    const present = inStockByKey.has(key);
    if (!present && !full) {
      continue;
    }
    const inStock = present ? Boolean(inStockByKey.get(key)) : false;
    if (record.inStock === inStock) {
      continue;
    }
    record.inStock = inStock;
    updates.push({ key, inStock });
  }

  return updates;
};

/**
 * Tab 新商品提醒信息（累计模式）
 *
 * 任务内按商品 ID 去重累积：同一商品反复上下架只会被记一次，不会重复提醒。
 */
export interface TabAccumulateChangeInfo {
  mode: 'accumulate';
  /** 本次提醒的新商品（累计达到阈值时一次性推送） */
  newProducts: CollectionStockResult[];
  /** 当前在架商品总数 */
  currentTotal: number;
  /** 任务累计记录过的商品数（去重） */
  seenTotal: number;
}

/**
 * Tab 列表变化信息（逐轮对比模式）
 */
export interface TabDiffChangeInfo {
  mode: 'diff';
  /** 变化类型 */
  changeType: 'list_changed' | 'count_changed' | 'both';
  /** 变化前商品总数 */
  previousTotal: number;
  /** 变化后商品总数 */
  currentTotal: number;
  /** 本轮新增商品 */
  newProducts: CollectionStockResult[];
  /** 本轮下架商品 */
  removedProducts: CollectionStockResult[];
}

/**
 * 提醒内容：累计模式给新商品，对比模式给本轮增删
 */
export type TabChangeInfo = TabAccumulateChangeInfo | TabDiffChangeInfo;

/**
 * 监控结果
 */
export interface TabMonitorResult {
  /** Tab ID */
  tabId: string;
  /** 是否推送了新商品提醒 */
  detected: boolean;
  /** 新商品信息（推送时） */
  changeInfo?: TabChangeInfo;
  /** 发送邮件是否成功 */
  emailSent?: boolean;
  /** 错误信息 */
  error?: string;
  /** 检测次数 */
  checkCount: number;
  /** 错误次数 */
  errorCount?: number;
}

/**
 * 监控进度信息
 */
export interface TabMonitorProgress {
  /** 当前已运行时间（秒） */
  elapsedTime: number;
  /** 总时长（秒） */
  duration?: number;
  /** 进度百分比 */
  progress?: number;
  /** 已检测次数 */
  checkCount: number;
  /** 已推送提醒次数 */
  detectedCount: number;
  /** 当前商品总数 */
  currentTotal: number;
  /** 累计记录过的商品数（去重） */
  seenTotal: number;
  /** 本轮首次出现的商品（用于落盘到任务的已见集合，含首次发现时间） */
  newlySeenProducts?: TabSeenProduct[];
  /**
   * 全量抓取后在售状态对账产生的增量更新
   *
   * Tab/优惠券列表接口只返回有货商品，无法从单条数据判断下架；
   * 一次成功的全量抓取等价于「当前在售全量快照」，历史见过但本次全量
   * 未出现的商品视为无货，重新出现的恢复有货。持久化层按 key 更新
   * seenProducts 里对应记录的 inStock，前端据此显示无货标记。
   */
  stockUpdates?: TabSeenStockUpdate[];
  /**
   * 是否以本轮结果整体替换已见集合（每日重建基线时为 true）
   *
   * 持久化层收到 true 要先清空旧的 seenProductIds / seenProducts，
   * 否则「清空重新开始」只是内存里的假象，重启后旧记录又会被读回来。
   */
  resetSeen?: boolean;
  /**
   * 本次进度对应的是一次手动全量抓取（卡片上点「全量抓取」触发）
   *
   * 前端据此把按钮从「抓取中」切回「全量抓取」并提示抓到了多少条；
   * error 有值表示这次抓取失败（页面数据保持不变）。
   */
  manualScan?: TabManualScanProgress;
}

/** 手动全量抓取的结果摘要 */
export interface TabManualScanProgress {
  /** 本次全量抓到的商品数（去重、已过滤黑名单） */
  scanned: number;
  /** 本次新记入已见集合的商品数 */
  added: number;
  /** 实际翻页数 */
  pagesFetched: number;
  /** 失败原因；成功时为空 */
  error?: string;
}

/**
 * 进度回调函数类型
 */
/**
 * 全量对账后单条商品的在售状态更新（增量，供上层落盘到 seenProducts）
 */
export interface TabSeenStockUpdate {
  /** 商品去重键（dedupeKey 结果：no:货号 / id:商品ID） */
  key: string;
  /** 对账后的有货状态 */
  inStock: boolean;
}

export type TabProgressCallback = (progress: TabMonitorProgress) => void;

/**
 * 监控结果回调函数类型
 */
export type TabResultCallback = (result: TabMonitorResult) => void;

/**
 * 比较两次商品列表的差异（逐轮对比模式使用）
 *
 * @param previousList 上一轮的商品列表
 * @param currentList 本轮的商品列表
 * @returns 变化信息；无任何变化时返回 null
 */
const compareProductLists = (
  previousList: CollectionStockResult[],
  currentList: CollectionStockResult[]
): Omit<TabDiffChangeInfo, 'mode'> | null => {
  const previousIds = new Set(previousList.map(item => item.productId));
  const currentIds = new Set(currentList.map(item => item.productId));

  const previousTotal = previousList.length;
  const currentTotal = currentList.length;

  const countChanged = previousTotal !== currentTotal;
  const newIds = [...currentIds].filter(id => !previousIds.has(id));
  const removedIds = [...previousIds].filter(id => !currentIds.has(id));
  const listChanged = newIds.length > 0 || removedIds.length > 0;

  if (!countChanged && !listChanged) {
    return null;
  }

  const currentMap = new Map(currentList.map(item => [item.productId, item]));
  const previousMap = new Map(previousList.map(item => [item.productId, item]));

  const newProducts = newIds.map(id => currentMap.get(id)!);
  const removedProducts = removedIds.map(id => previousMap.get(id)!);

  let changeType: TabDiffChangeInfo['changeType'] = 'both';
  if (countChanged && !listChanged) {
    changeType = 'count_changed';
  } else if (!countChanged && listChanged) {
    changeType = 'list_changed';
  }

  return {
    changeType,
    previousTotal,
    currentTotal,
    newProducts,
    removedProducts,
  };
};

/**
 * 循环监控Tab商品列表并发送新商品提醒
 *
 * 判定规则：任务内记住所有出现过的商品 ID，只有「从没见过的商品」才算新商品；
 * 累计新商品数达到 minChangeCount 时推送一次，邮件只列新商品，不关心下架。
 * 因此同一商品反复上下架不会被反复提醒。
 *
 * @param task 监控任务
 * @param config 监控配置
 * @param progressCallback 进度回调（可选）
 * @param resultCallback 结果回调（可选）
 * @returns Promise<TabMonitorResult> 监控结果
 *
 * @example
 * ```typescript
 * import { monitorTabList } from './tab-list-monitor';
 *
 * // 启动监控
 * const result = await monitorTabList(
 *   {
 *     recipient: 'user@example.com',
 *     subject: 'Tab商品列表变化提醒',
 *     tabName: '羽绒服专区'
 *   },
 *   {
 *     tabId: '146453',
 *     interval: 60, // 每 1 分钟检查一次
 *     duration: 7 * 24 * 60 * 60, // 默认最多运行 7 天
 *     adapterConfig: { uid: 'xxx', token: 'xxx' }
 *   },
 *   (progress) => {
 *     console.log(`进度: ${progress.progress}%, 当前商品数: ${progress.currentTotal}`);
 *   },
 *   (result) => {
 *     console.log(`检测到变化: ${result.detected ? '是' : '否'}`);
 *   }
 * );
 * ```
 */
export const monitorTabList = async (
  task: TabMonitorTask,
  config: TabMonitorConfig,
  progressCallback?: TabProgressCallback,
  resultCallback?: TabResultCallback
): Promise<TabMonitorResult> => {
  const { promise } = createCancellableTabMonitor(task, config, progressCallback, resultCallback);
  return promise;
};

/**
 * 创建可取消的Tab监控
 *
 * @param task 监控任务
 * @param config 监控配置
 * @param progressCallback 进度回调（可选）
 * @param resultCallback 结果回调（可选）
 * @returns AbortController 和 Promise，可以用于取消监控
 *
 * @example
 * ```typescript
 * const { controller, promise } = createCancellableTabMonitor(
 *   {
 *     recipient: 'user@example.com',
 *     tabName: '羽绒服专区'
 *   },
 *   {
 *     tabId: '146453',
 *     interval: 60
 *   }
 * );
 *
 * // 10分钟后取消监控
 * setTimeout(() => {
 *   controller.abort();
 * }, 600000);
 *
 * const result = await promise;
 * ```
 */
export const createCancellableTabMonitor = (
  task: TabMonitorTask,
  config: TabMonitorConfig,
  progressCallback?: TabProgressCallback,
  resultCallback?: TabResultCallback
) => {
  const controller = new AbortController();
  const { signal } = controller;

  // 闸门身份由每次 HTTP 请求自带的账号快照决定；检测走 monitor.tab flow（闸门限流）
  const promise = (async (): Promise<TabMonitorResult> => {
    const {
      interval = DEFAULT_TAB_INTERVAL_SECONDS,
      duration = 7 * 24 * 60 * 60,
      adapterConfig = {},
      source = 'tab',
      couponId,
      tabId,
      page = 1,
      pageSize = 40,
      fullScanEvery: rawFullScanEvery,
      sort = 1,
      minPrice = 0,
      maxPrice = 0,
      minChangeCount = 2,
      initialCheckCount = 0,
      initialDetectedCount = 0,
      dailyResetTimes,
      dailyResetHours,
      dailyResetHour,
      dailyResetEnabled = true,
    } = config;

    // 校验参数
    if (!tabId) {
      throw new Error('Tab ID 不能为空');
    }

    // 优惠券来源必须带券 ID；tabId 在 coupon 模式下由调用方填成券 ID 作标识，仍不能空
    if (source === 'coupon' && !couponId) {
      throw new Error('优惠券 ID 不能为空');
    }

    if (!task.recipient) {
      throw new Error('收件人邮箱地址不能为空');
    }

    if (interval <= 0) {
      throw new Error('循环间隔时间必须大于 0');
    }

    if (duration !== undefined && duration <= 0) {
      throw new Error('循环总时长必须大于 0');
    }

    // 监控模式：老任务没有该字段，按累计模式处理（与线上已有行为一致）
    const mode: TabMonitorMode = config.mode === 'diff' ? 'diff' : 'accumulate';

    // 每抓取多少次首页后做一次全量抓取：未配置按默认 20 次
    const fullScanEvery = normalizeTabFullScanEvery(rawFullScanEvery);

    // 每日重建时刻统一换算成「当天的分钟数」（0~1439），支持 HH:mm 分钟粒度。
    // 优先级：dailyResetTimes（新，分钟级）> dailyResetHour（旧，单整点）
    //        > dailyResetHours（旧，多整点）> 默认 ['04:00','16:40']。
    const parseResetTime = (value: string | number): number | null => {
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) return null;
        const hour = Math.min(23, Math.max(0, Math.floor(value)));
        return hour * 60;
      }
      const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value).trim());
      if (!match) return null;
      const hour = Math.min(23, Number(match[1]));
      return hour * 60 + Number(match[2]);
    };
    const rawResetTimes: Array<string | number> =
      dailyResetTimes && dailyResetTimes.length > 0
        ? dailyResetTimes
        : dailyResetHour !== undefined
          ? [dailyResetHour]
          : dailyResetHours && dailyResetHours.length > 0
            ? dailyResetHours
            : ['04:00', '16:40'];
    // 全部解析失败时回退到默认，避免空列表导致每日重建永不触发
    const parsedMinutes = rawResetTimes
      .map(parseResetTime)
      .filter((minutes): minutes is number => minutes !== null);
    const resetMinutes = Array.from(
      new Set(parsedMinutes.length > 0 ? parsedMinutes : [4 * 60, 16 * 60 + 40])
    ).sort((a, b) => a - b);
    /** 分钟数格式化为 HH:mm（仅用于日志展示） */
    const formatResetTime = (minutes: number): string =>
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

    // 初始化状态
    let previousList: CollectionStockResult[] = [];
    // 上一轮首页（第一页）的商品顺序，用于观测 Tab 默认排序和新品插入位置
    let previousFirstPageIds: string[] = [];
    // 已成功抓取首页的次数：每累计 fullScanEvery 次执行一次全量抓取
    let homeScanCount = 0;
    let checkCount = initialCheckCount;
    let detectedCount = initialDetectedCount;
    let errorCount = 0;
    const startTime = Date.now();

    // 任务内已见过的商品（仅累计模式使用）：同一商品反复上下架只记一次，不会重复提醒
    // 续跑时优先用带时间的 initialSeenProducts；老任务只有 ID，按任务启动时间补齐
    // 复用模块级去重键（全量对账与命中共用同一套口径）
    const dedupeKey = tabDedupeKey;

    const seenProducts: TabSeenProduct[] = [...(config.initialSeenProducts ?? [])];
    // 去重键集合：优先 goods_no，老记录没 productNo 时退回 productId
    const seenKeys = new Set<string>(
      (config.initialSeenProducts ?? []).map(item => dedupeKey(item))
    );
    // 老任务只有 productId 列表：这些历史项也纳入去重键（按 id: 命名空间），
    // 防止重启后把老商品重新记为新商品；但不再补造详情记录（无名称/价格，补了也是空壳）。
    for (const productId of config.initialSeenProductIds ?? []) {
      seenKeys.add(`id:${productId}`);
    }

    /** 把本轮抓到的商品并入已见集合，返回新商品（原始条目 + 待落盘的记录） */
    const markSeen = (
      items: CollectionStockResult[]
    ): { items: CollectionStockResult[]; records: TabSeenProduct[] } => {
      const newlySeen: CollectionStockResult[] = [];
      const records: TabSeenProduct[] = [];
      const now = new Date().toISOString();

      for (const item of items) {
        const key = dedupeKey(item);
        if (seenKeys.has(key)) {
          continue;
        }

        seenKeys.add(key);
        newlySeen.push(item);

        const record: TabSeenProduct = {
          productId: item.productId,
          productName: item.productName,
          ...(item.productNo ? { productNo: item.productNo } : {}),
          ...(item.productNameWithoutBrand ? { shortName: item.productNameWithoutBrand } : {}),
          price: item.price,
          ...(item.originalPrice !== undefined ? { originalPrice: item.originalPrice } : {}),
          ...(item.productImage ? { productImage: item.productImage } : {}),
          ...(item.productUrl ? { productUrl: item.productUrl } : {}),
          ...(item.supplyId ? { supplyId: item.supplyId } : {}),
          ...(item.brandName ? { shopName: item.brandName } : {}),
          ...(item.marketName ? { marketName: item.marketName } : {}),
          // 有货状态随抓取快照一起落盘：历史记录没有就是未知，不做回填
          ...(item.inStock !== undefined ? { inStock: item.inStock } : {}),
          // 收藏状态随抓取快照一起落盘：历史记录没有就是未知，不做回填
          ...(item.collectId ? { collectId: String(item.collectId) } : {}),
          firstSeenAt: now,
        };
        records.push(record);

        // 详情只保留最近 MAX_TAB_SEEN_PRODUCTS 个，避免任务记录无限膨胀；
        // 去重仍用全量 ID 集合，所以超出上限也不会重复提醒
        if (seenProducts.length < MAX_TAB_SEEN_PRODUCTS) {
          seenProducts.push(record);
        }
      }

      return { items: newlySeen, records };
    };

    // 已发现但还没达到提醒阈值的新商品，凑够 minChangeCount 个再一次性推送
    let pendingNewProducts: CollectionStockResult[] = [];

    /**
     * 最近一个「每日重建时刻」的时间戳（可能有多个时点，如 04:00 / 16:40）
     *
     * 对每个时点算出「最近一次已过去的该时刻」，取其中最大的那个作为边界。
     * 只要上次重建早于该边界，就说明有重建点还没执行过。
     * 例：04:00 重建后，当天 04:01~16:39 的边界仍是当天 04:00，不会重复触发；
     *     到 16:40 边界变成当天 16:40，会再触发一次。
     */
    const lastDailyResetBoundary = (now: Date): number => {
      let latest = 0;
      for (const minutes of resetMinutes) {
        const boundary = new Date(now);
        boundary.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
        if (boundary.getTime() > now.getTime()) {
          boundary.setDate(boundary.getDate() - 1);
        }
        if (boundary.getTime() > latest) latest = boundary.getTime();
      }
      return latest;
    };

    /** 上次重建基线的时间：初始化 / 每日重建都会刷新 */
    let lastBaselineResetAt = startTime;

    /** 已运行时长（秒） */
    const getElapsedSeconds = (): number => Math.floor((Date.now() - startTime) / 1000);

    /** 上报进度（newlySeenProducts 落盘新商品，stockUpdates 落盘全量对账的在售状态变化） */
    const reportProgress = (
      newlySeenProducts?: TabSeenProduct[],
      resetSeen = false,
      stockUpdates?: TabSeenStockUpdate[],
      manualScan?: TabManualScanProgress
    ): void => {
      if (!progressCallback) {
        return;
      }

      const elapsed = getElapsedSeconds();
      progressCallback({
        elapsedTime: elapsed,
        duration,
        progress: duration ? Math.floor((elapsed / duration) * 100) : undefined,
        checkCount,
        detectedCount,
        currentTotal: previousList.length,
        seenTotal: mode === 'accumulate' ? seenKeys.size : 0,
        ...(newlySeenProducts && newlySeenProducts.length > 0 ? { newlySeenProducts } : {}),
        ...(stockUpdates && stockUpdates.length > 0 ? { stockUpdates } : {}),
        ...(resetSeen ? { resetSeen } : {}),
        ...(manualScan ? { manualScan } : {}),
      });
    };

    // 创建适配器
    const adapter = new YishouAdapter(adapterConfig);

    /**
     * 读取当前店铺黑名单（每轮读取一次，用户运行中新增黑名单也能立即生效）
     *
     * 读取失败时按「没有黑名单」处理：宁可多抓一点，也不要因为配置读取异常把整轮监控搞挂
     */
    const resolveBlacklistedSuppliers = async (): Promise<Set<string>> => {
      if (!config.getBlacklistedSuppliers) {
        return new Set();
      }

      try {
        const ids = await config.getBlacklistedSuppliers();
        return new Set(
          (ids ?? [])
            .map(id => String(id).trim())
            .filter(Boolean)
        );
      } catch (error) {
        console.warn(`[Tab监控] 读取店铺黑名单失败，本轮不做过滤，Tab ID: ${tabId}`, error);
        return new Set();
      }
    };

    /** 合并多页商品并按 goods_no 去重（翻页期间排序抖动会出现重复条目） */
    const mergeProducts = (...lists: CollectionStockResult[][]): CollectionStockResult[] => {
      const merged: CollectionStockResult[] = [];
      const seenPageKeys = new Set<string>();

      for (const list of lists) {
        for (const item of list) {
          const key = dedupeKey(item);
          if (seenPageKeys.has(key)) {
            continue;
          }
          seenPageKeys.add(key);
          merged.push(item);
        }
      }

      return merged;
    };

    /**
     * 抓取列表，按页合并去重
     *
     * @param pages 最多抓多少页
     * @param startPage 从第几页开始抓（默认配置的起始页）
     *
     * - 某一页返回空列表时提前结束（后面不会有数据了，省掉多余请求）
     * - 同一商品出现在多页时按 goods_no 去重（重新上架换 ID 也视为同款）
     * - 任何一页报错都会中断本轮，不返回「半份列表」，避免把缺失的商品当成新商品
     */
    const fetchPages = async (
      pages: number,
      startPage: number = page,
      onPage?: (items: CollectionStockResult[]) => void | Promise<void>
    ): Promise<{
      list: CollectionStockResult[];
      pagesFetched: number;
      /** 是否已确认抓到列表末尾（遇到空页或未满页），完整覆盖了当前全部商品 */
      exhausted: boolean;
    }> => {
      const merged: CollectionStockResult[] = [];
      const seenPageKeys = new Set<string>();
      let pagesFetched = 0;
      let exhausted = false;
      // 黑名单每次 fetchPages 只读取一次（按页回调过滤与末尾整体过滤共用）
      let blacklistedCache: Set<string> | null = null;
      const readBlacklist = async (): Promise<Set<string>> => {
        if (!blacklistedCache) {
          blacklistedCache = await resolveBlacklistedSuppliers();
        }
        return blacklistedCache;
      };

      for (let offset = 0; offset < pages; offset++) {
        const currentPage = startPage + offset;
        // 按来源选接口：coupon 走 App 优惠券列表，tab 走原 H5 Tab 列表。
        // 两者都返回 CollectionStockCheckResult，后续去重 / 黑名单 / 比对逻辑完全复用。
        const result: CollectionStockCheckResult =
          source === 'coupon'
            ? await adapter.getCouponGoodsList(couponId!, currentPage, pageSize, sort)
            : await adapter.getTabGoodsList(tabId, currentPage, pageSize, sort, minPrice, maxPrice);
        pagesFetched++;

        const items = [...result.inStockItems, ...result.outOfStockItems];
        if (items.length === 0) {
          exhausted = true;
          break;
        }
        if (items.length < pageSize) {
          exhausted = true;
        }

        const pageItems: CollectionStockResult[] = [];
        for (const item of items) {
          const key = dedupeKey(item);
          if (seenPageKeys.has(key)) {
            continue;
          }
          seenPageKeys.add(key);
          merged.push(item);
          pageItems.push(item);
        }

        // 按页回调（自动下单等）：传本页去重后且过滤黑名单店铺的商品，按页顺序串行执行
        if (onPage && pageItems.length > 0) {
          const blacklistedForPage = await readBlacklist();
          const visiblePageItems =
            blacklistedForPage.size > 0
              ? pageItems.filter(item => !item.supplyId || !blacklistedForPage.has(item.supplyId))
              : pageItems;
          if (visiblePageItems.length > 0) {
            await onPage(visiblePageItems);
          }
        }

        // 全量抓取页数多，每 10 页打一条进度，避免日志刷屏
        if (pages > 1 && pagesFetched % 10 === 0) {
          console.log(
            `[Tab监控] 全量翻页中：已抓 ${pagesFetched} 页 / ${merged.length} 个商品，${
              source === 'coupon' ? `优惠券 ID: ${couponId}` : `Tab ID: ${tabId}`
            }`
          );
        }
      }

      // 店铺黑名单：直接丢掉整条商品，既不参与比对也不进入累计记录
      const blacklisted = await readBlacklist();
      const list =
        blacklisted.size > 0
          ? merged.filter(item => !item.supplyId || !blacklisted.has(item.supplyId))
          : merged;

      if (list.length !== merged.length) {
        console.log(
          `[Tab监控] 已过滤 ${merged.length - list.length} 个黑名单店铺商品，${
            source === 'coupon' ? `优惠券 ID: ${couponId}` : `Tab ID: ${tabId}`
          }`
        );
      }

      return { list, pagesFetched, exhausted };
    };

    /** 抓取当前列表，并把其中没见过的商品记入已见集合 */
    const fetchAndMarkSeen = async (
      pages: number,
      startPage: number = page
    ): Promise<{
      list: CollectionStockResult[];
      newlySeen: TabSeenProduct[];
      pagesFetched: number;
      exhausted: boolean;
    }> => {
      const { list, pagesFetched, exhausted } = await fetchPages(pages, startPage);

      // 逐轮对比模式不需要已见集合
      if (mode !== 'accumulate') {
        return { list, newlySeen: [], pagesFetched, exhausted };
      }

      const { records } = markSeen(list);
      return { list, newlySeen: records, pagesFetched, exhausted };
    };

    /**
     * 观测首页顺序变化（用于分析 Tab 接口的默认排序规则）
     *
     * 接口返回的是不透明的「推荐排序」，这里把每轮首页的商品顺序记下来，
     * 只在顺序变化时打印，便于事后回答：
     * - 新商品插到第几位、插进来时带什么特征（7 日销量 / 上新时间 / 价格）
     * - 老商品被挤到第几位，或者掉出首页
     * - 排序是否稳定（同一商品位置是否来回跳）
     *
     * 完整首页顺序每轮打一行，20 个 id 约 200 字符；顺序没变则完全不打印。
     *
     * @param list 本轮首页商品（保持接口返回顺序）
     * @param round 当前轮次
     * @param silent 初始化 / 重建基线时只记录基准，不打印
     */
    const observeFirstPageOrder = (
      list: CollectionStockResult[],
      round: number,
      silent = false
    ): void => {
      const ids = list.map(entry => entry.productId);
      if (ids.length === 0) {
        return;
      }

      const unchanged =
        ids.length === previousFirstPageIds.length &&
        ids.every((id, index) => id === previousFirstPageIds[index]);

      if (unchanged) {
        // 顺序没变时不逐轮打印，但每 30 轮留一条心跳，
        // 便于确认监控确实在跑、以及排序长时间保持稳定
        if (!silent && round % 30 === 0) {
          console.log(
            `[Tab监控][排序] 第 ${round} 轮 首页顺序与上轮一致，Tab ID: ${tabId}，首位: ${ids.slice(0, 5).join(',')}`
          );
        }
        return;
      }

      if (!silent) {
        const previousPositions = new Map(
          previousFirstPageIds.map((id, index) => [id, index + 1])
        );
        const currentIds = new Set(ids);

        const entered = list
          .map((entry, index) => ({ entry, position: index + 1 }))
          .filter(({ entry }) => !previousPositions.has(entry.productId))
          .map(({ entry, position }) => {
            const meta = [
              `7日销=${entry.salesOf7 ?? 0}`,
              entry.firstSaleText ? `上新=${entry.firstSaleText}` : '',
              entry.firstSalePeriod ? `期号=${entry.firstSalePeriod}` : '',
              `¥${entry.price}`,
              entry.supplyId ? `店铺=${entry.supplyId}` : '',
              entry.inStock ? '有货' : '无货',
            ]
              .filter(Boolean)
              .join(' ');

            return `${entry.productId}@${position}[${meta}]`;
          });

        const left = previousFirstPageIds
          .map((id, index) => ({ id, position: index + 1 }))
          .filter(({ id }) => !currentIds.has(id))
          .map(({ id, position }) => `${id}@${position}`);

        // 同时在两轮首页里的商品，列出位移最大的几个（只关注 2 位以上）
        const moved = list
          .map((entry, index) => ({
            id: entry.productId,
            position: index + 1,
            previous: previousPositions.get(entry.productId),
          }))
          .filter(
            (item): item is { id: string; position: number; previous: number } =>
              item.previous !== undefined &&
              Math.abs(item.previous - item.position) >= 2
          )
          .sort(
            (a, b) =>
              Math.abs(b.previous - b.position) - Math.abs(a.previous - a.position)
          )
          .slice(0, 3)
          .map(item => `${item.id} ${item.previous}→${item.position}`);

        console.log(
          `[Tab监控][排序] 第 ${round} 轮 首页顺序变化，Tab ID: ${tabId}，当前: ${ids.join(',')}`
        );

        if (previousFirstPageIds.length > 0) {
          console.log(
            `[Tab监控][排序] 新进首页: ${entered.join(' | ') || '无'}` +
              `${left.length ? `；掉出首页: ${left.join(', ')}` : ''}` +
              `${moved.length ? `；大幅位移: ${moved.join(', ')}` : ''}`
          );
        }
      }

      previousFirstPageIds = ids;
    };

    /**
     * 是否有待执行的手动全量抓取请求
     *
     * 读取失败按「没有请求」处理：不能因为上层状态读取异常把监控循环搞挂。
     * 读取方（web 层）负责在返回 true 时清掉标记，这里只做消费。
     */
    const consumeFullScanRequest = async (): Promise<boolean> => {
      if (!config.consumeFullScanRequest) {
        return false;
      }

      try {
        return Boolean(await config.consumeFullScanRequest());
      } catch (error) {
        console.warn('[Tab监控] 读取手动抓取请求失败，按无请求处理:', error);
        return false;
      }
    };

    /** 已消费但还没来得及执行的手动抓取请求（等待期间发现，交给主循环处理） */
    let manualScanPending = false;

    /**
     * 等待下一轮检测，期间每秒检查一次手动抓取请求
     *
     * 手动请求不必等满整个间隔：用户在卡片上点了按钮，就应该在 1 秒内开始抓，
     * 而不是排在 60 秒后的下一轮。发现请求时提前返回并置 manualScanPending。
     */
    const waitForNextRound = async (ms: number): Promise<void> => {
      // 没有接手动抓取请求时按原样一次性睡眠：不改变既有任务的等待节奏
      if (!config.consumeFullScanRequest) {
        await sleepInterruptible(ms, signal);
        return;
      }

      const deadline = Date.now() + ms;

      while (!signal.aborted && Date.now() < deadline) {
        if (manualScanPending) {
          return;
        }
        if (await consumeFullScanRequest()) {
          manualScanPending = true;
          return;
        }
        await sleepInterruptible(Math.min(1000, deadline - Date.now()), signal);
      }
    };

    /**
     * 手动全量抓取：以当前在售商品重建一次基线
     *
     * 与「每日重建」的区别是不清空已见集合——手动抓取只补记录，不重置：
     * 老商品首次发现时间保留，本次才出现的商品按首次发现时间入账。
     * 全程不发邮件、不进待提醒队列，避免一次补抓把历史商品全推一遍。
     */
    const runManualFullScan = async (): Promise<void> => {
      try {
        const { list, newlySeen, pagesFetched, exhausted } = await fetchAndMarkSeen(
          MAX_TAB_FULL_SCAN_PAGE_COUNT
        );

        previousList = list;
        checkCount++;
        // 首页顺序基准静默刷新：补抓不是「新商品进首页」，没必要打排序日志
        observeFirstPageOrder(list.slice(0, pageSize), checkCount, true);

        // 抓取结果完整覆盖全部商品时做全量对账，被页数上限截断时只同步本次抓到的商品状态
        let stockUpdates: TabSeenStockUpdate[] | undefined;
        if (mode === 'accumulate') {
          const updates = reconcileSeenStock(seenProducts, list, { full: exhausted });
          if (updates.length > 0) {
            stockUpdates = updates;
          }
        }

        console.log(
          `[Tab监控] 手动全量抓取完成：翻页 ${pagesFetched} 页，抓取 ${list.length} 个商品，新记入 ${newlySeen.length} 个，${
            source === 'coupon' ? `优惠券 ID: ${couponId}` : `Tab ID: ${tabId}`
          }`
        );

        reportProgress(newlySeen, false, stockUpdates, {
          scanned: list.length,
          added: newlySeen.length,
          pagesFetched,
        });
      } catch (error) {
        errorCount++;
        const message = error instanceof Error ? error.message : String(error);
        console.error('[Tab监控] 手动全量抓取失败:', error);
        reportProgress(undefined, false, undefined, {
          scanned: 0,
          added: 0,
          pagesFetched: 0,
          error: message,
        });
      }
    };

    // 首次获取商品列表（只记录基线，不发送通知）
    try {
      // 新建任务时翻页抓全部商品建立完整基线，任务创建前就存在的商品不会被当成「新上架」；
      // 累计模式续跑时已见集合已落盘，只抓第一页即可；逐轮对比模式没有落盘基线，需要全量重建
      const initPages =
        mode === 'diff' || config.fullInitialScan ? MAX_TAB_FULL_SCAN_PAGE_COUNT : 1;

      if (initPages > 1) {
        console.log(
          `[Tab监控] 初始化全量翻页（最多 ${initPages} 页），Tab ID: ${tabId}`
        );
      }

      const { list, newlySeen, pagesFetched, exhausted } = await fetchAndMarkSeen(initPages);
      previousList = list;
      checkCount++;

      // 初始化同样把已见记录的库存状态对齐到本次结果：
      // 只有「请求了全量且已确认抓到列表末尾」才算完整快照，否则只同步本次出现过的商品
      let initStockUpdates: TabSeenStockUpdate[] | undefined;
      if (mode === 'accumulate') {
        const initFull = initPages === MAX_TAB_FULL_SCAN_PAGE_COUNT && exhausted;
        const updates = reconcileSeenStock(seenProducts, list, { full: initFull });
        if (updates.length > 0) {
          initStockUpdates = updates;
        }
      }

      // 初始化只记录首页基准，不打印（避免一上来刷 20 个 id）
      observeFirstPageOrder(list.slice(0, pageSize), checkCount, true);

      console.log(
        `[Tab监控] 初始化完成，Tab ID: ${tabId}, 翻页 ${pagesFetched} 页, 本次抓取商品数: ${previousList.length}, 累计已记录: ${seenProducts.length}`
      );

      if (initPages === MAX_TAB_FULL_SCAN_PAGE_COUNT && pagesFetched >= initPages) {
        console.warn(
          `[Tab监控] 初始化已达 ${initPages} 页上限，更靠后的商品不会被记入基线，Tab ID: ${tabId}`
        );
      }

      // 初次建基线同样只记录不推送（重启续跑时 initialSeenProducts 已包含历史商品）
      lastBaselineResetAt = Date.now();
      reportProgress(newlySeen, false, initStockUpdates);
    } catch (error) {
      console.error('[Tab监控] 初始化失败:', error);
      throw new Error(`初始化Tab监控失败: ${error instanceof Error ? error.message : String(error)}`);
    }

    // 等待第一次间隔后再开始监控（等待期间点了「全量抓取」会提前进入循环）
    await waitForNextRound(interval * 1000);

    // 主监控循环
    while (true) {
      // 检查是否被取消
      if (signal.aborted) {
        break;
      }

      const elapsedTime = getElapsedSeconds();

      // 检查是否达到总时长限制
      if (duration && elapsedTime >= duration) {
        break;
      }

      // 手动全量抓取：卡片上点按钮后立刻执行，不等下一轮间隔
      // 本次只做补抓，不进入检测流程，避免把「补记的基线商品」当成新增再提醒一遍
      if (manualScanPending || (await consumeFullScanRequest())) {
        manualScanPending = false;
        await runManualFullScan();
        await waitForNextRound(interval * 1000);
        continue;
      }

      // 每日定时重建：任务跨天运行时，每天到点清空已见记录，以当下在售商品为起点重新开始
      if (dailyResetEnabled && lastBaselineResetAt < lastDailyResetBoundary(new Date())) {
        try {
          // 先抓取成功再清空：抓取失败时保留旧基线，下一轮继续重试
          const { list, pagesFetched } = await fetchPages(MAX_TAB_FULL_SCAN_PAGE_COUNT);
          const clearedCount = seenKeys.size;

          seenKeys.clear();
          seenProducts.length = 0;
          pendingNewProducts.length = 0;
          previousFirstPageIds = [];

          const { records } = markSeen(list);
          previousList = list;
          lastBaselineResetAt = Date.now();
          // 每日重建本身就是一次全量抓取，首页计数从头开始
          homeScanCount = 0;

          // 重建后静默刷新首页基准，避免把「清空」误报成一片新进商品
          observeFirstPageOrder(list.slice(0, pageSize), checkCount, true);

          console.log(
            `[Tab监控] 每日 ${resetMinutes.map(formatResetTime).join('/')} 重建基线：清空已见 ${clearedCount} 个，重新抓取 ${list.length} 个商品（${pagesFetched} 页），Tab ID: ${tabId}`
          );

          reportProgress(records, true);
        } catch (error) {
          errorCount++;
          console.error('[Tab监控] 每日重建基线失败，保留原基线，下轮重试:', error);
        }

        // 本轮只做重建，不做检测
        await waitForNextRound(interval * 1000);
        continue;
      }

      let currentList: CollectionStockResult[] = [];
      let detected = false;
      let changeInfo: TabChangeInfo | undefined;
      let errorStr: string | undefined;
      let newlySeenProducts: TabSeenProduct[] | undefined;
      let stockUpdates: TabSeenStockUpdate[] | undefined;
      let roundPeriodicDue = false;

      try {
        // 每轮只抓首页（第 1 页）；常规轮次逐页回调（自动下单等），初始化和手动全量不会走到这里
        const scanned = await fetchPages(1, page, config.onPageScanned);
        let pagesFetched = scanned.pagesFetched;
        currentList = scanned.list;
        // 是否已确认抓到列表末尾：决定本轮能否把「未出现的已见商品」判为无货
        let scanComplete = scanned.exhausted;

        homeScanCount++;
        // 周期全量：每累计 fullScanEvery 次首页一次
        const periodicDue = homeScanCount % fullScanEvery === 0;
        // 首页出现新商品时也立即补一次全量：累计模式保证靠后页的新品不漏，
        // 逐轮对比模式保证第一时间拿到完整快照做对比
        const previousKeys =
          mode === 'diff' ? new Set(previousList.map(entry => dedupeKey(entry))) : null;
        const scannedHasNew = scanned.list.some(entry =>
          previousKeys ? !previousKeys.has(dedupeKey(entry)) : !seenKeys.has(dedupeKey(entry))
        );
        const didFullScan = periodicDue || scannedHasNew;
        roundPeriodicDue = periodicDue;

        if (didFullScan) {
          // 全量轮次固定从第 2 页继续翻到空页或全量上限，拼成完整全量快照；
          // 即使首页条数不足一页也补抓一次（与全量初始化口径一致）
          if (MAX_TAB_FULL_SCAN_PAGE_COUNT > 1) {
            const rest = await fetchPages(
              MAX_TAB_FULL_SCAN_PAGE_COUNT - 1,
              page + 1,
              config.onPageScanned
            );
            pagesFetched += rest.pagesFetched;
            currentList = mergeProducts(scanned.list, rest.list);
            scanComplete = rest.exhausted;
          }

          console.log(
            `[Tab监控] ${
              periodicDue
                ? `已抓取 ${homeScanCount} 次首页`
                : '首页发现新商品'
            }，执行全量抓取：翻页 ${pagesFetched} 页，抓取 ${currentList.length} 个商品，Tab ID: ${tabId}`
          );
        }

        checkCount++;

        // 观测首页排序：新商品插到第几位、老商品怎么被挤走
        observeFirstPageOrder(scanned.list.slice(0, pageSize), checkCount);

        if (mode === 'diff') {
          if (!didFullScan) {
            // 非全量轮次只确认首页状态，不做对比（新增/下架等变化留到每 N 次首页的全量轮次再算）
            console.log(
              `[Tab监控] 首页抓取（第 ${homeScanCount} 次，每 ${fullScanEvery} 次全量一次），跳过本轮对比，Tab ID: ${tabId}, 首页商品数: ${currentList.length}`
            );

            if (resultCallback) {
              resultCallback({ tabId, detected: false, checkCount, errorCount });
            }
          } else {
            // 逐轮对比：全量结果与上一份全量基线相比，新增 + 下架合计达到阈值就提醒
            const comparison = compareProductLists(previousList, currentList);
          const changeCount = comparison
            ? comparison.newProducts.length + comparison.removedProducts.length
            : 0;

          if (comparison && changeCount >= minChangeCount) {
            detected = true;
            changeInfo = { mode: 'diff', ...comparison };

            console.log(
              `[Tab监控] 本轮变化 ${changeCount} 个（新增 ${comparison.newProducts.length} / 下架 ${comparison.removedProducts.length}），达到阈值 ${minChangeCount}，Tab ID: ${tabId}`
            );

            const emailResult = await sendTabEmail({
              to: task.recipient,
              subject:
                task.subject ||
                `🔔 ${task.tabName || 'Tab商品列表'} 有 ${changeCount} 个商品变化`,
              html: createTabChangeTemplate(task.tabName || 'Tab商品列表', changeInfo, tabId),
            });

            if (resultCallback) {
              resultCallback({
                tabId,
                detected,
                changeInfo,
                emailSent: emailResult.success,
                error: emailResult.success ? undefined : emailResult.error,
                checkCount,
                errorCount,
              });
            }

            if (emailResult.success) {
              detectedCount++;
            } else {
              errorCount++;
            }
          } else {
            console.log(
              `[Tab监控] 本轮变化 ${changeCount}/${minChangeCount}，未达阈值，Tab ID: ${tabId}, 当前商品数: ${currentList.length}`
            );

            if (resultCallback) {
              resultCallback({ tabId, detected: false, checkCount, errorCount });
            }
          }

            previousList = currentList;
          }
        } else {
          // 累计模式：只认「从没出现过的商品」，反复上下架的老商品不会重复计入
          const { items: newlySeen, records: newlySeenRecords } = markSeen(currentList);

          // 同步已见商品的在售状态：
          // - 常规轮次只抓首页（部分抓取）：只按本次条目的自身状态更新抓到的商品，
          //   未出现在首页的已见商品保持原状，避免把后面页的在售商品误标为无货；
          // - 每 N 次首页的全量轮次翻页抓全且已确认到列表末尾：按条目状态更新出现的商品，
          //   未出现的已见商品视为下架/无货（优惠券列表的售罄商品仍会出现，按条目状态标无货）。
          const fullSnapshot = didFullScan && scanComplete;
          const updates = reconcileSeenStock(seenProducts, currentList, { full: fullSnapshot });
          if (updates.length > 0) {
            stockUpdates = updates;
            const gone = updates.filter(item => !item.inStock).length;
            console.log(
              `[Tab监控] ${fullSnapshot ? '全量对账' : '同步抓取'}在售状态：标记无货 ${gone} 个，恢复有货 ${
                updates.length - gone
              } 个，${
                source === 'coupon' ? `优惠券 ID: ${couponId}` : `Tab ID: ${tabId}`
              }`
            );
          }

          if (newlySeen.length > 0) {
            newlySeenProducts = newlySeenRecords;
            pendingNewProducts.push(...newlySeen);

            console.log(
              `[Tab监控] 本轮发现 ${newlySeen.length} 个新商品，累计待提醒 ${pendingNewProducts.length}/${minChangeCount}，Tab ID: ${tabId}`
            );

            // 新商品在本轮列表中的位置：常规轮次只抓首页，全量轮次覆盖全部页；
            // 出现 >pageSize 的位置，说明是在全量轮次的靠后页码里发现的
            const newPositions = newlySeen.map(entry => {
              const index = currentList.findIndex(
                item => item.productId === entry.productId
              );
              return `${entry.productId}@${index >= 0 ? index + 1 : '?'}`;
            });

            console.log(
              `[Tab监控][排序] 本轮新商品位置（共抓 ${currentList.length} 个）: ${newPositions.join(', ')}，Tab ID: ${tabId}`
            );
          }

          // 累计新商品达到阈值：把这一批新商品一次性推送出去
          if (pendingNewProducts.length >= minChangeCount) {
            const batch = pendingNewProducts;

            detected = true;
            changeInfo = {
              mode: 'accumulate',
              newProducts: batch,
              currentTotal: currentList.length,
              seenTotal: seenKeys.size,
            };

            console.log(
              `[Tab监控] 累计新商品达到阈值，发送提醒 ${batch.length} 个，Tab ID: ${tabId}`
            );

            const emailResult = await sendTabEmail({
              to: task.recipient,
              subject:
                task.subject ||
                `🔔 ${task.tabName || 'Tab商品列表'} 新增 ${batch.length} 个商品`,
              html: createTabChangeTemplate(task.tabName || 'Tab商品列表', changeInfo, tabId),
            });

            if (resultCallback) {
              resultCallback({
                tabId,
                detected,
                changeInfo,
                emailSent: emailResult.success,
                error: emailResult.success ? undefined : emailResult.error,
                checkCount,
                errorCount,
              });
            }

            if (emailResult.success) {
              // 推送成功才清空待提醒队列；失败保留，下一轮继续重试，避免漏报
              pendingNewProducts = [];
              detectedCount++;
            } else {
              errorCount++;
            }
          } else {
            console.log(
              `[Tab监控] 本轮无新商品或累计不足阈值（${pendingNewProducts.length}/${minChangeCount}），Tab ID: ${tabId}, 当前商品数: ${currentList.length}`
            );

            if (resultCallback) {
              resultCallback({ tabId, detected: false, checkCount, errorCount });
            }
          }

          previousList = currentList;
        }
      } catch (error) {
        errorCount++;
        // 周期全量翻页失败时回退计数，下一轮立即重试，而不是再等 20 次首页；
        // 首页新商品触发的全量失败不用回退计数，下一轮首页仍会判定有新商品并重试
        if (roundPeriodicDue) {
          homeScanCount = Math.max(0, homeScanCount - 1);
        }
        errorStr = error instanceof Error ? error.message : String(error);
        console.error('[Tab监控] 检测失败:', error);

        // 触发结果回调
        const monitorResult: TabMonitorResult = {
          tabId,
          detected: false,
          error: errorStr,
          checkCount,
          errorCount,
        };

        if (resultCallback) {
          resultCallback(monitorResult);
        }
      }

      // 触发进度回调（新记住的商品 + 全量对账的在售状态变化交给上层落盘）
      reportProgress(newlySeenProducts, false, stockUpdates);

      // 检查是否被取消
      if (signal.aborted) {
        break;
      }

      // 检查是否接近总时长限制
      if (duration && getElapsedSeconds() + interval >= duration) {
        break;
      }

      // 等待下一次检测（期间收到手动抓取请求会提前返回，由循环开头处理）
      await waitForNextRound(interval * 1000);
    }

    // 返回最终结果
    return {
      tabId,
      detected: detectedCount > 0,
      checkCount,
      errorCount,
    };
    })();

  return { controller, promise };
};
