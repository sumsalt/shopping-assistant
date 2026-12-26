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

const stockItem = (
  productId: string,
  productNo?: string,
  inStock = true
): { productId: string; productNo?: string; inStock: boolean } =>
  ({
    productId,
    ...(productNo ? { productNo } : {}),
    inStock,
  })

describe('reconcileSeenStock 纯函数', () => {
  it('历史有、本次全量没有 → 标记无货，并返回增量', () => {
    const records = [seen('a', 'A1', true), seen('b', 'B1', true)]

    const updates = reconcileSeenStock(records, [stockItem('a', 'A1')])

    expect(records[0].inStock).toBe(true)
    expect(records[1].inStock).toBe(false)
    expect(updates).toEqual([{ key: 'no:B1', inStock: false }])
  })

  it('之前无货、本次全量又出现 → 恢复有货（自愈反复上下架）', () => {
    const records = [seen('a', 'A1', false), seen('b', 'B1', false)]

    const updates = reconcileSeenStock(records, [stockItem('a', 'A1'), stockItem('b', 'B1')])

    expect(records.every(item => item.inStock === true)).toBe(true)
    expect(updates).toHaveLength(2)
    expect(updates.every(item => item.inStock === true)).toBe(true)
  })

  it('按货号去重：重新上架换了 productId 但货号相同，不算下架', () => {
    // 历史记录货号 A1；本次全量里同货号换了新 ID，dedupeKey 都是 no:A1
    const records = [seen('old-id', 'A1', true)]
    const updates = reconcileSeenStock(records, [stockItem('new-id', 'A1')])

    expect(records[0].inStock).toBe(true)
    expect(updates).toEqual([])
  })

  it('状态没变化不产生增量（幂等）', () => {
    const records = [seen('a', 'A1', true), seen('b', 'B1', false)]

    expect(reconcileSeenStock(records, [stockItem('a', 'A1')])).toEqual([])
  })

  it('无货号的老记录退回用 productId 判定', () => {
    const records = [seen('legacy-id', undefined, true)]
    expect(reconcileSeenStock(records, [stockItem('legacy-id')])).toEqual([])
    expect(reconcileSeenStock(records, [])).toEqual([{ key: 'id:legacy-id', inStock: false }])
  })

  it('出现在列表但条目自身为售罄 → 按条目状态标记无货（优惠券列表会返回售罄商品）', () => {
    const records = [seen('a', 'A1', true)]

    const updates = reconcileSeenStock(records, [stockItem('a', 'A1', false)])

    expect(records[0].inStock).toBe(false)
    expect(updates).toEqual([{ key: 'no:A1', inStock: false }])
  })

  it('部分抓取（full=false）：只同步出现的商品，未出现的历史商品保持原状', () => {
    const records = [seen('a', 'A1', true), seen('b', 'B1', true), seen('c', 'C1', false)]

    const updates = reconcileSeenStock(records, [stockItem('a', 'A1', false), stockItem('c', 'C1', true)], {
      full: false,
    })

    expect(records.map(item => item.inStock)).toEqual([false, true, true])
    expect(updates).toEqual([
      { key: 'no:A1', inStock: false },
      { key: 'no:C1', inStock: true },
    ])
  })
})

const item = (productId: string, productNo?: string, inStock = true): CollectionStockResult =>
  ({
    productId,
    ...(productNo ? { productNo } : {}),
    productName: `商品${productId}`,
    price: 10,
    inStock,
  }) as CollectionStockResult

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
  it('全量抓取轮次后，历史未见到的商品被标记无货并随 progress 传出', async () => {
    // 调用时序：1) 初始化只抓第一页(a,b) 2) 主循环首页(a,c)，每 1 次首页全量 → 补抓剩余页(空)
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
      baseConfig([seen('a', 'A1', true), seen('b', 'B1', true)], { fullScanEvery: 1 }),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 200))
    controller.abort()
    await promise.catch(() => {})

    const updates = progress.flatMap(p => p.stockUpdates ?? [])
    expect(updates).toContainEqual({ key: 'no:B1', inStock: false })
  })

  it('只抓前几页（无新商品）时不做全量对账，但会同步抓到商品自身的有货状态', async () => {
    // 历史已见 a、b（均标有货）；第一页只有 a 且条目已售罄 → 不触发全量，只更新 a，b 保持有货
    mocks.getTabGoodsList.mockImplementation(() => ({
      inStockItems: [],
      outOfStockItems: [item('a', 'A1', false)],
    }))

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
    expect(updates).toContainEqual({ key: 'no:A1', inStock: false })
    expect(updates).not.toContainEqual({ key: 'no:B1', inStock: false })
  })

  it('全量抓取时列表仍返回的售罄商品按条目状态标为无货，未出现的商品标为无货', async () => {
    // 历史 a(有货)、b(有货)、d(有货)
    // 全量轮次首页出现售罄的 a + 新商品 c，全量结果 a(售罄)、c(有货) → a 无货、b/d 未出现无货
    let called = 0
    mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
      called++
      if (called === 1) {
        return { inStockItems: [item('a', 'A1'), item('b', 'B1'), item('d', 'D1')], outOfStockItems: [] }
      }
      // 之后的每次首页都保持同一份列表：售罄的 a + 新商品 c
      if (currentPage === 1) {
        return { inStockItems: [item('c', 'C1')], outOfStockItems: [item('a', 'A1', false)] }
      }
      return { inStockItems: [], outOfStockItems: [] }
    })

    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      baseConfig(
        [seen('a', 'A1', true), seen('b', 'B1', true), seen('d', 'D1', true)],
        { fullScanEvery: 1 }
      ),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 250))
    controller.abort()
    await promise.catch(() => {})

    const latest = progress.flatMap(p => p.stockUpdates ?? [])
    const byKey = new Map(latest.map(item => [item.key, item.inStock]))
    expect(byKey.get('no:A1')).toBe(false)
    expect(byKey.get('no:B1')).toBe(false)
    expect(byKey.get('no:D1')).toBe(false)
    expect(byKey.has('no:C1')).toBe(false)
  })
})
