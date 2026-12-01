import { describe, expect, it } from 'vitest'
import { buildVarianceSample } from './stock'
import type { StockTaskState } from './state'
import type { AutoOrderResult, CollectionStockResult } from '@core'

/**
 * 库存口径不一致的采样结构
 *
 * 现场数据要能回答两个问题：收藏夹侧当时是哪几个状态位判的有货、
 * 详情侧每个规格的总库存/可售库存各是多少。字段缺一个就没法复盘，
 * 所以这里对外层结构做一次固定。
 */

const state = {
  product: { productId: '1', productName: '商品A' },
} as unknown as StockTaskState

const item: CollectionStockResult = {
  platform: 'yishou',
  productId: '1',
  productName: '商品A',
  brandName: '品牌',
  productNo: 'N1',
  inStock: true,
  price: 88,
  productUrl: '',
  productImage: '',
  marketName: '',
  salesOf7: 0,
  message: '商品有货，可以购买',
  collectId: '9001',
  flags: { is_stockout: '0', is_on_sale: '1', goods_status: '1', is_replenish: '2' },
}

const failure: AutoOrderResult = {
  success: false,
  stage: 'sku',
  retryable: true,
  message: '该商品当前没有可售规格',
  skuSnapshot: {
    flags: { is_stockout: '0', is_on_sale: '1', goods_status: '1', goods_in_stock: '1' },
    inStock: true,
    stockMessage: '商品有货，可以购买',
    restrictionNumber: -1,
    skuList: [
      { skuId: 's1', color: '蓝色', colorId: '1', size: 'M', stock: 0, saleStock: 0, inStock: false, colorImage: '' },
      { skuId: 's2', color: '蓝色', colorId: '1', size: 'L', stock: 2, saleStock: 0, inStock: false, colorImage: '' },
    ],
  },
}

describe('buildVarianceSample', () => {
  it('保留收藏夹与详情的商品级状态位', () => {
    const sample = buildVarianceSample(state, item, failure)

    expect(sample.collection.flags).toEqual(item.flags)
    expect(sample.collection.message).toBe('商品有货，可以购买')
    expect(sample.collection.collectId).toBe('9001')
    expect(sample.goods.flags?.goods_in_stock).toBe('1')
    expect(sample.goods.inStock).toBe(true)
    expect(sample.stage).toBe('sku')
  })

  it('汇总规格两级库存：总库存 2、可售合计 0、可下单 0 个', () => {
    const sample = buildVarianceSample(state, item, failure)

    expect(sample.goods.skuTotal).toBe(2)
    expect(sample.goods.skuInStock).toBe(0)
    expect(sample.goods.stockSum).toBe(2)
    expect(sample.goods.saleStockSum).toBe(0)
    expect(sample.goods.skus[1]).toMatchObject({ skuId: 's2', stock: 2, saleStock: 0 })
  })

  it('详情没返回快照时降级成空值，不抛错', () => {
    const sample = buildVarianceSample(state, item, {
      success: false,
      stage: 'sku',
      message: '商品当前不可下单',
    })

    expect(sample.goods.skuTotal).toBe(0)
    expect(sample.goods.saleStockSum).toBe(0)
    expect(sample.goods.flags).toEqual({})
    expect(sample.goods.stockMessage).toBe('')
  })
})
