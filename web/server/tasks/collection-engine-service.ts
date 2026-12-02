/**
 * 共享收藏夹监控引擎的 server 层封装
 *
 * 职责：
 * - 按「收藏夹账号」维护多个 CollectionMonitorEngine 实例：
 *   多公网 IP 场景下，每个入口可以配置一个独立的收藏夹账号，
 *   不同账号各自扫描、各自对账，互不串货；
 *   同一账号被多个入口复用时仍然只有一个循环，避免两个引擎互相把对方的商品当脏数据删掉；
 * - 解析「该入口的收藏夹账号」的带凭证 config；
 * - **收藏夹全权托管**：任务只说「要监控哪个商品」，加收藏 / 删收藏都走这里；
 * - 有账号且有订阅时启动引擎；账号变更 / 删除时重启或停止。
 *
 * 任务层因此完全不接触收藏夹凭据与收藏条目 ID，只保留「下单账号」与「收藏夹账号 ID」。
 *
 * 收藏一致性采用「双向对账」：引擎每轮全量扫描收藏夹后，
 * - 有订阅却没扫到的商品 → onMissing → ensureCollected 补收藏；
 * - 扫到却无订阅的商品 → onDirty → releaseCollected 删收藏。
 * 任务创建/删除因此不再直接操作收藏夹，任何一步失败都能在下一轮自愈。
 */

import {
  addProductToCollection,
  checkCollectionStock,
  removeProductFromCollection,
  CollectionMonitorEngine,
  type CollectionAccountConfig,
} from '@core'
import { getAccount } from '../utils/accountStore'
import { resolveAdapterConfigForAccount } from '../utils/adapterConfig'
import { collectionAccountIdForIngress } from '../utils/accountBindings'
import { createCollectionIndex, type CollectionIndexHandle } from './collection-index'
import { createCollectionCircuit } from './collection-circuit'
import {
  COLLECTION_INDEX_TTL_MS,
  COLLECTION_WRITE_GAP_MS,
} from '@core'

/** 固定页大小：与引擎一致 */
const PAGE_SIZE = 20
/** 全量翻页的最大页数，防止异常情况下无限翻 */
const PAGE_LIMIT = 50
/** 全量索引有效期：真相在 RATE_POLICIES.collection.index.cacheTtlMs */
const INDEX_TTL_MS = COLLECTION_INDEX_TTL_MS

interface CollectionGroup {
  /** 分组 key = 收藏夹账号 ID */
  accountId: string
  engine: CollectionMonitorEngine
  /** 商品 → 收藏条目 ID（按账号隔离，避免 A 账号的 collectId 被 B 账号复用） */
  collectIdCache: Map<string, string>
  /** 收藏夹全量索引：一次翻页填充，TTL 内后续商品命中缓存 */
  index: CollectionIndexHandle
  /** 当前引擎实际使用的账号 ID（用于检测账号变更） */
  activeAccountId: string
}

/** 收藏夹账号 ID → 引擎分组 */
const groups = new Map<string, CollectionGroup>()

/**
 * 恢复期标志：服务重启时任务逐个恢复，若第一个任务注册完就拉起引擎，
 * 其余任务尚未订阅，脏数据清理会误删它们的商品。恢复完成后统一启动。
 */
let restoring = false

/**
 * 按货号串行的收藏操作队列。
 *
 * 背景：重新发起（原地重建）时，老任务 abort → releaseCollected 把商品移出收藏夹，
 * 新任务几乎同时 ensureCollected 想把它加回来。两者若并发交错，可能出现「加回后才落地移除」
 * 或「查找命中旧缓存而未真正加回」，最终商品不在收藏夹、checkCount 永远 0。
 * 用 per-货号队列保证同一商品的加/移除严格按调用顺序执行，彻底消除该竞态。
 */
const collectOpQueue = new Map<string, Promise<unknown>>()
const enqueueCollectOp = <T>(productNo: string, op: () => Promise<T>): Promise<T> => {
  const no = String(productNo || '').trim()
  const prev = collectOpQueue.get(no) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(op)
  collectOpQueue.set(no, next)
  void next
    .finally(() => {
      // 仅当队列尾仍是本任务时才清理，避免误删后入队任务的引用
      if (collectOpQueue.get(no) === next) collectOpQueue.delete(no)
    })
    // 原 next 仍交给调用方处理；这里只吞掉 finally 派生链的 rejection，避免 unhandled
    .catch(() => {})
  return next
}

/**
 * 全局「加收藏」串行队列。
 *
 * 一手的 add_goods_collection 是限流敏感的写操作：进程重启时会批量 restore
 * 几十个收藏夹任务，若各自 ensureCollected 并发加收藏，会被一手风控返回「操作过于频繁」。
 * 这里把真正向一手发出的加收藏请求全局排队，逐个执行，避免批量恢复时打爆一手。
 * 加/删收藏本身已走闸门（collection.write flow），这里的串行与 300ms 间隔是额外节流。
 */
let addCollectionTail: Promise<unknown> = Promise.resolve()
const enqueueAddCollection = <T>(op: () => Promise<T>): Promise<T> => {
  // 与前一次加收藏之间留间隔，进一步降低一手写接口的频率风控概率
  const next = addCollectionTail.catch(() => {}).then(async () => {
    await new Promise(resolve => setTimeout(resolve, COLLECTION_WRITE_GAP_MS))
    return op()
  })
  addCollectionTail = next
  void next.catch(() => {})
  return next
}

/**
 * 该入口实际使用的收藏夹账号 ID
 *
 * 一个入口一个收藏夹账号，不再回退全局默认：未配置就是没有，
 * 避免多个入口共用一个账号（共用会互相把对方的商品当脏数据删掉）。
 */
export { collectionAccountIdForIngress }

/** 解析某个收藏夹账号的凭证 */
const resolveAccountConfigById = (
  accountId: string
): { accountId: string; config: CollectionAccountConfig } | null => {
  const id = String(accountId || '').trim()
  if (!id) return null

  const account = getAccount(id)
  if (!account) return null

  const resolved = resolveAdapterConfigForAccount(account)
  if (!resolved.hasCredential || !resolved.config.uid) return null

  return {
    accountId: id,
    config: {
      platform: 'yishou',
      adapterConfig: resolved.config,
      accountKey: resolved.config.uid,
    },
  }
}

/** 全量加载收藏夹索引：翻完整个收藏夹，构建 productNo -> collectId 映射 */
const loadFullCollectionIndex = async (accountId: string): Promise<Map<string, string>> => {
  const map = new Map<string, string>()
  const resolved = resolveAccountConfigById(accountId)
  if (!resolved) return map

  const { adapterConfig } = resolved.config
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const result = await checkCollectionStock(
      { platform: 'yishou', page, pageSize: PAGE_SIZE },
      { adapterConfig }
    )
    const items = [...result.inStockItems, ...result.outOfStockItems]
    if (items.length === 0) break
    for (const item of items) {
      const no = String(item.productNo || '').trim()
      if (no && item.collectId) map.set(no, item.collectId)
    }
    if (items.length < PAGE_SIZE) break
  }
  return map
}

/** 取（或创建）某个收藏夹账号的引擎分组 */
const getGroup = (accountId?: string): CollectionGroup => {
  const key = String(accountId || '').trim() || 'default'
  const existing = groups.get(key)
  if (existing) return existing

  const group: CollectionGroup = {
    accountId: key,
    engine: new CollectionMonitorEngine(),
    collectIdCache: new Map<string, string>(),
    index: createCollectionIndex(() => loadFullCollectionIndex(key), INDEX_TTL_MS),
    activeAccountId: '',
  }
  groups.set(key, group)
  return group
}

/** 任务没记录收藏夹账号时的兜底：归到 default 分组（该分组通常没有账号，会明确报错） */
const groupKeyOrFallback = (accountId?: string): string =>
  String(accountId || '').trim() || 'default'

/** 翻页查找某商品当前是否已在收藏夹，返回 collectId（走全量索引，命中则零请求） */
const findCollectId = async (group: CollectionGroup, productNo: string): Promise<string> =>
  group.index.find(productNo)

/** 一手在「商品已在收藏夹」时抛的错误：本地索引与真实状态错位，按已收藏兜底处理 */
const isAlreadyCollectedError = (error: unknown): boolean =>
  /已(?:经)?收藏/.test(error instanceof Error ? error.message : String(error))

/** 兜底刷新索引的冷却：病态商品（收藏夹接口永远扫不到）不能每轮都全量翻页 */
const INDEX_REFRESH_COOLDOWN_MS = 10 * 60_000
const lastIndexRefreshAt = new Map<string, number>()

/** 补收藏失败后的退避：避免同一条商品每轮都发一次必然失败的写请求 */
const MISSING_RETRY_COOLDOWN_MS = 5 * 60_000
const missingRetryAfter = new Map<string, number>()

/**
 * 熔断：连续 3 次补收藏失败（典型是「已收藏但列表不返回」）就停止重试，
 * 之后每 30 分钟探一次。继续硬试只会白刷日志、白翻全量索引、白占闸门配额。
 */
const collectCircuit = createCollectionCircuit({
  blockAfter: 3,
  probeMs: 30 * 60_000,
})

/** 熔断提示文案：直接给到任务卡片，用户知道下一步该做什么 */
const COLLECTION_BLOCKED_MESSAGE =
  '该商品在收藏夹里显示「已收藏」，但收藏夹列表接口不返回它，自动补收藏已停止。请到 App 里取消收藏后重新收藏，或删除任务后重建。'

export interface CollectionBlockEvent {
  /** true=熔断，false=已恢复 */
  blocked: boolean
  productNo: string
  accountId: string
  /** 连续失败次数（恢复时传 0） */
  attempts: number
  /** 熔断时间戳（恢复时为 0） */
  blockedAt: number
  message: string
}

type CollectionBlockListener = (event: CollectionBlockEvent, subscriberIds: string[]) => void

let collectionBlockListener: CollectionBlockListener | null = null

/** 任务层注册：熔断状态变化时把标记写进任务 state（服务层不反向依赖任务层） */
export const setCollectionBlockListener = (listener: CollectionBlockListener | null): void => {
  collectionBlockListener = listener
}

/** 通知任务层；listener 抛错不能影响引擎循环 */
const notifyCollectionBlock = (
  group: CollectionGroup,
  productNo: string,
  blocked: boolean,
  attempts: number
): void => {
  if (!collectionBlockListener) return
  const state = collectCircuit.peek(`${group.accountId}:${productNo}`)
  try {
    collectionBlockListener(
      {
        blocked,
        productNo,
        accountId: group.accountId,
        attempts,
        blockedAt: blocked ? (state?.blockedAt ?? Date.now()) : 0,
        message: blocked ? COLLECTION_BLOCKED_MESSAGE : '',
      },
      group.engine.subscriberIds(productNo)
    )
  } catch (error) {
    console.warn(
      `[CollectionEngine][${group.accountId}] 通知熔断状态失败 ${productNo}: ${
        error instanceof Error ? error.message : String(error)
      }`
    )
  }
}

/** 当前熔断状态（诊断 / 测试用） */
export const getCollectionBlockState = (
  productNo: string,
  accountId?: string
): { attempts: number; blockedAt: number } | null =>
  collectCircuit.peek(`${groupKeyOrFallback(accountId)}:${String(productNo || '').trim()}`)

/**
 * 重启恢复：把任务 state 里的熔断标记种回内存。
 *
 * 不种的话，每次部署重启都会重新试 3 次（约 15 分钟）才再次熔断，
 * 期间又会白翻几轮全量索引，卡片上的提示也会短暂消失。
 */
export const seedCollectionBlock = (
  productNo: string,
  accountId: string | undefined,
  state: { attempts: number; blockedAt: number }
): void => {
  const no = String(productNo || '').trim()
  if (!no) return
  collectCircuit.seed(`${groupKeyOrFallback(accountId)}:${no}`, state)
}

/**
 * 确保商品在收藏夹里（幂等）。
 *
 * 已在收藏夹则复用原条目，不重复添加；添加失败抛错，由任务创建流程转为创建失败。
 * 返回 collectId。
 */
export const ensureCollected = (productNo: string, accountId?: string): Promise<string> => {
  const no = String(productNo || '').trim()
  if (!no) return Promise.reject(new Error('收藏夹通道需要商品货号（productNo）'))
  const group = getGroup(groupKeyOrFallback(accountId))

  // 与 releaseCollected 共用 per-货号队列：重发时先移除、后加回，顺序确定
  return enqueueCollectOp(no, async () => {
    const resolved = resolveAccountConfigById(group.accountId)
    if (!resolved) {
      throw new Error('当前入口还没有配置收藏夹账号，或该账号缺少登录态，请先在「系统配置」里指定')
    }

    // 占位：从「加入收藏夹」到「任务订阅」之间，引擎扫到它也不会当脏数据删掉
    group.engine.reserve(no)

    try {
      const cached = group.collectIdCache.get(no) || group.engine.getCollectId(no)
      if (cached) {
        group.collectIdCache.set(no, cached)
        return cached
      }

      const found = await findCollectId(group, no)
      if (found) {
        group.collectIdCache.set(no, found)
        return found
      }

      const added = await enqueueAddCollection(() =>
        addProductToCollection(
          { platform: 'yishou', productNo: no },
          { adapterConfig: resolved.config.adapterConfig }
        )
      )
      if (added.collectId) {
        group.collectIdCache.set(no, added.collectId)
        // 增量写入全量索引：后续同批商品命中缓存，且本商品不会因 TTL 过期被误判为未收藏
        group.index.set(no, added.collectId)
      }
      return added.collectId
    } catch (error) {
      // 一手说「该商品已收藏」，本地索引里却没有：索引和真实收藏夹错位了。
      // 最典型的成因是 releaseCollected 先清缓存/索引、再发删除请求，删除超时或被风控拦下后
      // 商品仍在收藏夹，但本地已经忘了它的 collectId；此后每轮都判定缺失、每轮去加、每轮报已收藏，
      // 商品永远扫不到、checkCount 卡在 0。这里强制刷新一次全量索引再查，命中就复用。
      if (isAlreadyCollectedError(error)) {
        const refreshKey = `${group.accountId}:${no}`
        const lastAt = lastIndexRefreshAt.get(refreshKey) ?? 0
        if (Date.now() - lastAt >= INDEX_REFRESH_COOLDOWN_MS) {
          lastIndexRefreshAt.set(refreshKey, Date.now())
          try {
            await group.index.refresh()
            const found = await group.index.find(no)
            if (found) {
              group.collectIdCache.set(no, found)
              return found
            }
          } catch {
            // 刷新失败（接口超时等）：按原始错误抛出，下一轮再试
          }
        }
      }
      group.engine.unreserve(no)
      throw error
    }
  }).then(collectId => {
    // 任何路径成功（缓存命中 / 索引命中 / 新加 / 自愈刷新）都算恢复正常，
    // 顺手解掉熔断标记：用户手动取消收藏后重建任务时，不必等探针周期。
    if (collectCircuit.recordSuccess(`${group.accountId}:${no}`)) {
      notifyCollectionBlock(group, no, false, 0)
    }
    return collectId
  })
}

/**
 * 把商品移出收藏夹（幂等）。
 *
 * 清理属于尽力而为：找不到条目、账号失效、商品已被移除都只记日志，不影响任务删除。
 * 与 ensureCollected 共用 per-货号队列；移除成功后同步清掉两层缓存，
 * 避免引擎残留旧 collectId 让下一次 ensureCollected 假命中。
 */
export const releaseCollected = (productNo: string, accountId?: string): Promise<void> => {
  const no = String(productNo || '').trim()
  if (!no) return Promise.resolve()
  const group = getGroup(groupKeyOrFallback(accountId))

  return enqueueCollectOp(no, async () => {
    const resolved = resolveAccountConfigById(group.accountId)
    if (!resolved) {
      console.warn(`[CollectionEngine] 收藏夹账号不可用，跳过清理 ${no}（账号 ${group.accountId}）`)
      return
    }

    let collectId = group.collectIdCache.get(no) || group.engine.getCollectId(no) || ''
    if (!collectId) {
      try {
        collectId = await findCollectId(group, no)
      } catch (error) {
        console.warn(
          `[CollectionEngine] 查找收藏条目失败 ${no}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }

    // 无论是否真的发出移除请求，都先清掉缓存：旧的 collectId 已不可信，
    // 留着只会让后续 ensureCollected 误判「商品已在收藏夹」而跳过真正加回。
    // 全量索引也要清本商品，否则 TTL 期内会假命中「已收藏」。
    group.collectIdCache.delete(no)
    group.engine.forgetProduct(no)
    group.index.remove(no)
    if (!collectId || collectId === '0') return

    try {
      await removeProductFromCollection(
        { platform: 'yishou', productNo: no, collectId },
        { adapterConfig: resolved.config.adapterConfig }
      )
    } catch (error) {
      console.warn(
        `[CollectionEngine] 清理收藏失败 ${no}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  })
}

/** 指定账号（或全部账号）是否还有任务订阅（用于「改账号前拦截」） */
export const hasCollectionSubscriptions = (accountId?: string): boolean => {
  if (accountId !== undefined) {
    return (groups.get(String(accountId).trim() || 'default')?.engine.size ?? 0) > 0
  }
  for (const group of groups.values()) {
    if (group.engine.size > 0) return true
  }
  return false
}

/** 停掉一个分组并清空它的账号相关缓存 */
const stopGroup = (group: CollectionGroup): void => {
  if (group.engine.isRunning) group.engine.stop()
  group.activeAccountId = ''
  group.index.clear()
  group.collectIdCache.clear()
}

/**
 * 同步某个账号（不传则全部账号）的引擎运行状态：
 * - 恢复期不启动，等任务全部恢复完统一拉起；
 * - 账号存在且有凭证、当前有订阅 → 启动（账号变了则先停再启）；
 * - 账号缺失 / 无凭证 / 订阅数归零 → 停止。
 */
export const syncCollectionEngine = (accountId?: string): void => {
  if (restoring) return

  const targets =
    accountId === undefined ? [...groups.values()] : [getGroup(groupKeyOrFallback(accountId))]

  for (const group of targets) {
    const resolved = resolveAccountConfigById(group.accountId)

    if (!resolved || group.engine.size === 0) {
      if (group.engine.isRunning || group.activeAccountId) stopGroup(group)
      continue
    }

    // 账号变了（理论上分组 key 即账号，不会发生；保留防御）：停掉旧循环重新加载
    if (group.engine.isRunning && group.activeAccountId !== resolved.accountId) {
      stopGroup(group)
    }

    if (!group.engine.isRunning) {
      try {
        group.engine.start(resolved.config, {
          log: (message, level = 'info') => {
            const line = `[CollectionEngine][${group.accountId}] ${message}`
            if (level === 'error') console.error(line)
            else if (level === 'warn') console.warn(line)
            else console.log(line)
          },
          // 双向对账（收藏夹完全收敛到「订阅清单」这一期望状态）：
          // - onDirty：扫到但无订阅 → 删除收藏（经 releaseCollected 走闸门 + per-货号队列 + 清缓存）。
          //   任务删除/完成时只需 unsubscribe，无需再手动 releaseCollected——漏了也能自愈。
          // - onMissing：有订阅但连续几轮没扫到 → 补收藏（经 ensureCollected，幂等 + 走串行队列）。
          //   任务创建时不再手动 ensureCollected——失败或收藏夹被外部改动都能在下一轮补回。
          // 引擎默认的多轮阈值 + 占位保护仍在，防止服务恢复期 / 创建窗口误判。
          onDirty: item => {
            void releaseCollected(item.productNo, group.accountId)
          },
          onMissing: productNo => {
            const retryKey = `${group.accountId}:${productNo}`
            // 熔断期内直接跳过：病态商品（已收藏但列表不返回）再试也是同样的错，
            // 只会白刷日志、白翻索引、白占闸门配额。到探针时间会放行一次。
            if (!collectCircuit.shouldAttempt(retryKey)) return
            // 失败退避：一手返回「已收藏」又扫不到的病态商品，不能每轮都发一次必然失败的写请求
            if (Date.now() < (missingRetryAfter.get(retryKey) ?? 0)) return
            void ensureCollected(productNo, group.accountId)
              .then(() => {
                missingRetryAfter.delete(retryKey)
              })
              .catch(error => {
                missingRetryAfter.set(retryKey, Date.now() + MISSING_RETRY_COOLDOWN_MS)
                const { state, justBlocked } = collectCircuit.recordFailure(retryKey)
                const reason = error instanceof Error ? error.message : String(error)
                if (justBlocked) {
                  // 连续失败到阈值：停手，并把「需人工处理」推给任务卡片
                  notifyCollectionBlock(group, productNo, true, state.attempts)
                  console.warn(
                    `[CollectionEngine][${group.accountId}] 补收藏连续失败 ${state.attempts} 次，已停止重试 ${productNo}: ${reason}（请在 App 取消收藏后重新收藏）`
                  )
                  return
                }
                // 熔断后的探针失败：只留一行，不再逐次刷屏
                if (state.blockedAt) return
                console.warn(
                  `[CollectionEngine][${group.accountId}] 对账补收藏失败 ${productNo}: ${reason}`
                )
              })
          },
        })
        group.activeAccountId = resolved.accountId
      } catch (error) {
        console.error(`[CollectionEngine][${group.accountId}] 启动失败:`, error)
      }
    }
  }
}

/** 获取某个账号的引擎实例（供任务订阅 / 注销）；不传则用默认收藏夹账号 */
export const getCollectionEngine = (accountId?: string): CollectionMonitorEngine =>
  getGroup(groupKeyOrFallback(accountId)).engine

/** 当前各分组订阅情况（诊断 / 测试用） */
export const listCollectionGroups = (): Array<{
  accountId: string
  size: number
  running: boolean
}> =>
  [...groups.values()].map(group => ({
    accountId: group.accountId,
    size: group.engine.size,
    running: group.engine.isRunning,
  }))

/** 进入恢复期：抑制引擎自动启动 */
export const beginCollectionRestore = (): void => {
  restoring = true
}

/** 恢复结束：统一拉起所有账号的引擎 */
export const endCollectionRestore = (): void => {
  restoring = false
  syncCollectionEngine()
}

/** 服务启动时调用：若有订阅任务（恢复时注册）且有账号，则拉起引擎 */
export const bootstrapCollectionEngine = (): void => {
  syncCollectionEngine()
}
