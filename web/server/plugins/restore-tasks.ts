/**
 * 服务启动时恢复监控任务
 *
 * 进程重启后，从 SQLite 取出仍处于 running 的任务：
 * 1. 剩余时长按「原始创建时间 + 配置时长」重新计算，已到期的标记完成
 * 2. 未到期的交回各 definition 续跑，进度沿用重启前的数据
 *
 * 具体逻辑都在 TaskService.restoreAll，这里只做遍历与退出刷盘。
 * 同时拉起请求审计的摘要定时器（异常告警由 HTTP 出口的 record 实时触发，不依赖这里）。
 */

import { startAuditReporter, stopAuditReporter } from '@core'
import { closeDb } from '../utils/db'
import { flushTasks, listRunningTasks } from '../tasks/engine/store'
import { taskServices } from '../tasks/kinds'
import {
  beginCollectionRestore,
  endCollectionRestore,
  seedCollectionBlock,
} from '../tasks/collection-engine-service'

/** 避免开发环境热更新时重复执行 */
let restored = false

/**
 * 把任务里的收藏夹熔断标记种回内存
 *
 * 任务 state 是持久化的，熔断状态是内存态。不种回去的话，每次重启都要重新失败
 * 3 次才再次熔断，期间白翻几轮全量索引，卡片上的提示也会短暂消失。
 */
const seedCollectionBlocks = () => {
  for (const kind of ['price', 'stock'] as const) {
    for (const row of listRunningTasks<{ collection?: { productNo?: string; accountId?: string; blocked?: { at: number; attempts: number } } }>(kind)) {
      const custody = row.state?.collection
      if (!custody?.productNo || !custody.blocked) continue
      seedCollectionBlock(custody.productNo, custody.accountId, {
        attempts: custody.blocked.attempts,
        blockedAt: custody.blocked.at,
      })
    }
  }
}

const restoreAllTasks = () => {
  if (restored) return
  restored = true

  // 恢复期先压住收藏夹引擎：任务逐个恢复，若第一个订阅就拉起循环，
  // 其余任务尚未注册，脏数据清理会误删它们刚恢复的商品。
  beginCollectionRestore()
  try {
    seedCollectionBlocks()
    const counts: Record<string, number> = {}
    let total = 0

    for (const service of taskServices) {
      const count = service.restoreAll()
      counts[service.definition.label] = count
      total += count
    }

    if (total > 0) {
      const detail = Object.entries(counts)
        .filter(([, count]) => count > 0)
        .map(([label, count]) => `${label} ${count} 个`)
        .join(' / ')
      console.log(`[Restore] 已续跑任务：${detail}`)
    }
  } catch (error) {
    console.error('[Restore] 恢复任务失败:', error)
  } finally {
    // 所有任务订阅已就绪，这里统一拉起收藏夹引擎
    endCollectionRestore()
  }
}

export default defineNitroPlugin(() => {
  // 等服务器初始化完成再拉起任务，避免阻塞启动
  const timer = setTimeout(() => {
    restoreAllTasks()
    // 请求审计摘要定时器：与任务恢复一起启动，unref 不阻止退出
    try {
      startAuditReporter()
    } catch {
      // 审计启动失败不影响服务
    }
  }, 1500)
  if (typeof timer.unref === 'function') {
    timer.unref()
  }

  // 进程退出前把节流中的数据刷盘并关闭数据库
  const flush = () => {
    try {
      stopAuditReporter()
    } catch {
      // 忽略退出异常
    }
    try {
      flushTasks()
      closeDb()
    } catch {
      // 忽略退出异常
    }
  }

  process.once('SIGINT', flush)
  process.once('SIGTERM', flush)
  process.once('beforeExit', flush)
})
