/**
 * Tab 监控：手动触发一次全量抓取
 *
 * 卡片上的按钮只往任务状态里写 pending 标记，运行循环消费后立刻抓全部页、
 * 把当前在售商品补记进已见集合，并且不发邮件（否则一次补抓会把历史商品全推一遍）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getTabGoodsList: vi.fn(),
  getCouponGoodsList: vi.fn(),
  sendEmail: vi.fn(),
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
  createTabChangeTemplate: () => '<html></html>',
  configureEmailService: () => {},
  configureTabEmailService: () => {},
  loadEmailConfigFromEnv: () => undefined,
  loadTabEmailConfigFromEnv: () => undefined,
}))

import {
  createCancellableTabMonitor,
  type TabMonitorConfig,
  type TabMonitorProgress,
  type TabSeenProduct,
} from './tab-list-monitor'
import type { CollectionStockResult } from './types'

const item = (productId: string, productNo?: string): CollectionStockResult =>
  ({
    productId,
    ...(productNo ? { productNo } : {}),
    productName: `商品${productId}`,
    price: 10,
    inStock: true,
  }) as CollectionStockResult

const seen = (productId: string, productNo?: string): TabSeenProduct =>
  ({
    productId,
    productName: `商品${productId}`,
    ...(productNo ? { productNo } : {}),
    price: 10,
    firstSeenAt: new Date().toISOString(),
  }) as TabSeenProduct

const baseConfig = (overrides: Partial<TabMonitorConfig> = {}): TabMonitorConfig => ({
  tabId: '91343',
  // 间隔设很长：手动请求必须不用等满间隔就执行，这也顺带验证「插队」生效
  interval: 60,
  mode: 'accumulate',
  minChangeCount: 1,
  fullInitialScan: false,
  initialSeenProducts: [seen('a', 'A1')],
  ...overrides,
})

beforeEach(() => {
  mocks.sendEmail.mockResolvedValue({ success: true })
  mocks.getCouponGoodsList.mockResolvedValue({ inStockItems: [], outOfStockItems: [] })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('手动全量抓取', () => {
  it('收到请求后立刻全量抓取：补记新商品、回传摘要，且不发邮件', async () => {
    // 调用时序：1) 初始化只抓第一页(a) 2) 手动抓取第一页(a,b) 3) 第二页为空
    let called = 0
    mocks.getTabGoodsList.mockImplementation(() => {
      called++
      if (called === 1) return { inStockItems: [item('a', 'A1')], outOfStockItems: [] }
      if (called === 2) {
        return { inStockItems: [item('a', 'A1'), item('b', 'B1')], outOfStockItems: [] }
      }
      return { inStockItems: [], outOfStockItems: [] }
    })

    let requests = 1
    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      baseConfig({
        consumeFullScanRequest: () => {
          if (requests <= 0) return false
          requests--
          return true
        },
      }),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 300))
    controller.abort()
    await promise.catch(() => {})

    const scan = progress.find(p => p.manualScan)?.manualScan
    expect(scan).toMatchObject({ scanned: 2, added: 1, pagesFetched: 2 })
    expect(scan?.error).toBeUndefined()

    // 补记的商品要交给上层落盘（不落盘的话「累计商品」里看不到）
    const newlySeen = progress.flatMap(p => p.newlySeenProducts ?? [])
    expect(newlySeen.map(entry => entry.productId)).toContain('b')

    // 手动抓取只补基线，不能触发提醒
    expect(mocks.sendEmail).not.toHaveBeenCalled()
  })

  it('抓取失败时回传 error，且不影响后续循环', async () => {
    let called = 0
    mocks.getTabGoodsList.mockImplementation(() => {
      called++
      if (called === 1) return { inStockItems: [item('a', 'A1')], outOfStockItems: [] }
      if (called === 2) throw new Error('接口 500')
      return { inStockItems: [item('a', 'A1')], outOfStockItems: [] }
    })

    let requests = 1
    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      baseConfig({
        consumeFullScanRequest: () => {
          if (requests <= 0) return false
          requests--
          return true
        },
      }),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 300))
    controller.abort()
    await promise.catch(() => {})

    const scan = progress.find(p => p.manualScan)?.manualScan
    expect(scan?.error).toBe('接口 500')
    expect(scan?.scanned).toBe(0)
  })

  it('没有接请求函数时按普通节奏运行（不轮询、不误触发抓取）', async () => {
    mocks.getTabGoodsList.mockResolvedValue({
      inStockItems: [item('a', 'A1')],
      outOfStockItems: [],
    })

    const progress: TabMonitorProgress[] = []
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      baseConfig(),
      p => progress.push(p)
    )

    await new Promise(resolve => setTimeout(resolve, 200))
    controller.abort()
    await promise.catch(() => {})

    expect(progress.some(p => p.manualScan)).toBe(false)
  })
})
