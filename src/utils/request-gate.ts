/**
 * 双层全局请求闸门
 *
 * 设计原则：**闸门是 HTTP 出口的默认属性，不是调用方申请的许可。**
 * 每个发往一手的请求都自带显式身份 {@link GateIdentity}，出口据此依次申请两层令牌：
 * - IP 层（`ip:<出口IP>`）：同一出口 IP 的最小间隔，默认 1 秒。所有请求都过这一层。
 * - UID 层（`uid:<账号键>`）：同一账号的最小间隔，默认 1 秒。
 *   匿名请求（无账号身份）只过 IP 桶，跳过 UID 层。
 *
 * 不再使用 AsyncLocalStorage 隐式上下文：请求身份由调用方（一手 client）随请求显式传入，
 * 不再依赖「循环有没有打上下文」这种隐式开关。是否限流由身份里的 {@link GatePolicy} 决定：
 * - `normal`（默认）：过闸门；
 * - `bypass`：下单 / 登录 / 订单续期 / 手动操作豁免（时效敏感、前置步骤、低频交互）。
 *   续期尤其如此：排队等到的令牌再快也没用，订单在队列里就已经过期了。
 *
 * 每个身份还带一个 {@link GateFlow} 业务流标识，仅用于统计展示（哪个业务在排队），
 * 也作为 UID 桶内的公平调度键（同一 flow 的请求共用一个子队列轮转）。
 */

/** 业务流：请求属于哪个后台业务，仅用于闸门统计与公平分组 */
export type GateFlow =
  | 'monitor.stock'
  | 'monitor.price'
  | 'monitor.tab'
  | 'collection.sync'
  | 'collection.index'
  | 'collection.write'
  | 'order.renew'
  | 'order.checkout'
  | 'auth.login'
  | 'manual';

/** 闸门策略：是否参与限流 */
export type GatePolicy = 'normal' | 'bypass';

/** 请求闸门层级 */
export type GateScope = 'ip' | 'uid';

/**
 * 请求自带的闸门身份
 *
 * 由一手 client 在发请求时从账号快照（profile）解析并显式传入，不依赖任何上下文。
 */
export interface GateIdentity {
  /** 业务流，决定统计归类与 UID 桶内的公平分组 */
  flow: GateFlow;
  /** 公平调度键；缺省时用 flow。同一键的请求共用一个子队列轮转 */
  queueKey?: string;
  /**
   * 登录 uid；空串表示匿名请求。
   * 有值进 `uid:<accountKey>`；匿名只过 IP 桶。
   */
  accountKey?: string;
  /**
   * 出口 IP（本机网卡 localAddress）。
   * 决定进哪个 IP 桶；未指定进 `ip:default`。
   */
  localAddress?: string;
  /**
   * 出口线路 key（代理出口）。
   * 非空时 IP 桶按 `ip:egress:<key>` 分桶，优先于 localAddress。
   */
  egressKey?: string;
}

/**
 * 分时段闸门窗口
 *
 * 用服务器本地时间的 HH:mm 表示一天中的时段，命中时用它自己的间隔覆盖默认值。
 * 适合「白天快、夜间慢」这类按时段调节请求频率的场景（夜间行情几乎不变，拉长间隔降风险）。
 * start === end 视为无效（不覆盖任何时刻）；start > end 表示跨午夜（如 22:00 → 06:00）。
 */
export interface GateWindow {
  /** 开始时刻，HH:mm（24 小时制） */
  start: string;
  /** 结束时刻，HH:mm（不含） */
  end: string;
  /** IP 桶最小间隔（毫秒） */
  ipMs: number;
  /** UID 桶最小间隔（毫秒） */
  uidMs: number;
  /** 是否启用；禁用的窗口不参与匹配 */
  enabled: boolean;
}

/** 闸门参数 */
export interface GateOptions {
  /** IP 桶：同一出口 IP 两次请求的最小间隔（毫秒），也是未命中时段时的默认值 */
  ipIntervalMs: number;
  /** UID 桶：同一账号两次请求的最小间隔（毫秒），也是未命中时段时的默认值 */
  uidIntervalMs: number;
  /** 单个请求最长排队时间（毫秒），超时抛 GateTimeoutError */
  maxWaitMs: number;
  /** 分时段窗口；按顺序匹配，取第一个命中的启用窗口 */
  windows: GateWindow[];
  /**
   * 出口别名表：把「网卡地址 / default」映射到同一个出口键，用于跨网卡合并限流。
   *
   * 同一张公网出口可能对应多个 localAddress：未绑定网卡的请求走系统默认路由（`default`），
   * 绑定该网卡的账号用自己的内网地址。两者内网地址不同，但公网出口是同一个——
   * 若不归一，会被拆成两个 IP 桶，实际放行速率翻倍（相当于绕过限流）。
   *
   * 例：`{ default: '10.10.0.14', '10.0.0.7': '10.10.0.14' }` 表示这三条路径共用一个桶。
   * 只解析一层，不做递归，避免配置成环。
   */
  ipAliases: Record<string, string>;
}

const readEnvInt = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

// 默认两层都 2 秒；可由环境变量或设置页覆盖
const options: GateOptions = {
  ipIntervalMs: readEnvInt('GATE_IP_INTERVAL_MS', 2_000),
  uidIntervalMs: readEnvInt('GATE_UID_INTERVAL_MS', 2_000),
  // 排队上限：正常排队时长 = 间隔 × 队列深度，实测队列深度只有个位数，
  // 1 秒间隔下最坏也就十几秒；120 秒可以覆盖「专题任务首轮多页初始化 + 多个任务同时恢复」
  // 这类短时集中排队（60 秒曾在专题初始化期间造成批量初始化超时）。
  // 超过 120 秒还没拿到令牌，说明桶已经不正常，继续等只会把故障拖成订单过期（旧上限是 10 分钟）。
  maxWaitMs: readEnvInt('GATE_MAX_WAIT_MS', 120_000),
  windows: [],
  ipAliases: {},
};

/** 解析 HH:mm 为当天的分钟数；非法返回 null */
const parseHHmm = (value: string): number | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
};

/** 当前时刻（本地时间分钟数 + 秒偏移，便于边界精确）是否落在窗口内 */
const minuteOfDayNow = (): number => {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
};

const windowMatches = (window: GateWindow, minuteOfDay: number): boolean => {
  if (!window.enabled) return false;
  const start = parseHHmm(window.start);
  const end = parseHHmm(window.end);
  if (start === null || end === null || start === end) return false;
  // 跨午夜：22:00 → 06:00 命中 [22:00,24:00) ∪ [00:00,06:00)
  if (start > end) {
    return minuteOfDay >= start || minuteOfDay < end;
  }
  return minuteOfDay >= start && minuteOfDay < end;
};

/** 按当前时间解析某层实际生效的间隔：命中首个启用窗口用它自己的值，否则用默认值 */
const resolveInterval = (scope: GateScope): number => {
  const minuteOfDay = minuteOfDayNow();
  for (const window of options.windows) {
    if (windowMatches(window, minuteOfDay)) {
      const value = scope === 'ip' ? window.ipMs : window.uidMs;
      if (Number.isFinite(value) && value >= 0) return value;
    }
  }
  return scope === 'ip' ? options.ipIntervalMs : options.uidIntervalMs;
};

/** 校验并规范化外部传入的窗口（丢弃非法项） */
const normalizeWindows = (raw: unknown): GateWindow[] => {
  if (!Array.isArray(raw)) return [];
  const result: GateWindow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const w = item as Partial<GateWindow>;
    if (parseHHmm(String(w.start ?? '')) === null || parseHHmm(String(w.end ?? '')) === null) continue;
    const ipMs = Number(w.ipMs);
    const uidMs = Number(w.uidMs);
    result.push({
      start: String(w.start).trim(),
      end: String(w.end).trim(),
      ipMs: Number.isFinite(ipMs) && ipMs >= 0 ? ipMs : options.ipIntervalMs,
      uidMs: Number.isFinite(uidMs) && uidMs >= 0 ? uidMs : options.uidIntervalMs,
      enabled: w.enabled !== false,
    });
  }
  return result;
};

// ==================== 闸门间隔变更通知 ====================

/**
 * 闸门节奏变化监听。
 *
 * 用途：让「事后审计」在闸门间隔变化时重置突刺基线。分时段自动切换（如夜间 5s → 白天 1s）
 * 或设置页改间隔后，请求速率会按预期跳变；若仍拿切换前的低基线去比，就会把预期提速误报成
 * 流量突刺。依赖方向保持单向——gate 不 import audit，只发通知，audit 自己订阅。
 */
type GateIntervalChangeListener = () => void;
const gateIntervalListeners = new Set<GateIntervalChangeListener>();

/** 订阅闸门间隔变化，返回取消订阅函数 */
export const onGateIntervalChange = (listener: GateIntervalChangeListener): (() => void) => {
  gateIntervalListeners.add(listener);
  return () => gateIntervalListeners.delete(listener);
};

/** 通知所有监听者；单个监听异常绝不影响闸门放行 */
const notifyGateIntervalChange = (): void => {
  for (const listener of gateIntervalListeners) {
    try {
      listener();
    } catch {
      // 吞掉监听异常，审计/订阅方的故障不影响限流本身
    }
  }
};

/** 记录上一次解析出的两层间隔，跨时段时据此触发重排 */
let activeIpMs = options.ipIntervalMs;
let activeUidMs = options.uidIntervalMs;

/** 若当前时段对应的间隔变了，更新所有桶并重新排期（分钟级返回） */
const refreshForTimeWindow = (): void => {
  const ipMs = resolveInterval('ip');
  const uidMs = resolveInterval('uid');
  if (ipMs === activeIpMs && uidMs === activeUidMs) return;
  activeIpMs = ipMs;
  activeUidMs = uidMs;
  for (const bucket of buckets.values()) {
    bucket.intervalMs = bucket.intervalMsFor();
    schedule(bucket);
  }
  // 间隔变了（时段切换或设置页改间隔）：通知监听方（审计据此重置突刺基线）。
  notifyGateIntervalChange();
};

/**
 * 调整闸门参数（运行时可调用，例如从前端设置页下发生效）
 */
export const configureRequestGate = (patch: Partial<GateOptions>): GateOptions => {
  if (typeof patch.ipIntervalMs === 'number' && patch.ipIntervalMs >= 0) {
    options.ipIntervalMs = patch.ipIntervalMs;
  }
  if (typeof patch.uidIntervalMs === 'number' && patch.uidIntervalMs >= 0) {
    options.uidIntervalMs = patch.uidIntervalMs;
  }
  if (typeof patch.maxWaitMs === 'number' && patch.maxWaitMs > 0) {
    options.maxWaitMs = patch.maxWaitMs;
  }
  if (patch.windows !== undefined) {
    options.windows = normalizeWindows(patch.windows);
  }
  if (patch.ipAliases !== undefined) {
    options.ipAliases = normalizeIpAliases(patch.ipAliases);
  }
  // 配置变化后，强制刷新当前时段间隔并重排所有桶
  activeIpMs = -1;
  activeUidMs = -1;
  refreshForTimeWindow();
  return getGateOptions();
};

/** 读取当前闸门参数（深拷贝窗口，避免外部改动内部状态） */
export const getGateOptions = (): GateOptions => ({
  ...options,
  windows: options.windows.map(window => ({ ...window })),
  ipAliases: { ...options.ipAliases },
});

/** 归一化别名表：丢掉空值、自引用与非字符串，避免运行期再判断 */
const normalizeIpAliases = (aliases: Record<string, string>): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(aliases ?? {})) {
    const key = String(rawKey ?? '').trim();
    const value = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (!key || !value || key === value) continue;
    result[key] = value;
  }
  return result;
};

/**
 * 把网卡地址解析成出口键
 *
 * 未配置别名时原样返回，行为与加别名前完全一致。
 */
const resolveEgressKey = (address: string): string => {
  const alias = options.ipAliases[address];
  return alias && alias !== address ? alias : address;
};

/** 排队超时错误 */
export class GateTimeoutError extends Error {
  readonly queueKey: string;
  readonly waitedMs: number;

  constructor(queueKey: string, waitedMs: number) {
    super(`请求排队超时（已等待 ${Math.round(waitedMs / 1000)} 秒）`);
    this.name = 'GateTimeoutError';
    this.queueKey = queueKey;
    this.waitedMs = waitedMs;
  }
}

interface Waiter {
  queueKey: string;
  flow: GateFlow;
  enqueuedAt: number;
  resolve: () => void;
  reject: (error: GateTimeoutError) => void;
  timer: NodeJS.Timeout;
}

interface Bucket {
  key: string;
  scope: GateScope;
  /** 当前生效的间隔（动态读取，方便运行时调整） */
  intervalMs: number;
  intervalMsFor: () => number;
  /** 上次放行时间 */
  lastGrantAt: number;
  /** queueKey -> 该身份的等待队列 */
  queues: Map<string, Waiter[]>;
  /** 有等待的身份 key 列表；轮转靠「选中后移到末尾」实现，队首永远是下一个 */
  order: string[];
  granted: number;
  timedOut: number;
  timer: NodeJS.Timeout | null;
}

const buckets = new Map<string, Bucket>();

// ==================== 超时诊断（只读快照，不参与放行决策） ====================

/**
 * 现场出现过「排队中只有 5~6 个、却持续有人等满上限」的形态：按 interval 推算
 * 队列根本压不到这个深度，说明请求不是排得久，而是没被调度到。最常见成因是
 * `order`（调度索引）与 `queues`（真实队列）失步——队列不在 order 里，drain 永远
 * 选不到它；而 getGateStats 只遍历 order，于是 pending 看起来一直很小。
 *
 * 下面只在「请求超时」和「检测到失步」时打印只读快照，用于拿现场数据定性，
 * 不修改任何队列状态、不影响放行时序。
 */
const DIAG_WINDOW_MS = 60_000;
const DIAG_MAX_PER_WINDOW = 5;
let diagWindowStart = 0;
let diagWindowCount = 0;

/** 诊断日志限流：每 60 秒最多 5 条，避免超时洪峰把日志刷爆 */
function allowDiagLog(): boolean {
  const now = Date.now();
  if (now - diagWindowStart >= DIAG_WINDOW_MS) {
    diagWindowStart = now;
    diagWindowCount = 0;
  }
  if (diagWindowCount >= DIAG_MAX_PER_WINDOW) return false;
  diagWindowCount++;
  return true;
}

/** 只读检查桶内调度索引与真实队列是否一致 */
function inspectBucket(bucket: Bucket): {
  /** order 里有、queues 里没有的 key（幽灵项） */
  ghosts: string[];
  /** queues 里有、order 里没有的 key（孤儿队列，永远不会被放行） */
  orphans: string[];
  /** 按真实队列统计的排队数（getGateStats 只数 order，会偏小） */
  realPending: number;
} {
  const orderSet = new Set(bucket.order);
  const ghosts: string[] = [];
  for (const key of bucket.order) {
    if (!bucket.queues.has(key)) ghosts.push(key);
  }
  const orphans: string[] = [];
  let realPending = 0;
  for (const [key, queue] of bucket.queues) {
    realPending += queue.length;
    if (!orderSet.has(key)) orphans.push(`${key}(${queue.length})`);
  }
  return { ghosts, orphans, realPending };
}

/** 桶内队列明细，形如 `monitor.tab:4 monitor.stock:1` */
function describeQueues(bucket: Bucket): string {
  const parts: string[] = [];
  for (const [key, queue] of bucket.queues) {
    parts.push(`${key}:${queue.length}`);
  }
  return parts.length > 0 ? parts.join(' ') : '空';
}

/** 全局失步桶清单（只读） */
function describeBucketIssues(): string {
  const issues: string[] = [];
  for (const bucket of buckets.values()) {
    const { ghosts, orphans } = inspectBucket(bucket);
    if (ghosts.length === 0 && orphans.length === 0) continue;
    issues.push(`${bucket.key}{幽灵:${ghosts.join(',') || '-'} 孤儿:${orphans.join(',') || '-'}}`);
  }
  return issues.length > 0 ? issues.join(' ') : '无';
}

/** 打印一次超时快照，并给出定性结论 */
function logTimeoutSnapshot(bucket: Bucket, queueKey: string, waiter: Waiter): void {
  if (!allowDiagLog()) return;

  const now = Date.now();
  const queue = bucket.queues.get(queueKey);
  const position = queue ? queue.indexOf(waiter) : -1;
  const orderPos = bucket.order.indexOf(queueKey);
  const { ghosts, orphans, realPending } = inspectBucket(bucket);

  // 定性：区分「正常积压」「等间隔（配置不合理）」「桶停摆」「掉出调度」四种形态
  const nextGrantIn = Math.max(0, bucket.lastGrantAt + bucket.intervalMs - now);
  let verdict: string;
  if (orderPos < 0) {
    verdict = 'DESYNC 队列不在调度索引里，drain 永远选不到';
  } else if (position < 0) {
    verdict = 'UNKNOWN 已不在队列中';
  } else if (position > 0) {
    verdict = `BACKLOG 同队列前面还有 ${position} 个请求`;
  } else if (!bucket.timer) {
    verdict = 'STALLED 队首且无排期定时器，桶已停止放行';
  } else if (nextGrantIn > 0) {
    verdict = `INTERVAL 队首在等最小间隔（还需 ${nextGrantIn}ms，间隔可能大于最长等待）`;
  } else {
    verdict = 'STALLED 队首、间隔已到但定时器未触发';
  }

  console.warn(
    [
      `[闸门诊断] 超时定性=${verdict}`,
      `  桶=${bucket.key} 层=${bucket.scope} 间隔=${bucket.intervalMs}ms 距上次放行=${now - bucket.lastGrantAt}ms 定时器=${bucket.timer ? '已排期' : '未排期'} order队首=${bucket.order[0] ?? '-'}`,
      `  索引 order=${bucket.order.length} 队列 queues=${bucket.queues.size} 实际排队=${realPending} 幽灵=${ghosts.length} 孤儿=${orphans.length} 下次令牌=${nextGrantIn}ms`,
      `  明细 ${describeQueues(bucket)}`,
      `  本请求 queueKey=${queueKey} flow=${waiter.flow} 已等=${now - waiter.enqueuedAt}ms 队列内位置=${position}/${queue?.length ?? 0} order位置=${orderPos}`,
      `  全局失步 ${describeBucketIssues()}`,
    ].join('\n')
  );
}

/** 发现调度索引失步时记录一条（只记录，不修复） */
function logDesync(bucket: Bucket, reason: string): void {
  if (!allowDiagLog()) return;
  const { ghosts, orphans, realPending } = inspectBucket(bucket);
  if (ghosts.length === 0 && orphans.length === 0) return;
  console.warn(
    `[闸门诊断] 调度索引失步（${reason}）桶=${bucket.key} 索引=${bucket.order.length} 队列=${bucket.queues.size} 实际排队=${realPending} 幽灵=[${ghosts.join(',')}] 孤儿=[${orphans.join(',')}] 明细 ${describeQueues(bucket)}`
  );
}

// ==================== 调度过程日志（回答「这期间 drain 到底跑没跑」） ====================

/**
 * 超时快照只反映「超时那一瞬间」，没法回答「前面这 600 秒桶在干什么」。
 * 因此再补两类过程日志：
 * - 放行时该请求已等超过 {@link SLOW_GRANT_WARN_MS}：记下这次选中了谁、等了多久、当前索引形态；
 * - 定时器比预期晚触发超过 {@link TIMER_LATE_WARN_MS}：直接暴露事件循环阻塞 / 定时器失准。
 *
 * 两者都按桶限流（30 秒一条），正常负载下不产生任何输出。
 */
const SLOW_GRANT_WARN_MS = 5_000;
const TIMER_LATE_WARN_MS = 2_000;
const SCHEDULE_LOG_INTERVAL_MS = 30_000;
const lastScheduleLogAt = new Map<string, number>();

/** 过程日志限流：同一桶 30 秒最多一条 */
function allowScheduleLog(bucketKey: string, now: number): boolean {
  const last = lastScheduleLogAt.get(bucketKey) ?? 0;
  if (now - last < SCHEDULE_LOG_INTERVAL_MS) return false;
  lastScheduleLogAt.set(bucketKey, now);
  return true;
}

/** 一次放行等待过久：记录本次选中、轮转指针与索引/队列的快照 */
function logSlowGrant(
  bucket: Bucket,
  waiter: Waiter,
  waitedMs: number,
  now: number,
  previousGrantAt: number
): void {
  if (!allowScheduleLog(bucket.key, now)) return;
  const { ghosts, orphans, realPending } = inspectBucket(bucket);
  console.warn(
    [
      `[闸门慢放行] 等待=${waitedMs}ms 本次选中=${waiter.queueKey} flow=${waiter.flow}`,
      `  桶=${bucket.key} 间隔=${bucket.intervalMs}ms 距上次放行=${now - previousGrantAt}ms`,
      `  索引 order=[${bucket.order.join(',')}] 队列 ${describeQueues(bucket)} 实际排队=${realPending} 幽灵=${ghosts.length} 孤儿=${orphans.length}`,
    ].join('\n')
  );
}

/** 定时器晚于预期触发：说明该时刻事件循环被占用，是「桶看起来健康却不放行」的直接证据 */
function logTimerLate(bucket: Bucket, lateMs: number): void {
  if (!allowScheduleLog(bucket.key, Date.now())) return;
  console.warn(
    `[闸门慢放行] 定时器延迟=${lateMs}ms 桶=${bucket.key} 间隔=${bucket.intervalMs}ms 索引 order=[${bucket.order.join(',')}] 队列 ${describeQueues(bucket)}`
  );
}

const getBucket = (key: string, scope: GateScope): Bucket => {
  const existing = buckets.get(key);
  if (existing) {
    return existing;
  }

  const bucket: Bucket = {
    key,
    scope,
    intervalMs: resolveInterval(scope),
    intervalMsFor: () => resolveInterval(scope),
    lastGrantAt: 0,
    queues: new Map(),
    order: [],
    granted: 0,
    timedOut: 0,
    timer: null,
  };
  buckets.set(key, bucket);
  return bucket;
};

/**
 * 取下一位应放行的等待者（身份级轮转）
 *
 * 用「队列轮转」而非「数组下标指针」：选中一个身份后，若它还有等待者就移到 order 末尾，
 * 否则从 order 摘除；下一个永远是 order[0]。
 *
 * 旧实现用 cursor 下标 + splice 轮转，order 长度一变下标的含义就跟着变。线上出现过这种死锁：
 * ① 同一 key 有两个等待者（两个续期任务共用一个 order.renew 队列）——放行后队列非空，
 *    cursor 前进但 order 不变，指针被推到中间；
 * ② 另外两条串行循环（收藏夹扫描 / 到货监控）紧跟着被选中、清空即 splice、200ms 后又 push 回
 *    同一位置，于是 cursor 永远停在中间，order[0] 的续期请求一次都轮不到，直到 maxWait 丢弃。
 * 轮转队列没有「下标」这个概念，不会出现这种形态。
 */
const shiftNext = (bucket: Bucket): Waiter | null => {
  while (bucket.order.length > 0) {
    const queueKey = bucket.order.shift() as string;
    const queue = bucket.queues.get(queueKey);
    if (!queue || queue.length === 0) {
      continue;
    }

    const waiter = queue.shift();
    if (!waiter) {
      continue;
    }

    // 该身份还有等待者：移到队尾，其他身份下一轮先走；空了就摘掉索引
    if (queue.length > 0) {
      bucket.order.push(queueKey);
    } else {
      bucket.queues.delete(queueKey);
    }

    return waiter;
  }

  return null;
};

/** 安排下一次放行 */
function schedule(bucket: Bucket): void {
  if (bucket.timer || bucket.order.length === 0) {
    return;
  }

  const wait = Math.max(0, bucket.lastGrantAt + bucket.intervalMs - Date.now());
  const expectedAt = Date.now() + wait;
  bucket.timer = setTimeout(() => {
    bucket.timer = null;
    const late = Date.now() - expectedAt;
    if (late >= TIMER_LATE_WARN_MS) {
      logTimerLate(bucket, late);
    }
    drain(bucket);
  }, wait);
  // 不要让闸门定时器阻止进程退出
  bucket.timer.unref?.();
}

/** 尝试放行一个等待者 */
const drain = (bucket: Bucket): void => {
  if (bucket.order.length === 0) {
    return;
  }

  const now = Date.now();
  if (now - bucket.lastGrantAt < bucket.intervalMs) {
    schedule(bucket);
    return;
  }

  const waiter = shiftNext(bucket);
  if (!waiter) {
    // 正常时序下 order 非空必然能取到 waiter；取不到说明索引与队列已失步，记录现场
    logDesync(bucket, 'drain 取不到等待者');
    return;
  }

  const waitedMs = now - waiter.enqueuedAt;
  const previousGrantAt = bucket.lastGrantAt;
  clearTimeout(waiter.timer);
  bucket.lastGrantAt = now;
  bucket.granted++;
  waiter.resolve();

  // 等得久的请求：记录本次调度决策，和「定时器延迟」一起构成完整过程证据
  if (waitedMs >= SLOW_GRANT_WARN_MS) {
    logSlowGrant(bucket, waiter, waitedMs, now, previousGrantAt);
  }

  if (bucket.order.length > 0) {
    schedule(bucket);
  }
};

/** 在单个桶里申请一次配额 */
const acquireBucket = (bucket: Bucket, identity: GateIdentity, queueKey: string): Promise<void> => {
  const now = Date.now();

  // 无人排队且距上次放行已够间隔：直接放行
  if (bucket.order.length === 0 && now - bucket.lastGrantAt >= bucket.intervalMs) {
    bucket.lastGrantAt = now;
    bucket.granted++;
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const waiter: Waiter = {
      queueKey,
      flow: identity.flow,
      enqueuedAt: now,
      resolve,
      reject: (error: GateTimeoutError) => {
        const queue = bucket.queues.get(queueKey);
        if (queue) {
          const at = queue.indexOf(waiter);
          if (at >= 0) {
            queue.splice(at, 1);
          }
          if (queue.length === 0) {
            bucket.queues.delete(queueKey);
            const orderIndex = bucket.order.indexOf(queueKey);
            if (orderIndex >= 0) {
              bucket.order.splice(orderIndex, 1);
            }
          }
        }
        bucket.timedOut++;
        reject(error);
      },
      timer: setTimeout(() => {
        logTimeoutSnapshot(bucket, queueKey, waiter);
        waiter.reject(new GateTimeoutError(queueKey, Date.now() - waiter.enqueuedAt));
      }, options.maxWaitMs),
    };
    waiter.timer.unref?.();

    const queue = bucket.queues.get(queueKey);
    if (queue) {
      queue.push(waiter);
      // 队列在、调度索引不在：这条请求不会被 drain 选中，只记录不修复
      if (!bucket.order.includes(queueKey)) {
        logDesync(bucket, `入队时 ${queueKey} 不在调度索引`);
      }
    } else {
      bucket.queues.set(queueKey, [waiter]);
      bucket.order.push(queueKey);
    }

    schedule(bucket);
  });
};

/**
 * 申请一次请求配额：依次通过 IP 层和 UID 层
 *
 * 由 HTTP 出口在「策略为 normal」时以显式身份调用；两层都 resolve 后才允许发请求。
 * 排队超过 {@link GateOptions.maxWaitMs} 会 reject，调用方应视为一次任务失败而非无限挂起。
 */
export const acquireRequestSlot = async (identity: GateIdentity): Promise<void> => {
  // 每次申请前检查是否跨时段；切换时重排已有桶（分钟级判断，开销可忽略）
  refreshForTimeWindow();
  const queueKey = identity.queueKey?.trim() || identity.flow;

  // 第一层：出口 IP。所有请求都过；未指定 localAddress 时是 default，
  // 再由别名表把「同一公网出口的不同网卡 / default」合并进同一个桶。
  const address = identity.egressKey?.trim()
    ? `egress:${identity.egressKey.trim()}`
    : resolveEgressKey(identity.localAddress?.trim() || 'default');
  await acquireBucket(getBucket(`ip:${address}`, 'ip'), identity, queueKey);

  // 第二层：账号闸门只约束「账号」。匿名请求没有账号身份，只过 IP 桶即可。
  const uid = identity.accountKey?.trim();
  if (!uid) return;
  await acquireBucket(getBucket(`uid:${uid}`, 'uid'), identity, queueKey);
};

/** 单个身份的排队统计 */
export interface GateTaskStats {
  queueKey: string;
  flow: GateFlow;
  pending: number;
  oldestWaitMs: number;
}

/** 单个桶的统计 */
export interface GateBucketStats {
  key: string;
  scope: GateScope;
  authenticated: boolean;
  intervalMs: number;
  pending: number;
  granted: number;
  timedOut: number;
  /** 距下一个令牌就绪的毫秒数 */
  nextGrantInMs: number;
  tasks: GateTaskStats[];
}

/** 闸门整体统计 */
export interface GateStats {
  options: GateOptions;
  pending: number;
  granted: number;
  timedOut: number;
  buckets: GateBucketStats[];
}

/**
 * 读取闸门运行状态（用于 /api/gate/stats 和排障）
 */
export const getGateStats = (): GateStats => {
  const now = Date.now();
  const list: GateBucketStats[] = [];
  let pending = 0;
  let granted = 0;
  let timedOut = 0;

  for (const bucket of buckets.values()) {
    const tasks: GateTaskStats[] = bucket.order.map((queueKey) => {
      const queue = bucket.queues.get(queueKey) || [];
      const oldest = queue[0];
      return {
        queueKey,
        flow: oldest?.flow ?? 'manual',
        pending: queue.length,
        oldestWaitMs: oldest ? now - oldest.enqueuedAt : 0,
      };
    });

    const bucketPending = tasks.reduce((sum, task) => sum + task.pending, 0);
    pending += bucketPending;
    granted += bucket.granted;
    timedOut += bucket.timedOut;

    list.push({
      key: bucket.key,
      scope: bucket.scope,
      authenticated: bucket.scope === 'uid',
      intervalMs: bucket.intervalMs,
      pending: bucketPending,
      granted: bucket.granted,
      timedOut: bucket.timedOut,
      nextGrantInMs: Math.max(0, bucket.lastGrantAt + bucket.intervalMs - now),
      tasks,
    });
  }

  list.sort((a, b) => b.pending - a.pending);

  return { options: { ...options }, pending, granted, timedOut, buckets: list };
};

/**
 * 清空闸门状态（仅用于测试）
 */
export const resetRequestGate = (): void => {
  for (const bucket of buckets.values()) {
    if (bucket.timer) {
      clearTimeout(bucket.timer);
      bucket.timer = null;
    }
    for (const queue of bucket.queues.values()) {
      for (const waiter of queue) {
        clearTimeout(waiter.timer);
      }
    }
  }
  buckets.clear();
  lastScheduleLogAt.clear();
  diagWindowStart = 0;
  diagWindowCount = 0;
  options.windows = [];
  options.ipAliases = {};
  activeIpMs = options.ipIntervalMs;
  activeUidMs = options.uidIntervalMs;
};
