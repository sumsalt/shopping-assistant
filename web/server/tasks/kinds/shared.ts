/**
 * 任务种类共享的纯工具
 *
 * 输入解析、事件写入这类规则在所有任务里必须一致，集中在这里维护；
 * 各定义文件只关心自己的业务钩子与状态映射。
 */

import type { TaskEvent } from '@core/contract'
import { capEvents } from '../engine/types'

/** 每个任务保留的最大事件数（与引擎契约一致） */
export const MAX_EVENTS = 50

/** 数值解析：非法值（NaN / 非数字）回退默认值 */
export const num = (value: unknown, fallback: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** SKU 列表归一：去空、去重、限量（默认最多 50 个） */
export const readSkus = (raw: unknown, limit = 50): string[] => {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map(item => String(item ?? '').trim()).filter(Boolean))].slice(0, limit)
}

export interface PushEventOptions {
  /** 事件上限，默认 MAX_EVENTS */
  maxEvents?: number
  /** 同类型 + 同秒去重，默认开启（定时下单不启用，保留每次状态迁移） */
  dedupe?: boolean
}

/** 写入一条事件：可选去重、置顶、截断，统一由事件列表作为唯一历史来源 */
export const pushEvent = (
  state: { events: TaskEvent[] },
  event: TaskEvent | null | undefined,
  options: PushEventOptions = {}
): void => {
  if (!event) return

  if (options.dedupe !== false) {
    const key = `${event.type}:${Math.floor(event.at / 1000)}`
    if (state.events.some(item => `${item.type}:${Math.floor(item.at / 1000)}` === key)) return
  }

  state.events = capEvents([event, ...state.events], options.maxEvents ?? MAX_EVENTS)
}
