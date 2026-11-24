/**
 * 到货监控：买够件数才结束（累计多单）
 *
 * 每轮只买到 1 件，目标 2 件：连续下单 2 轮，累计达标才结束。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  checkStock: vi.fn(),
  placeAutoOrder: vi.fn(),
  sendEmail: vi.fn(),
  getOrderAdapter: vi.fn(),
}))

vi.mock('./stock-check', () => ({ checkStock: mocks.checkStock }))
vi.mock('./auto-order', async importOriginal => {
  const actual = await importOriginal<typeof import('./auto-order')>()
  return { ...actual, placeAutoOrder: mocks.placeAutoOrder }
})
vi.mock('./adapters', () => ({ getOrderAdapter: mocks.getOrderAdapter }))
vi.mock('./email', () => ({
  sendEmail: mocks.sendEmail,
  createBackInStockTemplate: () => '<back-in-stock />',
  createAutoOrderTemplate: () => '<auto-order />',
  createAutoOrderFailedTemplate: () => '<auto-order-failed />',
  configureEmailService: () => {},
  loadEmailConfigFromEnv: () => undefined,
}))

import { createCancellableMonitor } from './stock-monitor'
import type { MonitorResult } from './stock-monitor'

const task = {
  request: { platform: 'yishou' as const, productId: '338956151' },
  recipient: 'dev@example.com',
}

const inStockResult = {
  platform: 'yishou',
  productId: '338956151',
  productName: '测试商品',
  productNo: '1381301740',
  inStock: true,
  price: 53.81,
  productUrl: '',
  productImage: '',
  message: '有货',
}

describe('到货监控累计买够件数', () => {
  let callNo = 0
  const results: MonitorResult[] = []
  let controllerRef: AbortController | null = null

  const run = async (config: Record<string, unknown> = {}) => {
    results.length = 0
    const { controller, promise } = createCancellableMonitor(
      task,
      {
        interval: 2,
        duration: 3600,
        adapterConfig: { uid: 'u', token: 't' },
        autoOrder: { enabled: true, num: 2, requireFullNum: true },
        ...config,
      },
      undefined,
      result => {
        results.push({ ...result })
        // 安全阀：万一没在买够时结束，10 轮后强制 abort，避免 tight loop
        if (results.length >= 10) controllerRef?.abort()
      }
    )
    controllerRef = controller
    return promise
  }

  beforeEach(() => {
    mocks.checkStock.mockReset()
    mocks.placeAutoOrder.mockReset()
    mocks.sendEmail.mockReset()
    mocks.getOrderAdapter.mockReset()
    callNo = 0
    mocks.getOrderAdapter.mockReturnValue({ fake: 'adapter' })
    mocks.sendEmail.mockResolvedValue({ success: true })
    mocks.checkStock.mockResolvedValue(inStockResult)
    mocks.placeAutoOrder.mockImplementation(() => {
      callNo++
      return Promise.resolve({
        success: true,
        stage: 'done',
        orderSn: `SN${callNo}`,
        orderAmount: 53.81,
        num: 1,
        requestedNum: 1,
      })
    })
  })

  it('目标 2 件、每轮 1 件：连续下单 2 轮买够才结束', async () => {
    const result = await run()

    expect(mocks.placeAutoOrder).toHaveBeenCalledTimes(2)
    const nums = mocks.placeAutoOrder.mock.calls.map(
      (c: unknown[]) => (c[1] as { config: { num: number } }).config.num
    )
    expect(nums).toEqual([2, 1])
    expect(result.orderedNum).toBe(2)
    expect(result.fullNumReached).toBe(true)
    expect(result.detected).toBe(true)
    expect(result.orderSn).toBe('SN2')
  })

  it('续跑：已买 1 件、目标 2 件：只再下 1 轮', async () => {
    const result = await run({ initialOrderedNum: 1 })

    expect(mocks.placeAutoOrder).toHaveBeenCalledTimes(1)
    expect(
      (mocks.placeAutoOrder.mock.calls[0][1] as { config: { num: number } }).config.num
    ).toBe(1)
    expect(result.orderedNum).toBe(2)
  })
})
