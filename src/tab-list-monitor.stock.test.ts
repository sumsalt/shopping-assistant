/**
 * Tab 监控：全量抓取后的在售状态对账
 *
 * 列表接口只返回有货商品，单条看恒为有货；只有「本次全量 vs 历史已见」
 * 才能判定下架。这里覆盖纯函数与「只在全量抓取后对账」的引擎集成行为。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type TemplateInfo = {
  mode?: 'accumulate' | 'diff'
  newProducts: Array<{ productId: string; inStock?: boolean }>
  removedProducts?: Array<{ productId: string }>
  currentTotal: number
  seenTotal?: number
}

const mocks = vi.hoisted(() => ({
  getTabGoodsList: vi.fn(),
  getCouponGoodsList: vi.fn(),
  sendEmail: vi.fn(),
  templates: [] as TemplateInfo[],
}))

vi.mock('./adapters', () => ({
  YishouAdapter: class {
    getTabGoodsList = mocks.getTabGoodsList
    getCouponGoodsList = mocks.getCouponGoodsList
  },
}))

vi.mock('./email', () => ({
  sendEmail: mocks.sendEmail,
  sendTabEmail: mocks.sendEmail,
  createTabChangeTemplate: (_tabName: string, info: TemplateInfo) => {
    mocks.templates.push(info)
    return '<html></html>'
  },
  configureEmailService: () => {},
  configureTabEmailService: () => {},
  loadEmailConfigFromEnv: () => undefined,
  loadTabEmailConfigFromEnv: () => undefined,
}))

import {
  createCancellableTabMonitor,
  tabDedupeKey,
  reconcileSeenStock,
  type TabMonitorConfig,
  type TabMonitorProgress,
  type TabSeenProduct,
} from './tab-list-monitor'
import type { CollectionStockResult } from './types'

const seen = (
  productId: string,
  productNo: string | undefined,
  inStock: boolean | undefined
): TabSeenProduct =>
  ({
    productId,
    productName: `商品${productId}`,
    ...(productNo ? { productNo } : {}),
    price: 10,
    inStock,
    firstSeenAt: new Date().toISOString(),
  }) as TabSeenProduct

beforeEach(() => {
  mocks.sendEmail.mockResolvedValue({ success: true })
})

afterEach(() => {
  vi.clearAllMocks()
  mocks.templates.length = 0
})

describe('reconcileSeenStock 纯函数', () => {
  it('历史有、本次全量没有 → 标记无货，并返回增量', () => {
    const records = [seen('a', 'A1', true), seen('b', 'B1', true)]
    const present = new Set(['no:A1'])

    const updates = reconcileSeenStock(records, present)

    expect(records[0].inStock).toBe(true)
    expect(records[1].inStock).toBe(false)
    expect(updates).toEqual([{ key: 'no:B1', inStock: false }])
  })

  it('之前无货、本次全量又出现 → 恢复有货（自愈反复上下架）', () => {
    const records = [seen('a', 'A1', false), seen('b', 'B1', false)]
    const present = new Set(['no:A1', 'no:B1'])

    const updates = reconcileSeenStock(records, present)

    expect(records.every(item => item.inStock === true)).toBe(true)
    expect(updates).toHaveLength(2)
    expect(updates.every(item => item.inStock === true)).toBe(true)
  })

  it('按货号去重：重新上架换了 productId 但货号相同，不算下架', () => {
    // 历史记录货号 A1；本次全量里同货号换了新 ID，dedupeKey 都是 no:A1
    const records = [seen('old-id', 'A1', true)]
    const present = new Set([tabDedupeKey({ productId: 'new-id', productNo: 'A1' })])

    const updates = reconcileSeenStock(records, present)

    expect(records[0].inStock).toBe(true)
    expect(updates).toEqual([])
  })

  it('状态没变化不产生增量（幂等）', () => {
    const records = [seen('a', 'A1', true), seen('b', 'B1', false)]
    const present = new Set(['no:A1'])

    expect(reconcileSeenStock(records, present)).toEqual([])
  })

  it('无货号的老记录退回用 productId 判定', () => {
    const records = [seen('legacy-id', undefined, true)]
    expect(reconcileSeenStock(records, new Set(['id:legacy-id']))).toEqual([])
    expect(reconcileSeenStock(records, new Set())).toEqual([
      { key: 'id:legacy-id', inStock: false },
    ])
  })
})

const item = (productId: string, productNo?: string): CollectionStockResult =>
  ({
    productId,
    ...(productNo ? { productNo } : {}),
    productName: `商品${productId}`,
    price: 10,
    inStock: true,
  }) as CollectionStockResult

const firstPageThenEmpty = (first: CollectionStockResult[]) => {
  let called = 0
  return () => {
    called++
    // 第 1 页给指定商品；后续页返回空（等价于「全量只有第一页」）
    return { inStockItems: called === 1 ? first : [], outOfStockItems: [] }
  }
}

const baseConfig = (
  initialSeenProducts: TabSeenProduct[],
  overrides: Partial<TabMonitorConfig> = {}
): TabMonitorConfig => ({
  tabId: '91343',
  interval: 0.05,
  mode: 'accumulate',
  minChangeCount: 1,
  fullInitialScan: false,
  initialSeenProducts,
  ...overrides,
})

describe('全量对账引擎集成', () => {
  it('首页出现新商品触发全量抓取后，历史未见到的商品被标记无货并随 progress 传出', async () => {
    // 调用时序：1) 初始化只抓第一页(a,b) 2) 主循环第一页(a,c)，c 是新商品→触发全量 3) 全量剩余页空
    // 历史已见 a、b；全量结果 a、c，b 不在 → b 被标记无货
    let called = 0
    mocks.getTabGoodsList.mockImplementation(() => {
      called++
      if (called === 1) return { inStockItems: [item('a', 'A1'), item('b', 'B1')], outOfStockItems: [] }
      if (called === 2) return { inStockItems: [item('a', 'A1'), item('c', 'C1')], outOfStockItems: [] }
      return { inStockItems: [], outOfStockItems: [] }
    })

    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      baseConfig([seen('a', 'A1', true), seen('b', 'B1', true)]),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 200))
    controller.abort()
    await promise.catch(() => {})

    const updates = progress.flatMap(p => p.stockUpdates ?? [])
    expect(updates).toContainEqual({ key: 'no:B1', inStock: false })
  })

  it('只抓第一页（无新商品）时不对账，避免把后续页已见商品误标无货', async () => {
    // 历史已见 a、b；第一页只有 a，且 a 已见过 → 不触发全量 → 不应产生任何对账更新
    mocks.getTabGoodsList.mockImplementation(firstPageThenEmpty([item('a', 'A1')]))

    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      baseConfig([seen('a', 'A1', true), seen('b', 'B1', true)]),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 200))
    controller.abort()
    await promise.catch(() => {})

    const updates = progress.flatMap(p => p.stockUpdates ?? [])
    expect(updates).toEqual([])
  })
})
