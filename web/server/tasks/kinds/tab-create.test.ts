/**
 * tab.create：Tab / 优惠券 / 专题三种来源的入参校验与 state 落盘
 */
import { describe, expect, it } from 'vitest'
import { normalizeInterval, normalizePageSize, tabDefinition } from './tab'
import { TaskApiError } from '../engine/types'
import type { TabTaskState } from './state'

const user = { username: 'u1', email: 'a@b.c' } as const

/** 默认带登录态（折扣自动下单默认开启需要凭证）；传 null 模拟匿名 */
const create = (
  body: Record<string, unknown>,
  secret: Record<string, unknown> | null = { uid: 'u1', token: 't1' }
) =>
  tabDefinition.create({
    body,
    user,
    accountId: '',
    ...(secret ? { secret: secret as never } : {}),
  })

/** create 返回可能是 Promise，测试里统一 await 并取 state */
const createdState = async (body: Record<string, unknown>): Promise<TabTaskState> => {
  const result = await create(body)
  return result.state as TabTaskState
}

describe('tabDefinition.create 来源校验', () => {
  it('tab 模式：tabId 必填，落盘 tab 标识', async () => {
    const state = await createdState({ tabId: '146453', tabName: '女装', config: {} })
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

  it('special 模式：specialId 必填，tab.id 复用专题 ID，默认 sort=0 综合、间隔 60 秒', async () => {
    const state = await createdState({
      tabId: '622089',
      tabName: '超低价专区',
      config: { source: 'special', specialId: '622089' },
    })
    expect(state.config.source).toBe('special')
    expect(state.config.specialId).toBe('622089')
    expect(state.tab.id).toBe('622089')
    expect(state.tab.name).toBe('超低价专区')
    expect(state.config.sort).toBe(0)
    expect(state.config.interval).toBe(60)
    expect(state.config.templateId).toBeUndefined()
  })

  it('special 模式缺 specialId 抛错', () => {
    expect(() => create({ tabName: '超低价专区', config: { source: 'special' } })).toThrow(TaskApiError)
  })

  it('special 模式：specialId 也可从顶层或 tabId 读取（兼容前端直传）', async () => {
    const fromTabId = await createdState({
      tabId: '622089',
      tabName: '超低价专区',
      config: { source: 'special' },
    })
    expect(fromTabId.config.specialId).toBe('622089')
    expect(fromTabId.tab.id).toBe('622089')

    const fromTop = await createdState({
      tabName: '超低价专区',
      specialId: '622089',
      config: { source: 'special' },
    })
    expect(fromTop.config.specialId).toBe('622089')
  })

  it('special 模式：排序支持 0~5 枚举，非法值回退综合（0）', async () => {
    for (const sort of [0, 1, 2, 3, 4, 5]) {
      const state = await createdState({
        tabId: '622089',
        tabName: '超低价专区',
        config: { source: 'special', specialId: '622089', sort },
      })
      expect(state.config.sort).toBe(sort)
    }
    const fallback = await createdState({
      tabId: '622089',
      tabName: '超低价专区',
      config: { source: 'special', specialId: '622089', sort: 99 },
    })
    expect(fallback.config.sort).toBe(0)
  })

  it('special 模式：名称以「3折」开头也统一默认 60 秒', async () => {
    const state = await createdState({
      tabId: '622089',
      tabName: '3折超低价专题',
      config: { source: 'special', specialId: '622089' },
    })
    expect(state.config.interval).toBe(60)
  })
})

describe('全量抓取周期配置', () => {
  it('未传时默认落盘 30 次首页、默认间隔 60 秒', async () => {
    const state = await createdState({ tabId: '146453', tabName: '女装', config: {} })
    expect(state.config.fullScanEvery).toBe(30)
    expect(state.config.interval).toBe(60)
  })

  it('优惠券监控同样默认 30 次全量；显式填写仍以填写值为准', async () => {
    const coupon = await createdState({
      tabId: '295633',
      tabName: '满1000减500',
      config: { source: 'coupon', couponId: '295633' },
    })
    expect(coupon.config.fullScanEvery).toBe(30)

    const explicit = await createdState({
      tabId: '33713',
      tabName: '3折-19元封顶',
      config: { fullScanEvery: 60 },
    })
    expect(explicit.config.fullScanEvery).toBe(60)
  })

  it('允许配置自定义周期并按范围归一', async () => {
    const custom = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { fullScanEvery: 5 },
    })
    expect(custom.config.fullScanEvery).toBe(5)

    const low = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { fullScanEvery: 0 },
    })
    expect(low.config.fullScanEvery).toBe(1)

    const bad = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { fullScanEvery: 'abc' },
    })
    expect(bad.config.fullScanEvery).toBe(30)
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
      config: { interval: 1 },
    })
    expect(state.config.interval).toBe(1)
  })
})

describe('折扣自动下单配置', () => {
  it('未传配置时默认开启、默认 1.1 折', async () => {
    const state = await createdState({ tabId: '146453', tabName: '女装', config: {} })
    expect(state.config.autoOrder).toEqual({ enabled: true, maxDiscount: 1.1 })
    expect(state.orderedProductKeys).toEqual([])
  })

  it('支持自定义折扣阈值', async () => {
    const state = await createdState({
      tabId: '146453',
      tabName: '女装',
      config: { autoOrder: { enabled: true, maxDiscount: 2.5 } },
    })
    expect(state.config.autoOrder).toEqual({ enabled: true, maxDiscount: 2.5 })
  })

  it('显式关闭时不需要登录态，折扣回落默认 1.1 折', async () => {
    const result = await Promise.resolve(
      create(
        { tabId: '146453', tabName: '女装', config: { autoOrder: { enabled: false } } },
        null
      )
    )
    expect(result.state.config.autoOrder).toEqual({ enabled: false, maxDiscount: 1.1 })
  })

  it('默认开启但没有登录态时报错提示', () => {
    try {
      create({ tabId: '146453', tabName: '女装', config: {} }, null)
      throw new Error('should throw')
    } catch (error) {
      expect(error).toBeInstanceOf(TaskApiError)
      expect((error as TaskApiError).code).toBe('AUTH_REQUIRED')
      expect((error as TaskApiError).message).toContain('登录态')
    }
  })

  it('折扣阈值非法时报参数错误', () => {
    for (const maxDiscount of [0, -1, 11, 'abc']) {
      expect(() =>
        create({
          tabId: '146453',
          tabName: '女装',
          config: { autoOrder: { enabled: true, maxDiscount } },
        })
      ).toThrow(TaskApiError)
    }
  })
})

/** 构造一个可 restore 的任务记录，只关心 state.tab 与 state.config */
const makeRestoreRecord = (tabName: string, config: Record<string, unknown>) =>
  ({
    id: 'tab_test',
    kind: 'tab',
    userId: 'u1',
    userEmail: 'a@b.c',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    secret: null,
    state: {
      tab: { id: '1', name: tabName },
      config,
      checkCount: 0,
      detectedCount: 0,
      currentTotal: 0,
      seenProductIds: [],
      seenProducts: [],
      events: [],
    },
  }) as unknown as Parameters<NonNullable<typeof tabDefinition.restore>>[0]

describe('检测间隔统一默认 60 秒（不再区分 3 折模板）', () => {
  const restoreState = (tabName: string, config: Record<string, unknown>) => {
    const record = makeRestoreRecord(tabName, config)
    tabDefinition.restore!(record, 0)
    return record.state as TabTaskState
  }

  it('传 3 折模板 ID 时未填间隔也默认 60 秒，并记录 templateId', async () => {
    const state = await createdState({
      tabId: '33713',
      tabName: '3折-19元封顶',
      config: { templateId: '108603' },
    })
    expect(state.config.templateId).toBe('108603')
    expect(state.config.interval).toBe(60)
  })

  it('未传模板 ID 时按 Tab 名称前缀「3折」也不再特殊处理，默认 60 秒', async () => {
    const state = await createdState({ tabId: '33713', tabName: '3折-19元封顶', config: {} })
    expect(state.config.interval).toBe(60)
    expect(state.config.templateId).toBeUndefined()
  })

  it('其他模板与优惠券同样默认 60 秒', async () => {
    const other = await createdState({
      tabId: '78823',
      tabName: '5折-39元封顶',
      config: { templateId: '108526' },
    })
    expect(other.config.interval).toBe(60)

    const coupon = await createdState({
      tabId: '295633',
      tabName: '满1000减500',
      config: { source: 'coupon', couponId: '295633' },
    })
    expect(coupon.config.interval).toBe(60)
  })

  it('3 折模板显式填写间隔时保留填写值', async () => {
    const state = await createdState({
      tabId: '33713',
      tabName: '3折-19元封顶',
      config: { templateId: '108603', interval: 45 },
    })
    expect(state.config.interval).toBe(45)
  })

  it('normalizeInterval 支持自定义 fallback，默认回退 60 秒', () => {
    expect(normalizeInterval(undefined)).toBe(60)
    expect(normalizeInterval('abc')).toBe(60)
    expect(normalizeInterval(0)).toBe(1)
    expect(normalizeInterval(15)).toBe(15)
  })

  it('存量 3 折任务 restore 时把旧的 30 秒默认值迁回 60 秒', () => {
    const state = restoreState('3折-19元封顶', { interval: 30, duration: 604800, fullScanEvery: 30 })
    expect(state.config.interval).toBe(60)
  })

  it('带 templateId 的存量 3 折任务 restore 时同样迁回 60 秒', () => {
    const state = restoreState('3折-19元封顶', {
      templateId: '108603',
      interval: 30,
      duration: 604800,
      fullScanEvery: 30,
    })
    expect(state.config.interval).toBe(60)
  })

  it('3 折任务的显式非 30 秒间隔与非 3 折任务的 30 秒间隔都不改动', () => {
    const custom = restoreState('3折-19元封顶', {
      interval: 15,
      duration: 604800,
      fullScanEvery: 30,
    })
    expect(custom.config.interval).toBe(15)

    const normal = restoreState('5折-39元封顶', {
      interval: 30,
      duration: 604800,
      fullScanEvery: 30,
    })
    expect(normal.config.interval).toBe(30)
  })

  it('无 fullScanEvery 的老 3 折任务 restore 时 30 秒迁回 60 秒', () => {
    const state = restoreState('3折-19元封顶', { interval: 30, duration: 604800 })
    expect(state.config.interval).toBe(60)
  })
})

describe('排序方式配置', () => {
  it('未传 sort 时不落盘，运行时沿用默认爆款（1）', async () => {
    const state = await createdState({ tabId: '146453', tabName: '女装', config: {} })
    expect(state.config.sort).toBeUndefined()
  })

  it('支持平台枚举：全部 -1 / 综合 0 / 爆款 1 / 批发价升 3 / 批发价降 4 / 上新 5 / 销量 6', async () => {
    for (const sort of [-1, 0, 1, 3, 4, 5, 6]) {
      const state = await createdState({ tabId: '146453', tabName: '女装', config: { sort } })
      expect(state.config.sort).toBe(sort)
    }
  })

  it('非法排序值回退默认爆款 1', async () => {
    const invalid = await createdState({ tabId: '146453', tabName: '女装', config: { sort: 2 } })
    expect(invalid.config.sort).toBe(1)
    const empty = await createdState({ tabId: '146453', tabName: '女装', config: { sort: '' } })
    expect(empty.config.sort).toBe(1)
  })
})
