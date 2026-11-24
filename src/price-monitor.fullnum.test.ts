/**
 * 价格监控：买够件数才结束（累计多单）
 *
 * 每轮只买到 1 件（模拟一手每规格限 1），目标 3 件：
 * 应在同一任务里连续下单 3 轮，累计件数达标才结束；
 * 每轮按「剩余件数」下单；result 回填 orderedNum。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PriceSnapshot } from './types'

const sendEmail = vi.fn().mockResolvedValue({ success: true })
const placeAutoOrder = vi.fn()

vi.mock('./email', () => ({
  sendEmail: (...args: unknown[]) => sendEmail(...args),
  createPriceChangeTemplate: () => 'price-email',
  createAutoOrderTemplate: () => 'auto-order-email',
  createAutoOrderFailedTemplate: () => 'auto-order-failed-email',
}))

vi.mock('./auto-order', async importOriginal => {
  const actual = await importOriginal<typeof import('./auto-order')>()
  return {
    ...actual,
    placeAutoOrder: (...args: unknown[]) => placeAutoOrder(...args),
  }
})

const priceInfo = vi.fn()
vi.mock('./adapters', () => ({
  getAdapter: () => ({ getPriceInfo: (...args: unknown[]) => priceInfo(...args) }),
  getOrderAdapter: () => ({ name: 'mock-order-adapter' }),
}))

const { createCancellablePriceMonitor } = await import('./price-monitor')

let callNo = 0
const snapshot = (shopPrice = 99): PriceSnapshot => ({
  platform: 'yishou',
  productId: '333816379',
  productName: '测试商品',
  productNo: '1350300027',
  productImage: '',
  productUrl: '',
  shopPrice,
  authState: 'logged_in',
  coupons: [],
  couponsNew: [],
  capturedAt: 1793167751000,
})

const task = {
  request: { platform: 'yishou' as const, productId: '333816379' },
  recipient: 'test@example.com',
}

describe('价格监控累计买够件数', () => {
  beforeEach(() => {
    sendEmail.mockClear()
    placeAutoOrder.mockReset()
    priceInfo.mockReset()
    callNo = 0
    priceInfo.mockImplementation(() => Promise.resolve(snapshot()))
    // 每轮只买 1 件
    placeAutoOrder.mockImplementation(() => {
      callNo++
      return Promise.resolve({
        success: true,
        stage: 'done',
        orderSn: `SN${callNo}`,
        orderAmount: 99,
        items: [{ sku: '850001', skuLabel: '蓝色 / L', num: 1 }],
        num: 1,
        requestedNum: 1,
      })
    })
  })

  it('目标 3 件、每轮 1 件：连续下单 3 轮，买够才结束', async () => {
    const { promise } = createCancellablePriceMonitor(task, {
      interval: 0,
      duration: 60,
      adapterConfig: { uid: 'u', token: 't' },
      initialSnapshot: snapshot(120),
      autoOrder: {
        enabled: true,
        targetPrice: 100,
        num: 3,
        requireFullNum: true,
        payTool: '4',
      },
    })

    const result = await promise

    expect(placeAutoOrder).toHaveBeenCalledTimes(3)
    // 每轮按剩余件数下单：3 → 2 → 1
    const nums = placeAutoOrder.mock.calls.map(
      c => (c[1] as { config: { num: number } }).config.num
    )
    expect(nums).toEqual([3, 2, 1])
    expect(result.orderedNum).toBe(3)
    expect(result.fullNumReached).toBe(true)
    expect(result.orderSn).toBe('SN3')
  })

  it('续跑：已买 2 件、目标 3 件：只再下 1 轮', async () => {
    const { promise } = createCancellablePriceMonitor(task, {
      interval: 0,
      duration: 60,
      adapterConfig: { uid: 'u', token: 't' },
      initialSnapshot: snapshot(120),
      initialOrderedNum: 2,
      autoOrder: {
        enabled: true,
        targetPrice: 100,
        num: 3,
        requireFullNum: true,
        payTool: '4',
      },
    })

    const result = await promise

    expect(placeAutoOrder).toHaveBeenCalledTimes(1)
    expect((placeAutoOrder.mock.calls[0][1] as { config: { num: number } }).config.num).toBe(1)
    expect(result.orderedNum).toBe(3)
  })

  it('默认模式（不开累计）：下一单即结束，不按剩余件数', async () => {
    const { promise } = createCancellablePriceMonitor(task, {
      interval: 0,
      duration: 60,
      adapterConfig: { uid: 'u', token: 't' },
      initialSnapshot: snapshot(120),
      autoOrder: { enabled: true, targetPrice: 100, num: 3, payTool: '4' },
    })

    const result = await promise

    expect(placeAutoOrder).toHaveBeenCalledTimes(1)
    // 默认模式按完整件数下单，下一单即结束
    expect((placeAutoOrder.mock.calls[0][1] as { config: { num: number } }).config.num).toBe(3)
    expect(result.orderedNum).toBe(1)
    expect(result.fullNumReached).toBe(false)
  })
})
