/**
 * tab.create：Tab / 优惠券两种来源的入参校验与 state 落盘
 */
import { describe, expect, it } from 'vitest'
import { normalizeInterval, normalizePageSize, tabDefinition } from './tab'
import { TaskApiError } from '../engine/types'
import type { TabTaskState } from './state'

const user = { username: 'u1', email: 'a@b.c' } as const

const create = (body: Record<string, unknown>) =>
  tabDefinition.create({ body, user, accountId: '' })

/** create 返回可能是 Promise，测试里统一 await 并取 state */
const createdState = async (body: Record<string, unknown>): Promise<TabTaskState> => {
  const result = await create(body)
  return result.state as TabTaskState
}

describe('tabDefinition.create 来源校验', () => {
  it('tab 模式：tabId 必填，落盘 tab 标识', async () => {
    const state = await createdState({ tabId: '146453', tabName: '女装', config: { mode: 'accumulate' } })
    expect(state.tab).toEqual({ id: '146453', name: '女装' })
    expect(state.config.source).toBe('tab')
    expect(state.config.couponId).toBeUndefined()
  })

  it('tab 模式缺 tabId 抛错', () => {
    expect(() => create({ tabName: '女装', config: {} })).toThrow(TaskApiError)
  })

  it('coupon 模式：couponId 必填，tab.id 复用券 ID', async () => {
    const state = await createdState({
      tabId: '281914',
      tabName: '夏季券',
      config: { source: 'coupon', couponId: '281914', sort: 0 },
    })
    expect(state.config.source).toBe('coupon')
    expect(state.config.couponId).toBe('281914')
    expect(state.tab.id).toBe('281914')
    expect(state.tab.name).toBe('夏季券')
  })

  it('coupon 模式缺 couponId 抛错', () => {
    expect(() => create({ tabName: '夏季券', config: { source: 'coupon' } })).toThrow(TaskApiError)
  })

  it('coupon 模式：couponId 可从 body 顶层读取（兼容前端直传）', async () => {
    const state = await createdState({ tabName: '夏季券', couponId: '281914', config: { source: 'coupon' } })
    expect(state.config.couponId).toBe('281914')
    expect(state.tab.id).toBe('281914')
  })
})

describe('每轮扫描页数配置', () => {
  it('未传时默认落盘 5 页', async () => {
    const state = await createdState({ tabId: '146453', tabName: '女装', config: {} })
    expect(state.config.scanPages).toBe(5)
  })

  it('允许配置自定义页数并按范围归一', async () => {
    const custom = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { scanPages: 2 },
    })
    expect(custom.config.scanPages).toBe(2)

    const over = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { scanPages: 999 },
    })
    expect(over.config.scanPages).toBe(200)

    const low = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { scanPages: 0 },
    })
    expect(low.config.scanPages).toBe(1)
  })
})

describe('每页条数归一', () => {
  it('存量任务的老默认 20 提升到 40', () => {
    expect(normalizePageSize(20)).toBe(40)
  })

  it('未配置按 40 处理', () => {
    expect(normalizePageSize(undefined)).toBe(40)
    expect(normalizePageSize('')).toBe(40)
    expect(normalizePageSize('abc')).toBe(40)
  })

  it('显式传更大值保持不变', () => {
    expect(normalizePageSize(60)).toBe(60)
    expect(normalizePageSize('80')).toBe(80)
  })
})

describe('检测间隔归一', () => {
  it('允许低到 1 秒', () => {
    expect(normalizeInterval(1)).toBe(1)
    expect(normalizeInterval('1')).toBe(1)
  })

  it('0 / 负数抬到 1 秒，避免核心循环启动校验失败', () => {
    expect(normalizeInterval(0)).toBe(1)
    expect(normalizeInterval(-5)).toBe(1)
  })

  it('未配置按 60 秒', () => {
    expect(normalizeInterval(undefined)).toBe(60)
    expect(normalizeInterval('')).toBe(60)
    expect(normalizeInterval('abc')).toBe(60)
  })

  it('常规值原样保留', () => {
    expect(normalizeInterval(30)).toBe(30)
    expect(normalizeInterval('120')).toBe(120)
  })

  it('create 落盘使用归一后的间隔', async () => {
    const state = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { mode: 'accumulate', interval: 1 },
    })
    expect(state.config.interval).toBe(1)
  })
})
