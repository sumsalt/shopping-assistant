import { describe, expect, it } from 'vitest'
import type { OrderListItem } from './types'
import { buildOrderPriceMonitorDrafts } from './order-price-monitor'

const order = (
  orderSn: string,
  items: Array<Partial<OrderListItem['items'][number]>>,
  extra: Partial<OrderListItem> = {}
): OrderListItem => ({
  orderSn,
  status: 'wait_pay',
  statusName: '待付款',
  addTime: '2026-12-26 08:00:00',
  totalNum: 1,
  payTool: '4',
  message: '',
  items: items.map(item => ({
    goodsId: '1001',
    goodsNo: 'G1001',
    goodsName: '商品 A',
    goodsImage: 'https://img/a.jpg',
    specText: '黑色|M ×1',
    specKeys: ['黑色|M'],
    price: 10,
    num: 1,
    goodsStatus: '1',
    ...item,
  })),
  ...extra,
})

describe('buildOrderPriceMonitorDrafts', () => {
  it('每个商品生成一条草稿，目标价取订单单价、件数取订单件数', () => {
    const result = buildOrderPriceMonitorDrafts([
      order('SN1', [
        { goodsId: '1001', price: 12.5, num: 2, specText: '黑色|M ×2' },
        { goodsId: '1002', goodsName: '商品 B', price: 8.8, num: 1 },
      ]),
    ])

    expect(result.skipped).toBe(0)
    expect(result.drafts).toEqual([
      {
        productId: '1001',
        productName: '商品 A',
        productImage: 'https://img/a.jpg',
        productNo: 'G1001',
        targetPrice: 12.5,
        num: 2,
        orderSns: ['SN1'],
        specs: ['黑色|M'],
      },
      {
        productId: '1002',
        productName: '商品 B',
        productImage: 'https://img/a.jpg',
        productNo: 'G1001',
        targetPrice: 8.8,
        num: 1,
        orderSns: ['SN1'],
        specs: ['黑色|M'],
      },
    ])
  })

  it('同一商品出现在多笔订单时合并：取最低目标价并累计件数', () => {
    const result = buildOrderPriceMonitorDrafts([
      order('SN1', [{ goodsId: '1001', price: 20, num: 2, specText: '黑色|M ×2' }]),
      order('SN2', [{ goodsId: '1001', price: 15.5, num: 3, specText: '白色|L ×3' }]),
    ])

    expect(result.drafts).toHaveLength(1)
    expect(result.drafts[0]).toMatchObject({
      productId: '1001',
      targetPrice: 15.5,
      num: 5,
      orderSns: ['SN1', 'SN2'],
      specs: ['黑色|M', '白色|L'],
    })
  })

  it('跳过缺少商品 ID 或单价的条目，并累计件数上限 99', () => {
    const result = buildOrderPriceMonitorDrafts([
      order('SN1', [
        { goodsId: '', price: 10 },
        { goodsId: '1002', price: 0 },
        { goodsId: '1003', price: 5, num: 60 },
        { goodsId: '1003', price: 4, num: 60 },
      ]),
    ])

    expect(result.skipped).toBe(2)
    expect(result.drafts).toHaveLength(1)
    expect(result.drafts[0]).toMatchObject({ productId: '1003', targetPrice: 4, num: 99 })
  })
})
