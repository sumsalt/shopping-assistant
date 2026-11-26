/**
 * 非 retryable 下单失败 → 任务停止且状态为 stopped 的回归测试。
 *
 * 普通通道：core 保持 resolve 契约，只在结果上打 fatalOrderError，
 *   web 层把它转成 reject（引擎据此标 stopped，而非 completed）。
 * 收藏夹通道：runner 自己新建 promise，retryable 继续监控、
 *   非 retryable 直接 reject（同样落 stopped）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskRecordBase, TaskRunContext } from '../engine/types'
import type { PriceTaskState, StockTaskState } from './state'

const h = vi.hoisted(() => ({
  placeAutoOrder: vi.fn(),
  getOrderAdapter: vi.fn(),
  sendEmail: vi.fn(),
  resolveOrderCredentials: vi.fn(),
  subscribeHandlers: new Map<string, (item: any) => Promise<void>>(),
  unsubscribe: vi.fn(),
  sentLogs: [] as string[],
  // 普通通道 core monitor 的返回值，测试里逐个用例设置
  resolvePriceResult: {} as any,
  resolveStockResult: {} as any,
}))

vi.mock('@core', async importOriginal => {
  const actual = await importOriginal<typeof import('@core')>()
  return {
    ...actual,
    createCancellablePriceMonitor: () => ({
      controller: new AbortController(),
      promise: Promise.resolve(h.resolvePriceResult),
    }),
    createCancellableMonitor: () => ({
      controller: new AbortController(),
      promise: Promise.resolve(h.resolveStockResult),
    }),
    placeAutoOrder: h.placeAutoOrder,
    getOrderAdapter: h.getOrderAdapter,
    sendEmail: h.sendEmail,
  }
})

vi.mock('./collection-support', () => ({
  subscribeCollection: (no: string, _subscriberId: string, handler: (item: any) => Promise<void>) => {
    h.subscribeHandlers.set(no, handler)
  },
  unsubscribeCollection: () => h.unsubscribe(),
  resolveOrderCredentials: () => h.resolveOrderCredentials(),
  resolveOrderAccount: () => null,
  assertOrderAddress: async () => {},
}))

const { priceDefinition } = await import('./price')
const { stockDefinition } = await import('./stock')

const makeCtx = (): TaskRunContext => ({
  save: () => {},
  resume: false,
  log: message => h.sentLogs.push(message),
})

const priceRecord = (state: PriceTaskState): TaskRecordBase<PriceTaskState> =>
  ({
    id: 'p1',
    kind: 'price',
    userId: 'u1',
    userEmail: 'a@b.c',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    state,
    secret: { uid: 'u', token: 't' },
    accountId: 'acc1',
  }) as TaskRecordBase<PriceTaskState>

const stockRecord = (state: StockTaskState): TaskRecordBase<StockTaskState> =>
  ({
    id: 's1',
    kind: 'stock',
    userId: 'u1',
    userEmail: 'a@b.c',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    state,
    secret: { uid: 'u', token: 't' },
    accountId: 'acc1',
  }) as TaskRecordBase<StockTaskState>

const normalPriceState = (): PriceTaskState => ({
  product: { productId: 'G1', productName: '测试商品' },
  config: { interval: 60, notifyOn: 'any', minPriceDelta: 0.01, channel: 'normal' },
  checkCount: 0,
  detectedCount: 0,
  events: [],
})

const normalStockState = (): StockTaskState => ({
  product: { productId: 'G1', productName: '测试商品' },
  config: { interval: 2, duration: 3600, channel: 'normal' },
  result: { checkCount: 0, errorCount: 0, detected: false },
  events: [],
})

const collectionPriceState = (): PriceTaskState => ({
  product: { productId: 'G1', productName: '测试商品', productNo: 'PN1' },
  config: {
    interval: 60,
    notifyOn: 'any',
    minPriceDelta: 0.01,
    channel: 'collection',
    autoOrder: { enabled: true, triggerMode: 'price', targetPrice: 100, num: 1 },
  },
  checkCount: 0,
  detectedCount: 0,
  snapshot: { productId: 'G1', productName: '测试商品', shopPrice: 90, checkedAt: 1 },
  events: [],
})

const collectionItem = (): any => ({
  platform: 'yishou',
  productId: 'G1',
  productName: '测试商品',
  productNo: 'PN1',
  inStock: true,
  price: 90,
  productUrl: '',
  productImage: '',
})

beforeEach(() => {
  h.placeAutoOrder.mockReset()
  h.getOrderAdapter.mockReset()
  h.sendEmail.mockReset()
  h.resolveOrderCredentials.mockReset()
  h.subscribeHandlers.clear()
  h.unsubscribe.mockClear()
  h.sentLogs.length = 0
  h.resolvePriceResult = {}
  h.resolveStockResult = {}
  h.sendEmail.mockResolvedValue({ success: true })
  h.getOrderAdapter.mockReturnValue({ fake: 'adapter' })
  h.resolveOrderCredentials.mockReturnValue({ uid: 'u', token: 't' })
})

describe('普通通道：fatalOrderError 转成 reject', () => {
  it('价格：core 结果带 fatalOrderError 时 promise reject，并落 lastError', async () => {
    h.resolvePriceResult = {
      productId: 'G1',
      detected: false,
      checkCount: 1,
      orderError: '登录态失效',
      fatalOrderError: '一手登录态失效：登录已失效',
    }
    const state = normalPriceState()
    const run = priceDefinition.run(priceRecord(state), makeCtx()) as any

    await expect(run.promise).rejects.toThrow('登录态失效')
    expect(state.lastError).toContain('登录态失效')
  })

  it('价格：core 结果无 fatalOrderError 时正常 resolve（completed）', async () => {
    h.resolvePriceResult = { productId: 'G1', detected: false, checkCount: 1 }
    const run = priceDefinition.run(priceRecord(normalPriceState()), makeCtx()) as any

    await expect(run.promise).resolves.toBeDefined()
  })

  it('到货：core 结果带 fatalOrderError 时 promise reject，并落 result.error', async () => {
    h.resolveStockResult = {
      productId: 'G1',
      detected: false,
      checkCount: 1,
      orderError: '登录态失效',
      fatalOrderError: '一手登录态失效：登录已失效',
    }
    const state = normalStockState()
    const run = stockDefinition.run(stockRecord(state), makeCtx()) as any

    await expect(run.promise).rejects.toThrow('登录态失效')
    expect(state.result.error).toContain('登录态失效')
  })
})

describe('收藏夹通道：retryable 分流', () => {
  it('价格：非 retryable 下单失败 → reject 停止并注销订阅', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: false,
      stage: 'create',
      message: '一手登录态失效：登录已失效',
    })
    const state = collectionPriceState()
    const run = priceDefinition.run(priceRecord(state), makeCtx()) as any
    const handler = h.subscribeHandlers.get('PN1')!

    await handler(collectionItem())

    await expect(run.promise).rejects.toThrow('登录态失效')
    expect(h.unsubscribe).toHaveBeenCalled()
    expect(state.orderError).toContain('登录态失效')
  })

  it('价格：retryable 下单失败 → 任务继续（promise 未 settle）、不注销订阅', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: false,
      stage: 'sku',
      retryable: true,
      message: '所选规格当前都没有货',
    })
    const state = collectionPriceState()
    const run = priceDefinition.run(priceRecord(state), makeCtx()) as any
    const handler = h.subscribeHandlers.get('PN1')!

    await handler(collectionItem())

    expect(state.orderError).toContain('没有货')
    expect(h.unsubscribe).not.toHaveBeenCalled()
    const settled = await Promise.race([
      run.promise.then(() => 'settled', () => 'settled'),
      Promise.resolve('pending'),
    ])
    expect(settled).toBe('pending')
  })
})
