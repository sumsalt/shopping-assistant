/**
 * 共享收藏夹监控引擎（实验分支：多任务共用一个收藏夹循环）
 *
 * 与「每个监控任务各自跑循环」不同：
 * - 收藏夹通道的任务不自己轮询，而是把商品注册到这里；
 * - 全局只有一个循环，按固定 pageSize=20 全量翻页读取收藏夹；
 * - 每页商品按 goods_no 找到订阅者，把最新状态推给它；
 * - 未被任何任务订阅的商品视为脏数据，交给 dirtyHandler 清理（取消收藏）。
 *
 * 节奏完全由全局请求闸门控制：翻页请求带收藏夹账号的登录态，进登录桶串行放行；
 * 引擎自身不 sleep——翻完一轮立即进入下一轮，下一次查收藏夹时会被闸门挡住。
 *
 * 本模块只负责「检测 + 分发」，不碰任务状态、不碰数据库、不发邮件、不下单；
 * 这些交给订阅者在 handler 里复用各自的既有逻辑。
 */

import { checkCollectionStock, removeProductFromCollection } from './stock-check';
import type { AdapterConfig } from './adapters';
import type { CollectionStockResult } from './types';

/** 收藏夹账号凭证（登录态 + 出口 IP） */
export interface CollectionAccountConfig {
  platform: 'yishou';
  adapterConfig: AdapterConfig;
  /** 账号 uid，用于闸门 UID 桶分桶 */
  accountKey: string;
}

/** 单个商品的检测结果回调 */
export type CollectionItemHandler = (item: CollectionStockResult) => void | Promise<void>;

/** 脏数据（无订阅商品）处理回调 */
export type CollectionDirtyHandler = (item: CollectionStockResult) => void | Promise<void>;

export interface CollectionMonitorConfig {
  /** 每页数量，固定 20 */
  pageSize?: number;
  /** 日志回调 */
  log?: (message: string, level?: 'info' | 'warn' | 'error') => void;
  /** 脏数据处理（默认取消收藏）：收藏夹里有但没有任务订阅的商品 */
  onDirty?: CollectionDirtyHandler;
  /**
   * 缺失处理（自动补收藏）：有任务订阅但连续若干轮都没在收藏夹扫到的商品。
   * 与 onDirty 构成双向对账，让收藏夹自动收敛到「订阅清单」这一期望状态。
   */
  onMissing?: (productNo: string) => void | Promise<void>;
  /** 单轮异常回调 */
  onError?: (error: unknown) => void;
  /** 单轮扫描异常后的重试基准退避毫秒（默认 1000，指数增长到 15s）；测试可设 0 */
  errorRetryDelayMs?: number;
}

/** 可被 abort 打断的 sleep：异常退避等待时用，stop 能立即唤醒而不必干等 */
const sleepAbortable = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    if (signal.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

interface Subscription {
  /** 订阅者身份（任务 ID）：同一货号下多个任务各自独立，互不覆盖 */
  subscriberId: string;
  handler: CollectionItemHandler;
}

/** 连续多少轮无人订阅才判定为脏数据（恢复期保护） */
const MISS_THRESHOLD = 2;

/** 连续多少轮「有订阅但收藏夹里没有」才补收藏（防止单轮漏扫/分页抖动误补） */
const MISSING_THRESHOLD = 2;

/** 占位有效期：创建任务到订阅完成之间的窗口，超时自动失效，避免残留占位阻止清理 */
const RESERVE_TTL_MS = 60_000;

/**
 * 共享收藏夹监控引擎。
 *
 * 由 server 层持有单例；start 后常驻，stop 后清空订阅并终止循环。
 */
export class CollectionMonitorEngine {
  /**
   * 货号 → （订阅者 ID → 订阅）。
   * 一个 goods_no 可同时被多个任务订阅（如到货 + 价格盯同一商品），
   * 按 taskId 区分、互不覆盖；注销时只删自己那条，不影响同货号其他任务。
   */
  private readonly subscriptions = new Map<string, Map<string, Subscription>>();
  /** 最近一次扫描到的 goods_no → collect_id（供外部按商品移除收藏） */
  private readonly collectIds = new Map<string, string>();
  /** 连续多少轮「在收藏夹里但没有订阅」；达到阈值才当脏数据清理，避免恢复期误删 */
  private readonly missCounts = new Map<string, number>();
  /** 连续多少轮「有订阅但收藏夹里没有」；达到阈值才补收藏，避免单轮漏扫误补 */
  private readonly missingCounts = new Map<string, number>();
  /**
   * 占位：创建任务时「已加入收藏夹、但任务尚未订阅」的窗口。
   * 期间扫描到该商品不清理，避免刚加进去就被当脏数据删掉。
   */
  private readonly reserved = new Map<string, number>();
  private controller: AbortController | null = null;
  private running = false;
  private config: CollectionMonitorConfig = {};
  private account: CollectionAccountConfig | null = null;

  /**
   * 注册一个商品的监听；同一 goods_no 可被多个任务订阅，按 subscriberId 区分。
   * 同一任务重复订阅同一货号只会覆盖自己那条，不影响其他任务。
   */
  subscribe(productNo: string, subscriberId: string, handler: CollectionItemHandler): void {
    const key = String(productNo || '').trim();
    if (!key) return;
    let subs = this.subscriptions.get(key);
    if (!subs) {
      subs = new Map();
      this.subscriptions.set(key, subs);
    }
    subs.set(subscriberId, { subscriberId, handler });
    // 任务已接管，占位使命结束；刚订阅的商品重新开始计缺失轮数
    this.reserved.delete(key);
    this.missingCounts.delete(key);
  }

  /**
   * 占位一个即将订阅的商品（创建任务、加入收藏夹前后调用）。
   * 占位期间扫描到它不会被当作脏数据清理。
   */
  reserve(productNo: string): void {
    const key = String(productNo || '').trim();
    if (!key) return;
    this.reserved.set(key, Date.now());
  }

  /** 取消占位（创建失败时回滚） */
  unreserve(productNo: string): void {
    this.reserved.delete(String(productNo || '').trim());
  }

  /**
   * 注销一个任务对该商品的监听；只删该任务那条，不影响同货号的其他任务。
   * 该货号最后一个订阅被移除后，缺失计数失去意义，清掉避免下次重新订阅残留旧计数。
   */
  unsubscribe(productNo: string, subscriberId: string): void {
    const key = String(productNo || '').trim();
    const subs = this.subscriptions.get(key);
    if (!subs) return;
    subs.delete(subscriberId);
    if (subs.size === 0) {
      this.subscriptions.delete(key);
      // 不再有订阅后，缺失计数没有意义；清掉避免下次重新订阅时残留旧计数
      this.missingCounts.delete(key);
    }
  }

  /** 该商品是否至少被一个任务订阅 */
  has(productNo: string): boolean {
    return (this.subscriptions.get(String(productNo || '').trim())?.size ?? 0) > 0;
  }

  /** 订阅了该商品的任务 ID（补收藏熔断时用来定位该标记哪些任务） */
  subscriberIds(productNo: string): string[] {
    const subs = this.subscriptions.get(String(productNo || '').trim());
    return subs ? Array.from(subs.keys()) : [];
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** 当前订阅数（按任务计；同一货号被多个任务订阅会分别计数） */
  get size(): number {
    let total = 0;
    for (const subs of this.subscriptions.values()) total += subs.size;
    return total;
  }

  /**
   * 启动常驻循环。
   *
   * @param account 收藏夹账号凭证；必须带登录态（uid/token），否则抛错
   */
  start(account: CollectionAccountConfig, config: CollectionMonitorConfig = {}): void {
    if (this.running) return;
    if (!account.accountKey?.trim()) {
      throw new Error('收藏夹监控账号缺少登录态（uid），无法启动共享循环');
    }

    this.account = account;
    this.config = config;
    this.running = true;
    const controller = new AbortController();
    this.controller = controller;

    const log = config.log ?? (() => {});
    const pageSize = config.pageSize && config.pageSize > 0 ? Math.floor(config.pageSize) : 20;

    // 翻页请求经 checkCollectionStock → adapter(directClient)，自带 collection.sync flow
    // 与账号身份（uid / localAddress），由闸门按 IP + UID 桶控制节奏（不 sleep）。
    void (async () => {
        log('收藏夹共享循环已启动', 'info');
        let consecutiveFailures = 0;
        const baseRetry = this.config.errorRetryDelayMs ?? 1000;
        try {
          while (!controller.signal.aborted) {
            try {
              await this.scanOnce(account, pageSize, controller.signal, log);
              // 成功一轮即清零连续失败计数，恢复正常节奏
              consecutiveFailures = 0;
              // 不 sleep：立即进入下一轮，下一次翻页请求会被闸门挡住
            } catch (error) {
              if (controller.signal.aborted) break;
              // 单轮异常（超时 / 502 等）不再终止整个循环：记日志、退避后续跑。
              // 否则一次一手接口抖动就会让所有订阅商品永远扫不到、checkCount 卡在 0。
              consecutiveFailures += 1;
              log(
                `收藏夹单轮扫描失败（连续 ${consecutiveFailures} 次）: ${
                  error instanceof Error ? error.message : String(error)
                }`,
                'error'
              );
              this.config.onError?.(error);
              // 指数退避封顶 15s，避免接口持续故障时疯狂空转；abort 可立即打断
              const backoff = Math.min(baseRetry * 2 ** (consecutiveFailures - 1), 15_000);
              await sleepAbortable(backoff, controller.signal);
            }
          }
        } finally {
          this.running = false;
          this.controller = null;
          log('收藏夹共享循环已停止', 'info');
        }
    })();
  }

  /** 停止循环（不清空订阅；订阅由各任务删除时自行 unsubscribe） */
  stop(): void {
    this.running = false;
    this.controller?.abort();
    this.controller = null;
    this.account = null;
    // 账号可能已变，缓存与计数一并作废
    this.collectIds.clear();
    this.missCounts.clear();
    this.missingCounts.clear();
    this.reserved.clear();
  }

  /** 该商品最近一次扫描到的收藏条目 ID（没有则 undefined） */
  getCollectId(productNo: string): string | undefined {
    return this.collectIds.get(String(productNo || '').trim());
  }

  /**
   * 忘记某个商品的缓存态（收藏条目 ID、未命中计数、占位）。
   * 由 server 层在「成功把商品移出收藏夹」后调用：否则引擎残留的旧 collectId 会让
   * 下一次 ensureCollected 命中假缓存、误以为商品还在收藏夹，导致重新发起后扫不到。
   */
  forgetProduct(productNo: string): void {
    const key = String(productNo || '').trim();
    this.collectIds.delete(key);
    this.missCounts.delete(key);
    this.missingCounts.delete(key);
    this.reserved.delete(key);
  }

  /** 单轮：全量翻页直到某页不足 pageSize */
  private async scanOnce(
    account: CollectionAccountConfig,
    pageSize: number,
    signal: AbortSignal,
    log: (message: string, level?: 'info' | 'warn' | 'error') => void
  ): Promise<void> {
    /** 本轮出现过的商品；用于清理「已从收藏夹消失」的未命中计数 */
    const seen = new Set<string>();

    for (let page = 1; ; page++) {
      if (signal.aborted) return;

      const result = await checkCollectionStock(
        { platform: account.platform, page, pageSize },
        { adapterConfig: account.adapterConfig }
      );

      const items = [...result.inStockItems, ...result.outOfStockItems];
      if (items.length === 0) break;

      // 已拉取的这一页完整处理完（哪怕中途 stop），避免半页数据被丢弃
      for (const item of items) {
        const no = String(item.productNo || '').trim();
        if (!no) continue;
        seen.add(no);
        if (item.collectId) this.collectIds.set(no, item.collectId);

        const subs = this.subscriptions.get(no);
        if (subs && subs.size > 0) {
          this.missCounts.delete(no);
          // 同货号可能被多个任务订阅（到货 + 价格），逐个回调，互不覆盖。
          // 单个 handler 抛错不影响其他订阅者，也不影响整轮扫描。
          for (const sub of subs.values()) {
            try {
              await sub.handler(item);
            } catch (error) {
              log(
                `分发商品 ${no} 给订阅者 ${sub.subscriberId} 失败: ${
                  error instanceof Error ? error.message : String(error)
                }`,
                'error'
              );
            }
          }
          continue;
        }

        // 占位中（创建任务 → 订阅之间的窗口）：不清理也不累计未命中
        const reservedAt = this.reserved.get(no);
        if (reservedAt !== undefined) {
          if (Date.now() - reservedAt <= RESERVE_TTL_MS) {
            this.missCounts.delete(no);
            continue;
          }
          this.reserved.delete(no);
        }

        // 未订阅：连续 MISS_THRESHOLD 轮都无人认领才清理，
        // 避免服务重启时「任务尚未恢复完」把正常商品当脏数据删掉。
        const miss = (this.missCounts.get(no) ?? 0) + 1;
        this.missCounts.set(no, miss);
        if (miss >= MISS_THRESHOLD) {
          this.missCounts.delete(no);
          await this.handleDirty(item, account);
        }
      }

      // 不足一页说明到底了
      if (items.length < pageSize) break;
    }

    // 本轮已消失的商品：清掉未命中计数，避免下次出现直接触发清理
    for (const no of this.missCounts.keys()) {
      if (!seen.has(no)) this.missCounts.delete(no);
    }

    // 双向对账的另一半：有任务订阅但本轮没在收藏夹扫到的商品。
    // 每轮都是全量翻页，连续 MISSING_THRESHOLD 轮都没扫到才补，避免单轮漏扫/分页抖动误补。
    // 补收藏幂等（onMissing 内部会先查全量索引），即使偶发误判也不会重复添加。
    if (this.config.onMissing) {
      // 扫到的商品一律不缺，先清计数
      for (const no of seen) this.missingCounts.delete(no);

      for (const productNo of this.subscriptions.keys()) {
        if (seen.has(productNo)) continue;
        // 占位窗口内（正在加收藏，尚未扫到）跳过，避免和补收藏操作打架
        const reservedAt = this.reserved.get(productNo);
        if (reservedAt !== undefined && Date.now() - reservedAt <= RESERVE_TTL_MS) {
          this.missingCounts.delete(productNo);
          continue;
        }
        const missing = (this.missingCounts.get(productNo) ?? 0) + 1;
        this.missingCounts.set(productNo, missing);
        if (missing >= MISSING_THRESHOLD) {
          this.missingCounts.delete(productNo);
          await this.handleMissing(productNo);
        }
      }
    }
  }

  /** 处理缺失商品：有订阅却不在收藏夹，交给 onMissing 补收藏 */
  private async handleMissing(productNo: string): Promise<void> {
    const onMissing = this.config.onMissing;
    if (!onMissing) return;
    try {
      await onMissing(productNo);
    } catch (error) {
      this.config.log?.(
        `补收藏 ${productNo} 失败: ${error instanceof Error ? error.message : String(error)}`,
        'warn'
      );
    }
  }

  /** 处理脏数据商品 */
  private async handleDirty(item: CollectionStockResult, account: CollectionAccountConfig): Promise<void> {
    const dirty = this.config.onDirty;
    if (dirty) {
      await dirty(item);
      return;
    }
    // 默认清理：取消收藏
    if (!item.collectId || item.collectId === '0') return;
    try {
      await removeProductFromCollection(
        {
          platform: account.platform,
          productNo: item.productNo,
          collectId: item.collectId,
          productId: item.productId,
        },
        { adapterConfig: account.adapterConfig }
      );
    } catch (error) {
      this.config.log?.(
        `清理脏数据 ${item.productNo} 失败: ${error instanceof Error ? error.message : String(error)}`,
        'warn'
      );
    }
  }
}
