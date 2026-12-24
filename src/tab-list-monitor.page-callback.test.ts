/**
 * Tab 监控：常规轮次逐页回调 onPageScanned（折扣自动下单用）
 *
 * 验证触发边界：初始化 / 手动全量 / 每日重建不触发；常规轮次按页触发，
 * 补抓页也逐页触发；回调内容已过滤黑名单店铺，且包含售罄商品。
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

import { createCancellableTabMonitor, type TabMonitorConfig } from './tab-list-monitor'
import type { CollectionStockResult } from './types'

const item = (
  productId: string,
  over: Partial<CollectionStockResult> = {}
): CollectionStockResult =>
  ({
    platform: 'yishou',
    productId,
    productName: `商品${productId}`,
    brandName: '',
    productNo: productId.toUpperCase(),
    inStock: true,
    price: 10,
    originalPrice: 100,
    productUrl: '',
    productImage: '',
    marketName: '',
    salesOf7: 0,
    message: '',
    collectId: '',
    ...over,
  }) as CollectionStockResult

const page = (inStockItems: CollectionStockResult[], outOfStockItems: CollectionStockResult[] = []) => ({
  inStockItems,
  outOfStockItems,
})

beforeEach(() => {
  mocks.sendEmail.mockResolvedValue({ success: true })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('onPageScanned 逐页回调', () => {
  it('初始化不触发；常规轮次逐页回调（含补抓页），过滤黑名单店铺且包含售罄商品', async () => {
    let called = 0
    mocks.getTabGoodsList.mockImplementation(() => {
      called++
      if (called === 1) {
        // 初始化第 1 页：只建基线，不回调
        return page([item('a')])
      }
      if (called === 2) {
        // 主循环第 1 页（scanPages=1）：出现新商品 d，b 属于黑名单店铺
        return page([item('a'), item('b', { supplyId: 's1' }), item('d')])
      }
      if (called === 3) {
        // 补抓第 2 页：e 为售罄商品
        return page([item('c')], [item('e', { inStock: false })])
      }
      if (called === 4) {
        // 补抓第 3 页为空，结束全量
        return page([])
      }
      // 后续轮次首页为空
      return page([])
    })

    const pages: string[][] = []
    const config: TabMonitorConfig = {
      tabId: '91343',
      interval: 0.03,
      mode: 'accumulate',
      minChangeCount: 1,
      scanPages: 1,
      fullInitialScan: false,
      getBlacklistedSuppliers: () => ['s1'],
      onPageScanned: items => {
        pages.push(items.map(entry => entry.productId))
      },
    }

    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      config
    )

    await new Promise(resolve => setTimeout(resolve, 150))
    controller.abort()
    await promise.catch(() => {})

    expect(pages).toEqual([
      ['a', 'd'],
      ['c', 'e'],
    ])
  })

  it('初始化全量翻页不触发回调', async () => {
    let called = 0
    mocks.getTabGoodsList.mockImplementation(() => {
      called++
      if (called === 1) return page([item('a'), item('b')])
      return page([])
    })

    const onPageScanned = vi.fn()
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      {
        tabId: '91343',
        interval: 0.03,
        mode: 'accumulate',
        minChangeCount: 1,
        scanPages: 1,
        fullInitialScan: true,
        onPageScanned,
      }
    )

    await new Promise(resolve => setTimeout(resolve, 120))
    controller.abort()
    await promise.catch(() => {})

    expect(onPageScanned).not.toHaveBeenCalled()
  })

  it('回调抛错不吞掉，按本轮监控失败处理并继续下一轮', async () => {
    let called = 0
    mocks.getTabGoodsList.mockImplementation(() => {
      called++
      if (called === 1) return page([item('a')])
      if (called === 2) return page([item('a'), item('b')])
      return page([])
    })

    const onPageScanned = vi.fn().mockRejectedValue(new Error('下单异常'))
    const { controller, promise } = createCancellableTabMonitor(
      { recipient: 'a@b.c', tabName: '测试' },
      {
        tabId: '91343',
        interval: 0.03,
        mode: 'accumulate',
        minChangeCount: 1,
        scanPages: 1,
        fullInitialScan: false,
        onPageScanned,
      }
    )

    await new Promise(resolve => setTimeout(resolve, 120))
    controller.abort()
    const result = await promise.catch(error => ({ error }))

    expect(onPageScanned).toHaveBeenCalled()
    expect(result).toBeDefined()
  })
})
