/**
 * Tab 监控：专题来源（source=special）分流
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

type TemplateInfo = {
  newProducts: Array<{ productId: string }>
  currentTotal: number
  seenTotal?: number
}

const mocks = vi.hoisted(() => ({
  getTabGoodsList: vi.fn(),
  getCouponGoodsList: vi.fn(),
  getSpecialGoodsList: vi.fn(),
  sendEmail: vi.fn(),
  templates: [] as TemplateInfo[],
}))

vi.mock('./adapters', () => ({
  YishouAdapter: class {
    getTabGoodsList = mocks.getTabGoodsList
    getCouponGoodsList = mocks.getCouponGoodsList
    getSpecialGoodsList = mocks.getSpecialGoodsList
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
import type { TabMonitorConfig } from './tab-list-monitor'
import type { CollectionStockResult } from './types'

const item = (productId: string): CollectionStockResult =>
  ({
    productId,
    productName: `专题商品${productId}`,
    price: 9.9,
    inStock: true,
  }) as CollectionStockResult

const result = (items: CollectionStockResult[]) => ({
  inStockItems: items,
  outOfStockItems: [],
})

const baseConfig = (overrides: Partial<TabMonitorConfig> = {}): TabMonitorConfig => ({
  tabId: '622089',
  source: 'special',
  specialId: '622089',
  interval: 1,
  minChangeCount: 1,
  fullInitialScan: true,
  sort: 5,
  ...overrides,
})

afterEach(() => {
  vi.clearAllMocks()
  mocks.templates.length = 0
})

describe('Tab 监控 source=special', () => {
  it('走 getSpecialGoodsList，不调用 Tab / 优惠券接口，并透传专题 ID、页码与排序', async () => {
    let called = 0
    mocks.getSpecialGoodsList.mockImplementation(async () => {
      called++
      return called === 1 ? result([item('s1'), item('s2')]) : result([])
    })

    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '超低价专区' },
      baseConfig()
    )
    await vi.waitFor(() => expect(mocks.getSpecialGoodsList).toHaveBeenCalled())
    controller.abort()
    await promise.catch(() => {})

    expect(mocks.getSpecialGoodsList).toHaveBeenCalled()
    expect(mocks.getTabGoodsList).not.toHaveBeenCalled()
    expect(mocks.getCouponGoodsList).not.toHaveBeenCalled()
    const call = mocks.getSpecialGoodsList.mock.calls[0]
    expect(call[0]).toBe('622089')
    expect(call[1]).toBe(1)
    expect(call[3]).toBe(5)
  })

  it('缺少 specialId 时启动失败', async () => {
    const { promise } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '超低价专区' },
      baseConfig({ specialId: undefined })
    )
    await expect(promise).rejects.toThrow('专题 ID 不能为空')
  })
})
