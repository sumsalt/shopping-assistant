/**
 * Tab 折扣自动下单：纯逻辑单测
 *
 * 覆盖折扣口径、阈值解析、候选商品筛选（售罄 / 已下单 / 页内去重 / 阈值边界）。
 */
import { describe, expect, it } from 'vitest'
import type { CollectionStockResult } from '@core'
import {
  DEFAULT_AUTO_ORDER_DISCOUNT,
  discountOfItem,
  parseAutoOrderDiscount,
  pickDiscountAutoOrderItems,
} from './tab-auto-order'

const item = (over: Partial<CollectionStockResult> & { productId: string }): CollectionStockResult =>
  ({
    platform: 'yishou',
    productName: `商品${over.productId}`,
    brandName: '',
    productNo: '',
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

describe('parseAutoOrderDiscount', () => {
  it('未传 / 空串回落默认 1.1 折', () => {
    expect(parseAutoOrderDiscount(undefined)).toBe(DEFAULT_AUTO_ORDER_DISCOUNT)
    expect(parseAutoOrderDiscount(DEFAULT_AUTO_ORDER_DISCOUNT)).toBe(1.1)
    expect(parseAutoOrderDiscount('')).toBe(1.1)
    expect(parseAutoOrderDiscount(null)).toBe(1.1)
  })

  it('合法值保留两位小数', () => {
    expect(parseAutoOrderDiscount(2)).toBe(2)
    expect(parseAutoOrderDiscount('0.5')).toBe(0.5)
    expect(parseAutoOrderDiscount(1.234)).toBe(1.23)
    expect(parseAutoOrderDiscount(10)).toBe(10)
  })

  it('非法值返回 null', () => {
    expect(parseAutoOrderDiscount(0)).toBeNull()
    expect(parseAutoOrderDiscount(-1)).toBeNull()
    expect(parseAutoOrderDiscount(10.1)).toBeNull()
    expect(parseAutoOrderDiscount('abc')).toBeNull()
  })
})

describe('discountOfItem', () => {
  it('折扣 = 拿货价 ÷ 原价 × 10，不四舍五入', () => {
    expect(discountOfItem({ price: 10, originalPrice: 100 })).toBe(1)
    // 1.12 折不应被舍入成 1.1 折
    expect(discountOfItem({ price: 11.2, originalPrice: 100 })).toBeCloseTo(1.12)
  })

  it('无原价 / 原价不高于现价 / 价格非法时返回 undefined', () => {
    expect(discountOfItem({ price: 10, originalPrice: undefined })).toBeUndefined()
    expect(discountOfItem({ price: 100, originalPrice: 100 })).toBeUndefined()
    expect(discountOfItem({ price: 120, originalPrice: 100 })).toBeUndefined()
    expect(discountOfItem({ price: 0, originalPrice: 100 })).toBeUndefined()
    expect(discountOfItem({ price: -1, originalPrice: 100 })).toBeUndefined()
  })
})

describe('pickDiscountAutoOrderItems', () => {
  const options = (orderedKeys: string[] = []) => ({
    maxDiscount: 1.1,
    orderedKeys: new Set(orderedKeys),
  })

  it('只挑折扣 ≤ 阈值且未下过单的商品', () => {
    const items = [
      item({ productId: 'a', productNo: 'A1', price: 10, originalPrice: 100 }), // 1 折
      item({ productId: 'b', productNo: 'B1', price: 12, originalPrice: 100 }), // 1.2 折
      item({ productId: 'c', productNo: 'C1', price: 11, originalPrice: 100 }), // 1.1 折（等于阈值）
      item({ productId: 'd', productNo: 'D1', price: 11.2, originalPrice: 100 }), // 1.12 折（不等于 1.1）
    ]
    const picked = pickDiscountAutoOrderItems(items, options())
    expect(picked.map(i => i.productId)).toEqual(['a', 'c'])
  })

  it('售罄商品（inStock=false）不参与（优惠券列表会返回售罄商品）', () => {
    const items = [item({ productId: 'a', productNo: 'A1', inStock: false })]
    expect(pickDiscountAutoOrderItems(items, options())).toEqual([])
  })

  it('任务内已下过单的商品不参与', () => {
    const items = [
      item({ productId: 'a', productNo: 'A1' }),
      item({ productId: 'new-id', productNo: 'A1' }),
    ]
    const picked = pickDiscountAutoOrderItems(items, options(['no:A1']))
    expect(picked).toEqual([])
  })

  it('同页重复商品按去重键只保留一个', () => {
    const items = [
      item({ productId: 'a', productNo: 'A1' }),
      item({ productId: 'a', productNo: 'A1' }),
    ]
    const picked = pickDiscountAutoOrderItems(items, options())
    expect(picked).toHaveLength(1)
  })

  it('无原价或原价不高于现价的商品不参与', () => {
    const items = [
      item({ productId: 'a', productNo: 'A1', originalPrice: undefined }),
      item({ productId: 'b', productNo: 'B1', price: 100, originalPrice: 100 }),
    ]
    expect(pickDiscountAutoOrderItems(items, options())).toEqual([])
  })
})
