/**
 * Tab 监控：任务内累积「新商品」并只在累计达到阈值时提醒
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** 邮件模板入参（只关心断言用到的字段） */
type TemplateInfo = {
  mode?: 'accumulate' | 'diff'
  newProducts: Array<{ productId: string }>
  removedProducts?: Array<{ productId: string }>
  currentTotal: number
  seenTotal?: number
}

const mocks = vi.hoisted(() => ({
  getTabGoodsList: vi.fn(),
  sendEmail: vi.fn(),
  templates: [] as TemplateInfo[],
}))

vi.mock('./adapters', () => ({
  YishouAdapter: class {
    getTabGoodsList = mocks.getTabGoodsList
  },
}))

vi.mock('./email', () => ({
  sendEmail: mocks.sendEmail,
  // Tab 监控走专用发件服务，测试里与默认服务共用同一个 mock 便于断言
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
  DEFAULT_TAB_SCAN_PAGE_COUNT,
  MAX_TAB_FULL_SCAN_PAGE_COUNT,
  normalizeTabScanPages,
} from './tab-list-monitor'
import type { TabMonitorProgress } from './tab-list-monitor'
import type { CollectionStockResult } from './types'

/** 构造一个最小可用的商品条目 */
const item = (
  productId: string,
  supplyId?: string,
  collectId?: string
): CollectionStockResult =>
  ({
    productId,
    productName: `商品${productId}`,
    price: 100,
    ...(supplyId ? { supplyId } : {}),
    ...(collectId !== undefined ? { collectId } : {}),
  }) as CollectionStockResult

/** 构造一次 Tab 列表查询结果 */
const listResult = (ids: string[]) => ({
  inStockItems: ids.map(id => item(id)),
  outOfStockItems: [],
})

/** 按「轮 → 页」给出响应：每轮第一次请求第 1 页时切到下一轮，缺失的页返回空 */
const queuePageRounds = (...rounds: string[][][]) => {
  let roundIndex = -1
  mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
    if (currentPage === 1) {
      roundIndex++
    }
    const round = rounds[roundIndex] ?? []
    return listResult(round[currentPage - 1] ?? [])
  })
}

/** 按顺序给出每一轮第一页的商品列表（全量翻页的后续页为空） */
const queueLists = (...lists: string[][]) => {
  queuePageRounds(...lists.map(ids => [ids]))
}

/** 按顺序给出每一轮第一页的商品条目（可带供应商标识） */
const queueItems = (...lists: CollectionStockResult[][]) => {
  let roundIndex = -1
  mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
    if (currentPage === 1) {
      roundIndex++
    }
    return {
      inStockItems: currentPage === 1 ? (lists[roundIndex] ?? []) : [],
      outOfStockItems: [],
    }
  })
}

describe('monitorTabList 累积新商品', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 3, 10, 0, 0))
    mocks.getTabGoodsList.mockReset()
    mocks.sendEmail.mockReset()
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.templates.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('累计达到阈值才提醒，只列新商品，反复上下架不重复提醒', async () => {
    queueLists(
      ['1', '2', '3'], // 初始化基线
      ['1', '2', '3'], // 无新商品
      ['1', '2', '4'], // 4 是新商品（1/3，未达阈值）
      ['1', '2', '3', '4'], // 3 重新上架，但早就见过，不算新
      ['1', '2', '4', '5'], // 5 是新商品（2/3）
      ['1', '2', '5', '6'], // 6 是新商品，累计 3 个 → 推送
      ['1', '2', '5', '6'], // 推送后队列已清空
      ['3', '4', '5', '6'] // 3、4 都是老商品，再次上架不提醒
    )

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 3 }
    )

    // 初始化（立即执行）
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getTabGoodsList).toHaveBeenCalledTimes(1)

    // 第 1~4 轮：新商品 4、5 陆续出现但累计不足 3 个
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    // 第 5 轮：6 出现，累计 3 个 → 推送一次
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)

    const sent = mocks.templates.at(-1)!
    expect(sent.newProducts.map(p => p.productId)).toEqual(['4', '5', '6'])
    expect(sent.currentTotal).toBe(4)
    expect(sent.seenTotal).toBe(6)

    // 后面两轮：不再有新商品（3、4 是老人），不重复提醒
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)

    controller.abort()
  })

  it('逐轮对比模式：首页有新商品时全量对比，新增/下架合计达到阈值就提醒', async () => {
    queueLists(
      ['1', '2', '3'], // 初始化基线
      ['1', '2', '3', '4', '5'], // 首页新增 2 个 → 全量对比，提醒
      ['1', '2', '3'], // 首页没有新商品 → 不翻页、不对比
      ['1', '2', '3', '7'] // 首页新增 7 → 全量对比：新增 7、下架 4/5，再次提醒
    )

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, mode: 'diff', minChangeCount: 2 }
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化
    await vi.advanceTimersByTimeAsync(60_000) // 新增 4、5 → 第 1 次提醒
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)

    const first = mocks.templates.at(-1)!
    expect(first.mode).toBe('diff')
    expect(first.newProducts.map(p => p.productId)).toEqual(['4', '5'])

    await vi.advanceTimersByTimeAsync(60_000) // 首页无新商品 → 不提醒
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000) // 新增 7，同时下架 4、5 → 第 2 次提醒
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2)

    const second = mocks.templates.at(-1)!
    expect(second.newProducts.map(p => p.productId)).toEqual(['7'])
    expect(second.removedProducts?.map(p => p.productId)).toEqual(['4', '5'])

    controller.abort()
  })

  it('续跑时沿用已见集合，重启前的商品不算新商品', async () => {
    queueLists(
      ['1', '2', '3'],
      ['1', '2', '3', '4']
    )

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      {
        tabId: '146453',
        interval: 60,
        minChangeCount: 1,
        initialSeenProductIds: ['1', '2', '3', '4'],
      }
    )

    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    controller.abort()
  })

  it('邮件发送失败时保留待提醒队列，下一轮重试而不是丢掉', async () => {
    queueLists(
      ['1'],
      ['1', '2'],
      ['1', '2']
    )
    mocks.sendEmail
      .mockResolvedValueOnce({ success: false, error: 'SMTP 超时' })
      .mockResolvedValueOnce({ success: true })

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 1 }
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化
    await vi.advanceTimersByTimeAsync(60_000) // 发现 2，发送失败
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000) // 本轮无新商品，但队列未清空 → 重试成功
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2)

    const sent = mocks.templates.at(-1)!
    expect(sent.newProducts.map(p => p.productId)).toEqual(['2'])

    controller.abort()
  })
})

describe('normalizeTabScanPages 每轮扫描页数归一', () => {
  it('默认 5 页，空值 / 非法值也按 5 页', () => {
    expect(DEFAULT_TAB_SCAN_PAGE_COUNT).toBe(5)
    expect(normalizeTabScanPages(undefined)).toBe(5)
    expect(normalizeTabScanPages(null)).toBe(5)
    expect(normalizeTabScanPages('')).toBe(5)
    expect(normalizeTabScanPages('abc')).toBe(5)
    expect(normalizeTabScanPages(Number.NaN)).toBe(5)
  })

  it('低于 1 抬到 1，超过全量上限截到上限', () => {
    expect(normalizeTabScanPages(0)).toBe(1)
    expect(normalizeTabScanPages(-3)).toBe(1)
    expect(normalizeTabScanPages(1)).toBe(1)
    expect(normalizeTabScanPages(MAX_TAB_FULL_SCAN_PAGE_COUNT + 10)).toBe(MAX_TAB_FULL_SCAN_PAGE_COUNT)
  })

  it('常规值向下取整保留', () => {
    expect(normalizeTabScanPages(2)).toBe(2)
    expect(normalizeTabScanPages('8')).toBe(8)
    expect(normalizeTabScanPages(3.9)).toBe(3)
  })
})

describe('monitorTabList 首页触发全量抓取', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 3, 10, 0, 0))
    mocks.getTabGoodsList.mockReset()
    mocks.sendEmail.mockReset()
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.templates.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('首页出现新商品时翻页抓全部，合并去重后计入本轮', async () => {
    queuePageRounds(
      [['1', '2'], ['3'], []], // 初始化：第 1、2 页有商品，第 3 页为空
      [['1', '4'], ['5'], []] // 首页出现 4 → 继续抓第 2 页，发现 5
    )

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10, fullInitialScan: true },
      progress => progresses.push(progress)
    )

    // 初始化：连续翻到空页
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2, 3])
    expect(progresses.at(-1)?.seenTotal).toBe(3)

    // 第 1 轮：首页有 4 → 抓第 2 页，合并后 1/4/5，4、5 都是新商品
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2, 3, 1, 2, 3])
    expect(progresses.at(-1)?.newlySeenProducts?.map(item => item.productId)).toEqual(['4', '5'])
    expect(progresses.at(-1)?.currentTotal).toBe(3)

    controller.abort()
  })

  it('每轮扫描页数配置为 1 时，首页没有新商品只抓第 1 页、不继续翻页', async () => {
    queuePageRounds([['1', '2'], []], [['1', '2']], [['2', '1']])

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10, scanPages: 1, fullInitialScan: true }
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(2 * 60_000)

    // 初始化 2 次（第 2 页为空），之后两轮各只请求第 1 页
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2, 1, 1])
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    controller.abort()
  })

  it('默认每轮扫描前 5 页：前 5 页出现新商品再全量抓取，无新商品则不请求第 6 页', async () => {
    queuePageRounds(
      [['1'], []], // 初始化全量：第 1 页有 1，第 2 页为空
      [['1'], ['2'], ['3'], ['4'], ['5', '6']], // 第 1 轮：前 5 页出现 2~6 → 继续全量抓第 6 页（空）
      [['1'], ['2'], ['3'], ['4'], ['5', '6']] // 第 2 轮：前 5 页均无新商品 → 不继续翻页
    )

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10, fullInitialScan: true },
      progress => progresses.push(progress)
    )

    // 初始化只抓到第 1 页 + 空页
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2])

    // 第 1 轮：默认扫描前 5 页，发现 2~6 新商品 → 继续抓第 6 页
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1]).slice(2)).toEqual([1, 2, 3, 4, 5, 6])
    expect(progresses.at(-1)?.newlySeenProducts?.map(item => item.productId)).toEqual([
      '2',
      '3',
      '4',
      '5',
      '6',
    ])
    expect(progresses.at(-1)?.seenTotal).toBe(6)

    // 第 2 轮：前 5 页都见过了，不请求第 6 页
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1]).slice(8)).toEqual([1, 2, 3, 4, 5])
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    controller.abort()
  })

  it('每轮扫描页数可配置：配置 2 页时只看前 2 页，第 3 页的新品不会触发全量', async () => {
    queuePageRounds(
      [['1'], []],
      [['1'], ['1', '2'], []], // 第 1 轮：前 2 页出现新商品 2 → 继续抓第 3 页（空）
      [['1'], ['1'], ['9']] // 第 2 轮：前 2 页无新商品，第 3 页的 9 不会被请求
    )

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10, scanPages: 2, fullInitialScan: true },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2, 1, 2, 3])
    expect(progresses.at(-1)?.seenTotal).toBe(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1]).slice(5)).toEqual([1, 2])
    expect(progresses.at(-1)?.seenTotal).toBe(2)

    controller.abort()
  })

  it('全量抓取某一页失败时整轮作废，新商品不记为已见，下一轮重试', async () => {
    let firstPageCalls = 0
    mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
      if (currentPage === 1) {
        firstPageCalls++
        return listResult(firstPageCalls === 1 ? ['1', '2'] : ['1', '3'])
      }

      // 第 1 轮全量抓第 2 页时失败
      if (firstPageCalls === 2) {
        throw new Error('第 2 页超时')
      }

      return listResult(firstPageCalls === 3 && currentPage === 2 ? ['3'] : [])
    })

    const errors: string[] = []
    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 1, fullInitialScan: true },
      progress => progresses.push(progress),
      result => {
        if (result.error) {
          errors.push(result.error)
        }
      }
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化成功
    await vi.advanceTimersByTimeAsync(60_000) // 首页出现 3 → 全量第 2 页失败
    expect(errors).toEqual(['第 2 页超时'])
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)
    expect(progresses.at(-1)?.seenTotal).toBe(2)

    await vi.advanceTimersByTimeAsync(60_000) // 重试成功，3 被记为已见
    expect(progresses.at(-1)?.seenTotal).toBe(3)

    controller.abort()
  })

  it('全量抓取最多翻 MAX_TAB_FULL_SCAN_PAGE_COUNT 页', async () => {
    let lastPage = 0
    mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
      lastPage = currentPage
      return currentPage === 1 ? listResult(['1', '2']) : listResult([`p${currentPage}`])
    })

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, fullInitialScan: true }
    )

    // 初始化全量翻页到上限（每页都有商品，不会提前结束）
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getTabGoodsList).toHaveBeenCalledTimes(MAX_TAB_FULL_SCAN_PAGE_COUNT)
    expect(lastPage).toBe(MAX_TAB_FULL_SCAN_PAGE_COUNT)

    // 默认分页口径：每页 40 条、全量最多 200 页（改回 20/100 会在这里失败）
    expect(mocks.getTabGoodsList.mock.calls[0][2]).toBe(40)
    expect(MAX_TAB_FULL_SCAN_PAGE_COUNT).toBe(200)

    controller.abort()
  })
})

describe('monitorTabList 累计模式全量初始化', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 7, 10, 0, 0))
    mocks.getTabGoodsList.mockReset()
    mocks.sendEmail.mockReset()
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.templates.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('首次创建时翻页抓全部商品作为基线，之后每轮扫描配置为 1 页时只抓第一页', async () => {
    queuePageRounds(
      [['1', '2'], ['3', '4'], ['5'], []], // 初始化翻到空页结束
      [['1', '2']], // 第 1 轮：第一页没有新商品
      [['1', '2', '6', '7'], []] // 第 2 轮：第一页出现新商品，继续翻第 2 页
    )

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 2, scanPages: 1, fullInitialScan: true },
      progress => progresses.push(progress)
    )

    // 初始化：连续翻 4 页（第 4 页为空），全部记为已见
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getTabGoodsList).toHaveBeenCalledTimes(4)
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2, 3, 4])
    expect(progresses.at(-1)?.seenTotal).toBe(5)
    expect(progresses.at(-1)?.newlySeenProducts?.map(item => item.productId)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ])
    expect(progresses.at(-1)?.newlySeenProducts?.[0].firstSeenAt).toBeTruthy()
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    // 之后每轮只抓第一页
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList).toHaveBeenCalledTimes(5)
    expect(mocks.getTabGoodsList.mock.calls.at(-1)?.[1]).toBe(1)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    // 第一页出现新商品：继续抓第 2 页（空页），新商品计入提醒
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getTabGoodsList).toHaveBeenCalledTimes(7)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)
    expect(mocks.templates.at(-1)!.newProducts.map(item => item.productId)).toEqual(['6', '7'])

    controller.abort()
  })

  it('续跑时沿用已记录的商品详情，不重复计入新商品', async () => {
    queueLists(['1', '2', '3'])

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      {
        tabId: '146453',
        interval: 60,
        minChangeCount: 1,
        initialSeenProducts: [
          { productId: '1', productName: '商品1', price: 100, firstSeenAt: '2026-11-01T00:00:00.000Z' },
          { productId: '2', productName: '商品2', price: 200, firstSeenAt: '2026-11-02T00:00:00.000Z' },
        ],
      },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(progresses.at(-1)?.seenTotal).toBe(3)
    expect(progresses.at(-1)?.newlySeenProducts?.map(item => item.productId)).toEqual(['3'])
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    controller.abort()
  })

  it('累计记录带上店铺名、市场与不带店铺名的商品名，供页面展示', async () => {
    mocks.getTabGoodsList.mockResolvedValueOnce({
      inStockItems: [
        {
          ...item('1'),
          brandName: '阿刁的店',
          marketName: '广州沙河',
          productName: '【阿刁的店】复古针织马甲',
          productNameWithoutBrand: '复古针织马甲',
          productNo: 'G9620',
        } as CollectionStockResult,
      ],
      outOfStockItems: [],
    })

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60 },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    const seen = progresses.at(-1)?.newlySeenProducts?.[0]
    expect(seen?.shopName).toBe('阿刁的店')
    expect(seen?.marketName).toBe('广州沙河')
    expect(seen?.shortName).toBe('复古针织马甲')
    expect(seen?.productNo).toBe('G9620')
    expect(seen?.productName).toBe('【阿刁的店】复古针织马甲')

    controller.abort()
  })

  it('同 goods_no 换 goods_id 重新上架，视为同款不重复记录', async () => {
    // 基线：goods_no=G1 的商品，productId=100
    const base = { ...item('100'), productNo: 'G1' } as CollectionStockResult
    // 下一轮：同 goods_no=G1，但重新上架换成新 productId=200（一手重新上架会换 goods_id）
    const relisted = { ...item('200'), productNo: 'G1' } as CollectionStockResult
    queueItems([base], [relisted])

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 1 },
      progress => progresses.push(progress)
    )

    // 初始化建立基线（记录 100）
    await vi.advanceTimersByTimeAsync(0)
    expect(progresses.at(-1)?.seenTotal).toBe(1)

    // 下一轮：同 goods_no 的新商品 ID 不应被当作新商品
    await vi.advanceTimersByTimeAsync(60_000)
    const last = progresses.at(-1)!
    expect(last.newlySeenProducts ?? []).toHaveLength(0)
    expect(last.seenTotal).toBe(1)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    controller.abort()
  })

  it('逐轮对比模式：扫描页数配置为 1 时首页没有新商品只抓第一页', async () => {
    let firstPageCalls = 0
    mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
      if (currentPage === 1) {
        firstPageCalls++
      }
      return currentPage === 1 ? listResult(['1', '2']) : listResult([])
    })

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, mode: 'diff', scanPages: 1 }
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化全量：第 1 页 + 第 2 页（空）
    await vi.advanceTimersByTimeAsync(120_000) // 两轮常规检测，都只看第 1 页
    expect(mocks.getTabGoodsList.mock.calls.map(call => call[1])).toEqual([1, 2, 1, 1])
    expect(firstPageCalls).toBe(3)

    controller.abort()
  })

  it('逐轮对比模式：默认在前 5 页内发现新商品也会触发全量对比', async () => {
    queuePageRounds(
      [['1', '2'], []], // 初始化全量：第 1 页 ['1','2']，第 2 页空
      [['1', '2'], ['3']] // 第 1 轮：第 2 页出现新商品 3 → 触发全量对比
    )

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, mode: 'diff', minChangeCount: 1 }
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1)
    expect(mocks.templates.at(-1)?.newProducts.map(item => item.productId)).toEqual(['3'])

    controller.abort()
  })
})

describe('monitorTabList 店铺黑名单', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 3, 10, 0, 0))
    mocks.getTabGoodsList.mockReset()
    mocks.sendEmail.mockReset()
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.templates.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('黑名单店铺的商品不记入累计，也不触发提醒', async () => {
    queueItems(
      [item('1', 's1'), item('2', 's2')], // 基线：s2 在黑名单里，只剩 1
      [item('1', 's1'), item('2', 's2'), item('3', 's2'), item('4', 's1')]
    )

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      {
        tabId: '146453',
        interval: 60,
        minChangeCount: 1,
        getBlacklistedSuppliers: () => ['s2'],
      },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    // 基线里只有 s1 的 1 被记录
    expect(progresses.at(-1)?.seenTotal).toBe(1)

    await vi.advanceTimersByTimeAsync(60_000)

    // 新一轮 s2 的 2、3 被过滤，只有 4 是新商品
    expect(progresses.at(-1)?.currentTotal).toBe(2)
    const sent = mocks.templates.at(-1)!
    expect(sent.newProducts.map(p => p.productId)).toEqual(['4'])

    controller.abort()
  })

  it('运行中把店铺加入黑名单，下一轮立即生效', async () => {
    let blacklist: string[] = []

    queueItems(
      [item('1', 's1'), item('2', 's2')],
      [item('1', 's1'), item('2', 's2')],
      [item('1', 's1'), item('2', 's2')]
    )

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      {
        tabId: '146453',
        interval: 60,
        minChangeCount: 10,
        getBlacklistedSuppliers: () => blacklist,
      },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(progresses.at(-1)?.currentTotal).toBe(2)

    blacklist = ['s2']
    await vi.advanceTimersByTimeAsync(60_000)

    // 下一轮开始就不再抓黑名单店铺的商品
    expect(progresses.at(-1)?.currentTotal).toBe(1)
    // 已经记录过的商品不会被清掉（取消黑名单后还能看到）
    expect(progresses.at(-1)?.seenTotal).toBe(2)

    controller.abort()
  })
})

describe('monitorTabList 每日重建基线', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // 从 23:00 起跑，跨过零点进入次日，用来覆盖「任务跨天」的场景
    vi.setSystemTime(new Date(2026, 10, 9, 23, 0, 0))
    mocks.getTabGoodsList.mockReset()
    mocks.sendEmail.mockReset()
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.templates.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('到 04:00 清空已见记录并全量重建，当天只触发一次', async () => {
    queuePageRounds(
      [['1', '2']], // 初始化：续跑任务只抓首页
      [['1', '2']], // 23:01 正常检测，无新商品
      [['1', '2', '3', '4']], // 次日 04:01 每日重建：全量抓到 3、4
      [['1', '2']] // 04:02 正常检测
    )

    const progresses: TabMonitorProgress[] = []
    const logs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '))
    })

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10 },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化
    await vi.advanceTimersByTimeAsync(60_000) // 23:01 一轮
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    // 直接跳到次日 04:00 之后，下一轮应当触发重建
    vi.setSystemTime(new Date(2026, 10, 10, 4, 0, 30))
    await vi.advanceTimersByTimeAsync(60_000)

    const resetIndex = progresses.findIndex(item => item.resetSeen)
    expect(resetIndex).toBeGreaterThan(-1)
    // 重建后已见集合就是当天全量，3、4 不会被当成新商品推送
    expect(progresses[resetIndex].seenTotal).toBe(4)
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)
    expect(logs.some(line => line.includes('每日 04:00/16:40 重建基线'))).toBe(true)

    // 同一天再跑一轮，不应该重复重建
    await vi.advanceTimersByTimeAsync(60_000)
    expect(progresses.filter(item => item.resetSeen)).toHaveLength(1)

    controller.abort()
  })

  it('自定义 dailyResetTimes 的单时点也会触发重建', async () => {
    vi.setSystemTime(new Date(2026, 10, 10, 8, 0, 0))
    queuePageRounds(
      [['1', '2']], // 08:00 初始化
      [['1', '2']], // 08:01 正常检测
      [['1', '2', '3', '4']], // 23:01 重建：全量抓到 3、4
      [['1', '2']] // 23:02 正常检测
    )

    const progresses: TabMonitorProgress[] = []
    const logs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '))
    })

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10, dailyResetTimes: ['23:00'] },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化
    await vi.advanceTimersByTimeAsync(60_000) // 08:01 一轮
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    // 跳到自定义时点 23:00 之后，下一轮应当触发重建
    vi.setSystemTime(new Date(2026, 10, 10, 23, 0, 30))
    await vi.advanceTimersByTimeAsync(60_000)

    const resetIndex = progresses.findIndex(item => item.resetSeen)
    expect(resetIndex).toBeGreaterThan(-1)
    expect(progresses[resetIndex].seenTotal).toBe(4)
    // 自定义单时点：日志只显示该时点
    expect(logs.some(line => line.includes('每日 23:00 重建基线'))).toBe(true)
    expect(logs.some(line => line.includes('16:40'))).toBe(false)

    // 同一晚再跑一轮不重复重建
    await vi.advanceTimersByTimeAsync(60_000)
    expect(progresses.filter(item => item.resetSeen)).toHaveLength(1)

    controller.abort()
  })

  it('dailyResetTimes 分钟级时点（16:40）触发重建，多时点去重排序', async () => {
    vi.setSystemTime(new Date(2026, 10, 10, 8, 0, 0))
    queuePageRounds(
      [['1', '2']], // 08:00 初始化
      [['1', '2']], // 08:01 正常检测
      [['1', '2', '3', '4']], // 16:41 重建：全量抓到 3、4
      [['1', '2']] // 16:42 正常检测
    )

    const progresses: TabMonitorProgress[] = []
    const logs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '))
    })

    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      {
        tabId: '146453',
        interval: 60,
        minChangeCount: 10,
        // 乱序 + 重复，验证解析后去重排序；默认时点被自定义覆盖
        dailyResetTimes: ['16:40', '04:00', '16:40'],
      },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0) // 初始化
    await vi.advanceTimersByTimeAsync(60_000) // 08:01 一轮
    expect(mocks.sendEmail).toHaveBeenCalledTimes(0)

    // 跳到 16:40 之后，下一轮应当触发重建
    vi.setSystemTime(new Date(2026, 10, 10, 16, 40, 30))
    await vi.advanceTimersByTimeAsync(60_000)

    const resetIndex = progresses.findIndex(item => item.resetSeen)
    expect(resetIndex).toBeGreaterThan(-1)
    expect(progresses[resetIndex].seenTotal).toBe(4)
    expect(logs.some(line => line.includes('每日 04:00/16:40 重建基线'))).toBe(true)

    controller.abort()
  })

  it('重建时抓取失败则保留原已见记录，下一轮重试', async () => {
    let pageCalls = 0
    mocks.getTabGoodsList.mockImplementation(async (_tabId: string, currentPage: number) => {
      if (currentPage === 1) {
        pageCalls++
      }
      // 第 1 次初始化、第 2 次 23:01 检测；第 3 次重建时第 2 页报错
      if (pageCalls === 3 && currentPage === 2) {
        throw new Error('重建超时')
      }
      return currentPage === 1 ? listResult(['1', '2']) : listResult([])
    })

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10 },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(60_000)
    const seenBefore = progresses.at(-1)?.seenTotal
    expect(seenBefore).toBe(2)

    vi.setSystemTime(new Date(2026, 10, 10, 4, 0, 30))
    await vi.advanceTimersByTimeAsync(60_000) // 重建失败

    // 失败不清空：已见记录仍是 2 条，也没有 resetSeen 上报
    expect(progresses.some(item => item.resetSeen)).toBe(false)
    expect(progresses.at(-1)?.seenTotal).toBe(2)

    controller.abort()
  })

  it('dailyResetEnabled=false 时不会重建', async () => {
    queueLists(['1', '2'], ['1', '2'], ['1', '2'])

    const progresses: TabMonitorProgress[] = []
    const { controller } = createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 10, dailyResetEnabled: false },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(60_000)
    vi.setSystemTime(new Date(2026, 10, 10, 4, 0, 30))
    await vi.advanceTimersByTimeAsync(60_000)

    expect(progresses.some(item => item.resetSeen)).toBe(false)

    controller.abort()
  })
})

describe('monitorTabList 收藏状态快照', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 3, 10, 0, 0))
    mocks.getTabGoodsList.mockReset()
    mocks.sendEmail.mockReset()
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.templates.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('累计商品记录抓取时的收藏状态，缺失时不留字段', async () => {
    queueItems([
      item('1', undefined, '374805600'),
      item('2', undefined, '0'),
      item('3'),
    ])

    const progresses: TabMonitorProgress[] = []
    createCancellableTabMonitor(
      { recipient: 'dev@example.com', tabName: '测试 Tab' },
      { tabId: '146453', interval: 60, minChangeCount: 5, fullInitialScan: true },
      progress => progresses.push(progress)
    )

    await vi.advanceTimersByTimeAsync(0)
    const seen = progresses.at(-1)?.newlySeenProducts ?? []
    expect(seen[0].collectId).toBe('374805600')
    expect(seen[1].collectId).toBe('0')
    // 接口没返回时不下发该字段，前端按「未知」处理
    expect('collectId' in seen[2]).toBe(false)
  })
});
