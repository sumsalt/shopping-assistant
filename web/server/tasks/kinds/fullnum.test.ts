/**
 * 买够件数才结束：服务端配置落盘 / 续跑判定 / 视图投影
 */
import { describe, expect, it, vi } from 'vitest'
import type { TaskRecordBase } from '../engine/types'
import type { PriceTaskState, StockTaskState } from './state'

// price.create 需要 getAdapter 拉基线，这里给一个最小快照
vi.mock('@core', async importOriginal => {
  const actual = await importOriginal<typeof import('@core')>()
  return {
    ...actual,
    getAdapter: () => ({
      getPriceInfo: async () => ({
        platform: 'yishou',
        productId: 'G1',
        productName: '测试商品',
        shopPrice: 100,
        authState: 'logged_in',
        coupons: [],
        couponsNew: [],
        capturedAt: 1,
      }),
    }),
  }
})

const { priceDefinition } = await import('./price')
const { stockDefinition } = await import('./stock')

const user = { username: 'u1', email: 'a@b.c' } as const
const secret = { uid: 'u', token: 't' }

const base = (state: unknown): TaskRecordBase<any> =>
  ({
    id: 't1',
    kind: 'price',
    userId: 'u1',
    userEmail: 'a@b.c',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    state,
    secret,
  }) as TaskRecordBase<any>

describe('价格任务 requireFullNum', () => {
  it('create：落盘 requireFullNum = true', async () => {
    const result = await priceDefinition.create({
      body: {
        product: { productId: 'G1', productNo: 'PN1' },
        config: {
          interval: 60,
          autoOrder: {
            enabled: true,
            triggerMode: 'price',
            targetPrice: 100,
            num: 5,
            requireFullNum: true,
          },
        },
      },
      user,
      accountId: 'acc1',
      secret,
    })
    const state = result.state as PriceTaskState
    expect(state.config.autoOrder?.requireFullNum).toBe(true)
    expect(state.config.autoOrder?.num).toBe(5)
  })

  it('create：默认不写 requireFullNum', async () => {
    const result = await priceDefinition.create({
      body: {
        product: { productId: 'G1', productNo: 'PN1' },
        config: {
          interval: 60,
          autoOrder: { enabled: true, triggerMode: 'price', targetPrice: 100, num: 5 },
        },
      },
      user,
      accountId: 'acc1',
      secret,
    })
    const state = result.state as PriceTaskState
    expect(state.config.autoOrder?.requireFullNum).toBeUndefined()
  })

  it('restore：买够才结束模式，未买够续跑、买够了完成', () => {
    const state: PriceTaskState = {
      product: { productId: 'G1' },
      config: {
        interval: 60,
        notifyOn: 'any',
        minPriceDelta: 0.01,
        autoOrder: { enabled: true, num: 3, requireFullNum: true },
      },
      checkCount: 2,
      detectedCount: 0,
      orderedNum: 2,
      events: [],
    }
    const rec = base(state)
    expect(priceDefinition.restore!(rec, 999)).toBe(true)
    expect(rec.status).toBe('running')

    state.orderedNum = 3
    const rec2 = base(state)
    expect(priceDefinition.restore!(rec2, 999)).toBe(false)
    expect(rec2.status).toBe('completed')
  })

  it('project：累计模式展示「已买件数 X/N」与订单列表', () => {
    const state: PriceTaskState = {
      product: { productId: 'G1' },
      config: {
        interval: 60,
        notifyOn: 'any',
        minPriceDelta: 0.01,
        autoOrder: { enabled: true, num: 3, requireFullNum: true },
      },
      checkCount: 3,
      detectedCount: 0,
      orderedNum: 2,
      orders: [
        { orderSn: 'SN1', num: 1 },
        { orderSn: 'SN2', num: 1 },
      ],
      events: [],
    }
    const summary = priceDefinition.project(base(state))
    expect(summary.stats.find(s => s.key === 'ordered')?.value).toBe('2/3')
    expect(summary.orders).toHaveLength(2)
    expect(summary.orderedNum).toBe(2)
    expect(summary.config.autoOrder?.requireFullNum).toBe(true)
  })
})

describe('到货任务 requireFullNum', () => {
  const stockState = (orderedNum: number): StockTaskState => ({
    product: { productId: 'G1' },
    config: {
      interval: 0,
      duration: 3600,
      autoOrder: { enabled: true, num: 3, requireFullNum: true },
    },
    result: { checkCount: 0, errorCount: 0, detected: false, orderedNum },
    events: [],
  })

  it('restore：未买够续跑、买够了完成', () => {
    const rec = base(stockState(1))
    expect(stockDefinition.restore!(rec, 999)).toBe(true)
    expect(rec.status).toBe('running')

    const rec2 = base(stockState(3))
    expect(stockDefinition.restore!(rec2, 999)).toBe(false)
    expect(rec2.status).toBe('completed')
  })

  it('project：累计模式展示「已买件数」', () => {
    const summary = stockDefinition.project(base(stockState(2)))
    expect(summary.stats.find(s => s.key === 'ordered')?.value).toBe('2/3')
    expect(summary.orders).toEqual([])
    expect(summary.orderedNum).toBe(2)
  })
})
