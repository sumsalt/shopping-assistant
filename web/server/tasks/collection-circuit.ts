/**
 * 收藏夹「补收藏」熔断器（纯逻辑，便于单测）
 *
 * 背景：个别商品在一手侧「显示已收藏、收藏夹列表却不返回」，本地索引永远查不到
 * collectId。这类商品每轮都被判定为「缺失」，于是每 5 分钟发一次必然失败的加收藏
 * 请求，还会触发索引全量刷新（几十页翻页）——既刷日志、又挤占闸门配额，且永远不会
 * 自愈（列表接口压根不返回它）。
 *
 * 这里按「账号:货号」统计连续失败次数：连续 N 次失败后熔断，停止补收藏；熔断期间
 * 每隔 probeMs 允许一次探测（半开），成功即恢复。状态由调用方同步给任务，前端据此
 * 提示「需人工在 App 取消收藏后重新收藏」。
 */

export interface CollectionCircuitState {
  /** 连续失败次数（含探测失败） */
  attempts: number
  /** 熔断时间戳；0 表示未熔断 */
  blockedAt: number
}

export interface CollectionCircuitOptions {
  /** 连续失败多少次后熔断 */
  blockAfter: number
  /** 熔断后允许再试一次的间隔（半开探测） */
  probeMs: number
  /** 注入时钟（测试用） */
  now?: () => number
}

export interface CollectionCircuit {
  /** 本次是否应该发起补收藏 */
  shouldAttempt(key: string): boolean
  /** 记一次失败；justBlocked 表示本次刚好触发熔断（需要通知任务层） */
  recordFailure(key: string): { state: CollectionCircuitState; justBlocked: boolean }
  /** 记一次成功；返回是否从熔断状态恢复（需要通知任务层解除标记） */
  recordSuccess(key: string): boolean
  /** 读取当前状态（未记录返回 null） */
  peek(key: string): CollectionCircuitState | null
  /** 重启后用任务里的旧标记恢复熔断（避免每次重启都重新踩一遍） */
  seed(key: string, state: CollectionCircuitState): void
  /** 清空某个 key 或全部 */
  reset(key?: string): void
}

export const createCollectionCircuit = (options: CollectionCircuitOptions): CollectionCircuit => {
  const { blockAfter, probeMs } = options
  const now = options.now ?? Date.now
  const states = new Map<string, CollectionCircuitState>()

  return {
    shouldAttempt(key) {
      const state = states.get(key)
      if (!state) return true
      if (!state.blockedAt) return true
      return now() - state.blockedAt >= probeMs
    },

    recordFailure(key) {
      const prev = states.get(key) ?? { attempts: 0, blockedAt: 0 }
      const attempts = prev.attempts + 1

      // 已经熔断：这是半开探测失败，重新计时，避免每次失败都重置成「刚熔断」
      if (prev.blockedAt) {
        const next = { attempts, blockedAt: now() }
        states.set(key, next)
        return { state: next, justBlocked: false }
      }

      const justBlocked = attempts >= blockAfter
      const next = { attempts, blockedAt: justBlocked ? now() : 0 }
      states.set(key, next)
      return { state: next, justBlocked }
    },

    recordSuccess(key) {
      const prev = states.get(key)
      if (!prev) return false
      states.delete(key)
      // 只有曾经熔断过才需要通知任务层解除提示；
      // 熔断前的零星失败（1~2 次）不该在界面上留下痕迹。
      return prev.blockedAt > 0
    },

    peek(key) {
      return states.get(key) ?? null
    },

    seed(key, state) {
      if (state.attempts <= 0) return
      states.set(key, {
        attempts: state.attempts,
        blockedAt: state.blockedAt > 0 ? state.blockedAt : 0,
      })
    },

    reset(key) {
      if (key === undefined) states.clear()
      else states.delete(key)
    },
  }
}
