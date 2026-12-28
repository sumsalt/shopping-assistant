import { afterEach, describe, expect, it, vi } from 'vitest'
import { priceDefinition } from './price'
import { stockDefinition } from './stock'
import { tabDefinition } from './tab'
import { renewDefinition } from './renew'
import type { TaskRecordBase } from '../engine/types'
import type { PriceTaskState, RenewTaskState, StockTaskState, TabTaskState } from './state'

/** 黑名单在测试里由用例注入，默认空 */
const blacklist = vi.hoisted(() => ({ ids: [] as string[] }))

vi.mock('../../utils/shopStore', () => ({
  listBlacklistedSupplyIds: () => blacklist.ids,
}))

afterEach(() => {
  blacklist.ids = []
})

const base = (overrides: Partial<TaskRecordBase<any>> = {}) => ({
  id: 'task_1',
  kind: 'price',
  userId: 'u1',
  userEmail: 'a@b.c',
  status: 'running',
  createdAt: new Date(1_700_000_000_000),
  updatedAt: new Date(1_700_000_100_000),
  version: 2,
  state: {},
  ...overrides,
}) as TaskRecordBase<any>

describe('任务视图投影', () => {
  it('price：目标/指标/事件/订单/提示齐全，且不含凭证', () => {
    const state: PriceTaskState = {
      product: { productId: '339789599', productName: '测试商品', productNo: 'PN1' },
      config: { interval: 60, duration: 3600, notifyOn: 'any', minPriceDelta: 0.01 },
      checkCount: 5,
      detectedCount: 2,
      snapshot: { productId: '339789599', productName: '测试商品', shopPrice: 199, checkedAt: 1 },
      orderError: '商品当前无货',
      orderSkipped: 'no_stock',
      events: [
        {
          id: 'e1',
          type: 'price.changed',
          at: 1,
          title: '降价 ¥204.99 → ¥199.00',
          tone: 'down',
          previousPrice: 204.99,
          currentPrice: 199,
          delta: -5.99,
          deltaPercent: -2.92,
          direction: 'down',
        },
      ],
    }
    const summary = priceDefinition.project(base({ state, secret: { uid: 'u', token: 't' } }))
    expect(summary.kind).toBe('price')
    expect(summary.target).toMatchObject({ type: 'product', productNo: 'PN1' })
    expect(summary.stats.find(s => s.key === 'price')?.value).toBe(1)
    expect(summary.events).toHaveLength(1)
    expect(summary.notice?.type).toBe('no_stock')
    expect(JSON.stringify(summary)).not.toContain('"token"')
    // 老快照没有库存字段：保持未知，不臆断成「无货」
    expect(summary.stats.find(s => s.key === 'stock')).toBeUndefined()
  })

  it('price：补收藏熔断优先于下单提示，直接告诉用户去取消收藏', () => {
    const state: PriceTaskState = {
      product: { productId: '339789599', productName: '测试商品', productNo: 'PN1' },
      config: { interval: 60, notifyOn: 'any', minPriceDelta: 0.01, channel: 'collection' },
      collection: {
        productNo: 'PN1',
        collectId: '',
        accountId: 'acc_1',
        blocked: { at: 1_700_000_000_000, attempts: 3, message: '请到 App 取消收藏后重新收藏' },
      },
      checkCount: 0,
      detectedCount: 0,
      events: [],
    }
    const summary = priceDefinition.project(base({ state }))
    expect(summary.notice?.type).toBe('collection_blocked')
    expect(summary.notice?.tone).toBe('danger')
    expect(summary.notice?.detail).toContain('取消收藏')
  })

  it('stock：补收藏熔断时展示人工处理提示', () => {
    const state: StockTaskState = {
      product: { productId: '339789599', productName: '测试商品', productNo: 'PN1' },
      config: { interval: 60, duration: 3600, channel: 'collection' },
      collection: {
        productNo: 'PN1',
        collectId: '',
        blocked: { at: 1_700_000_000_000, attempts: 4, message: '请到 App 取消收藏后重新收藏' },
      },
      result: { checkCount: 0, errorCount: 0, detected: false },
      events: [],
    }
    const summary = stockDefinition.project(base({ kind: 'stock', state }))
    expect(summary.notice?.type).toBe('collection_blocked')
    expect(summary.notice?.tone).toBe('danger')
  })

  it('price：快照有货 → 列表多一个「有货」胶囊', () => {
    const state: PriceTaskState = {
      product: { productId: '339789599', productName: '测试商品' },
      config: { interval: 60, notifyOn: 'any', minPriceDelta: 0.01 },
      checkCount: 3,
      detectedCount: 0,
      snapshot: {
        productId: '339789599',
        productName: '测试商品',
        shopPrice: 199,
        checkedAt: 1,
        inStock: true,
        stockMessage: '商品有货，可以购买',
      },
      events: [],
    }
    const stock = priceDefinition
      .project(base({ state }))
      .stats.find(s => s.key === 'stock')
    expect(stock).toMatchObject({ value: '有货', label: '当前库存', tone: 'success' })
  })

  it('price：快照无货 → 展示「无货」并带上原因', () => {
    const state: PriceTaskState = {
      product: { productId: '339789599', productName: '测试商品' },
      config: { interval: 60, notifyOn: 'any', minPriceDelta: 0.01 },
      checkCount: 3,
      detectedCount: 0,
      snapshot: {
        productId: '339789599',
        productName: '测试商品',
        shopPrice: 199,
        checkedAt: 1,
        inStock: false,
        stockMessage: '已下架',
      },
      events: [],
    }
    const stock = priceDefinition
      .project(base({ state }))
      .stats.find(s => s.key === 'stock')
    expect(stock).toMatchObject({ value: '无货', label: '已下架', tone: 'danger' })
  })

  it('stock：订单与规格等待提示', () => {
    const state: StockTaskState = {
      product: { productId: '1', productName: '到货商品', productNo: 'PN1' },
      config: { interval: 10, duration: 3600, skus: ['a', 'b'] },
      result: {
        checkCount: 3,
        errorCount: 0,
        detected: false,
        skuWaiting: true,
        order: { orderSn: 'SN1', amount: 99 },
      },
      events: [],
    }
    const summary = stockDefinition.project(base({ kind: 'stock', state }))
    expect(summary.order).toMatchObject({ orderSn: 'SN1', amount: 99 })
    expect(summary.badges.some(b => b.text.includes('限定'))).toBe(true)
    expect(summary.notice?.type).toBe('sku_waiting')
  })

  it('tab：已记录商品数与累计新商品徽标', () => {
    const state: TabTaskState = {
      tab: { id: '146453', name: '女装' },
      config: { interval: 300, duration: 10800 },
      checkCount: 2,
      detectedCount: 1,
      currentTotal: 288,
      seenProducts: [{ productId: 'a', productName: 'A', price: 1, firstSeenAt: '2026-01-01T00:00:00.000Z' }],
      events: [],
    }
    const summary = tabDefinition.project(base({ kind: 'tab', state }))
    expect(summary.target).toMatchObject({ type: 'tab', name: '女装' })
    expect(summary.badges[0].text).toBe('累计新商品')
    expect(summary.stats.find(s => s.key === 'seen')?.value).toBe(1)
  })

  it('tab：优惠券来源显示「优惠券」徽标与券 ID 副标题', () => {
    const state: TabTaskState = {
      tab: { id: '281914', name: '夏季券' },
      config: {
        source: 'coupon',
        couponId: '281914',
        interval: 60,
        duration: 3600,
      },
      checkCount: 3,
      detectedCount: 1,
      currentTotal: 40,
      seenProducts: [
        {
          productId: 'a',
          productName: 'A',
          price: 0,
          inStock: false,
          firstSeenAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      events: [],
    }
    const summary = tabDefinition.project(base({ kind: 'tab', state }))
    expect(summary.target.subtitle).toContain('优惠券 ID：281914')
    expect(summary.badges.some(b => b.text === '优惠券')).toBe(true)
    expect((summary.config as { couponId?: string }).couponId).toBe('281914')
  })

  it('tab：专题来源显示「专题」徽标与专题 ID 副标题', () => {
    const state: TabTaskState = {
      tab: { id: '622089', name: '超低价专区' },
      config: {
        source: 'special',
        specialId: '622089',
        interval: 60,
        duration: 3600,
        sort: 5,
      },
      checkCount: 0,
      detectedCount: 0,
      currentTotal: 40,
      seenProducts: [],
      events: [],
    }
    const summary = tabDefinition.project(base({ kind: 'tab', state }))
    expect(summary.target.subtitle).toContain('专题 ID：622089')
    expect(summary.badges.some(b => b.text === '专题')).toBe(true)
    expect((summary.config as { specialId?: string }).specialId).toBe('622089')
  })

  it('tab：拉黑店铺后统计数与「累计商品」口径一致', () => {
    blacklist.ids = ['s1']
    const seen = (productId: string, supplyId?: string) => ({
      productId,
      productName: productId.toUpperCase(),
      price: 1,
      firstSeenAt: '2026-01-01T00:00:00.000Z',
      ...(supplyId ? { supplyId } : {}),
    })
    const state: TabTaskState = {
      tab: { id: '146453', name: '女装' },
      config: { interval: 300, duration: 10800 },
      checkCount: 1,
      detectedCount: 0,
      currentTotal: 10,
      seenProducts: [seen('a', 's1'), seen('b', 's2'), seen('c')],
      events: [],
    }

    const summary = tabDefinition.project(base({ kind: 'tab', state }))
    // s1 被拉黑 → 只剩 b、c；没有 supplyId 的老记录无法判定，保留
    expect(summary.stats.find(s => s.key === 'seen')?.value).toBe(2)
  })

  it('renew：账号目标与续期事件', () => {
    const state: RenewTaskState = {
      account: { id: 'acc1', phone: '166****', title: '主号' },
      source: 'auto',
      config: { duration: 43200 },
      checkCount: 2,
      scannedCount: 3,
      renewedCount: 1,
      skippedCount: 1,
      finishedCount: 0,
      events: [
        { id: 'e1', type: 'renew.succeeded', at: 1, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN2' },
      ],
    }
    const summary = renewDefinition.project(base({ kind: 'renew', state }))
    expect(summary.target).toMatchObject({ type: 'account', name: '主号', subtitle: '166****' })
    expect(summary.badges[0].text).toBe('自动创建')
    expect(summary.events[0].orderSn).toBe('SN2')
    // 老数据没有 waitPayCount 时展示 0 笔待付款
    expect(summary.stats.find(s => s.key === 'waitPay')).toMatchObject({ value: 0, tone: 'neutral' })
  })

  it('列表只返回最近 5 条事件，详情返回全部', () => {
    const events = Array.from({ length: 8 }, (_, i) => ({
      id: `e${i}`,
      type: 'price.changed' as const,
      at: i,
      title: `变化 ${i}`,
      tone: 'up' as const,
    }))
    const state: PriceTaskState = {
      product: { productId: '1' },
      config: { interval: 60, notifyOn: 'any', minPriceDelta: 0.01 },
      checkCount: 0,
      detectedCount: 0,
      events,
    }
    const record = base({ state })
    expect(priceDefinition.project(record).events).toHaveLength(5)
    expect(priceDefinition.project(record, { full: true }).events).toHaveLength(8)
  })

  it('renew：展示当前待付款订单数，有单时用提醒色', () => {
    const state: RenewTaskState = {
      account: { id: 'acc1', phone: '', title: '主号' },
      source: 'manual',
      config: { duration: 43200 },
      checkCount: 1,
      scannedCount: 3,
      waitPayCount: 3,
      renewedCount: 0,
      skippedCount: 0,
      finishedCount: 0,
      events: [],
    }
    const summary = renewDefinition.project(base({ kind: 'renew', state }))
    expect(summary.stats.find(s => s.key === 'waitPay')).toMatchObject({ value: 3, tone: 'warning' })
  })

  it('续期记录逐条保留：同一订单多次续期不会被合并', () => {
    const state: RenewTaskState = {
      account: { id: 'acc1', phone: '166****', title: '主号' },
      source: 'manual',
      config: { duration: 43200 },
      checkCount: 6,
      scannedCount: 3,
      renewedCount: 6,
      skippedCount: 0,
      finishedCount: 0,
      events: [
        { id: 'a1', type: 'renew.succeeded', at: 300, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN1' },
        { id: 'a2', type: 'renew.succeeded', at: 240, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN1' },
        { id: 'b1', type: 'renew.succeeded', at: 180, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN2' },
        { id: 'b2', type: 'renew.succeeded', at: 120, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN2' },
        { id: 'c1', type: 'renew.succeeded', at: 60, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN3' },
        { id: 'c2', type: 'renew.succeeded', at: 30, title: '已刷新支付有效期', tone: 'success', orderSn: 'SN3' },
      ],
    }
    const summary = renewDefinition.project(base({ kind: 'renew', state }), { full: true })
    expect(summary.events).toHaveLength(6)
    expect(summary.events.map(e => e.orderSn)).toEqual(['SN1', 'SN1', 'SN2', 'SN2', 'SN3', 'SN3'])
  })
})
