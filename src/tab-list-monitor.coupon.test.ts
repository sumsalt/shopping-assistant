/**
 * Tab 监控：优惠券来源（source=coupon）分流 + 有货状态落盘
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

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

import { createCancellableTabMonitor } from './tab-list-monitor'
import type { TabMonitorConfig, TabMonitorProgress } from './tab-list-monitor'
import type { CollectionStockResult } from './types'

const couponItem = (
  productId: string,
  inStock: boolean
): CollectionStockResult =>
  ({
    productId,
    productName: `券商品${productId}`,
    price: 0,
    inStock,
  }) as CollectionStockResult

const couponResult = (items: CollectionStockResult[]) => ({
  inStockItems: items.filter(i => i.inStock !== false),
  outOfStockItems: items.filter(i => i.inStock === false),
})

const baseConfig = (overrides: Partial<TabMonitorConfig> = {}): TabMonitorConfig => ({
  tabId: '281914',
  source: 'coupon',
  couponId: '281914',
  interval: 1,
  mode: 'accumulate',
  minChangeCount: 1,
  fullInitialScan: true,
  ...overrides,
})

afterEach(() => {
  vi.clearAllMocks()
  mocks.templates.length = 0
})

describe('Tab 监控 source=coupon', () => {
  it('走 getCouponGoodsList，不调用 getTabGoodsList', async () => {
    let called = 0
    mocks.getCouponGoodsList.mockImplementation(async () => {
      called++
      // 首轮给 2 件，后续返回空，避免持续触发
      return called === 1
        ? couponResult([couponItem('a', true), couponItem('b', false)])
        : couponResult([])
    })

    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '夏季券' },
      baseConfig(),
      p => progress.push(p)
    )

    // 让首轮跑完即中止
    await new Promise(resolve => setTimeout(resolve, 60))
    controller.abort()
    await promise.catch(() => {})

    expect(mocks.getCouponGoodsList).toHaveBeenCalled()
    expect(mocks.getTabGoodsList).not.toHaveBeenCalled()
    // 首轮调用参数：券 ID 作为第一个参数
    expect(mocks.getCouponGoodsList.mock.calls[0][0]).toBe('281914')
  })

  it('有货状态随新商品落盘到 newlySeenProducts（含无货 false）', async () => {
    let called = 0
    mocks.getCouponGoodsList.mockImplementation(async () => {
      called++
      return called === 1
        ? couponResult([couponItem('s1', true), couponItem('s2', false)])
        : couponResult([])
    })

    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '夏季券' },
      baseConfig(),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 60))
    controller.abort()
    await promise.catch(() => {})

    const seen = progress.flatMap(p => p.newlySeenProducts ?? [])
    const s1 = seen.find(i => i.productId === 's1')
    const s2 = seen.find(i => i.productId === 's2')
    expect(s1?.inStock).toBe(true)
    expect(s2?.inStock).toBe(false)
  })

  it('未配置 couponId 时抛错', async () => {
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '夏季券' },
      baseConfig({ couponId: undefined })
    )
    await expect(promise).rejects.toThrow('优惠券 ID 不能为空')
    controller.abort()
  })
})
