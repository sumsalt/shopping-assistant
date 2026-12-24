/**
 * 批量折扣自动下单编排层单测
 *
 * 覆盖：多商品合并成一单、每商品固定 5 件（多规格轮询分配）、
 * 无货/无规格商品跳过、结算忽略部分商品、失败语义（可重试 / 结果未知）。
 */
import { describe, expect, it, vi } from 'vitest'
import { StockCheckError, StockCheckErrorType } from './types'
import type { BatchAutoOrderAdapter } from './auto-order'
import { BATCH_AUTO_ORDER_NUM, placeBatchAutoOrder } from './auto-order'
import type {
  CheckoutReady,
  ProductSkuResult,
  YishouAddress,
  YishouCreateOrderData,
} from './types'

const address: YishouAddress = {
  addressId: '9706970',
  consignee: '张三',
  province: '31',
  city: '386',
  district: '3265',
  address: '某某路 1 号',
  mobile: '13800000000',
  area: '浙江省 金华市 东阳市',
}

const skuResult = (
  productId: string,
  saleStocks: number[],
  inStock = true
): ProductSkuResult => ({
  platform: 'yishou',
  productId,
  productName: `商品${productId}`,
  productNo: `NO-${productId}`,
  price: 10,
  productImage: '',
  productUrl: '',
  images: [],
  tags: [],
  props: [],
  coupons: [],
  couponsNew: [],
  inStock,
  stockMessage: inStock ? '商品有货，可以购买' : '商品已停售',
  sales: 0,
  colors: ['蓝色', '黑色'],
  sizes: ['M', 'L'],
  skuList: saleStocks.map((sale, index) => ({
    skuId: `${productId}-sku${index}`,
    color: index % 2 === 0 ? '蓝色' : '黑色',
    colorId: '1',
    size: index % 2 === 0 ? 'M' : 'L',
    stock: sale,
    saleStock: sale,
    inStock: sale > 0,
    colorImage: '',
  })),
  inStockSkuCount: saleStocks.filter(n => n > 0).length,
  totalSkuCount: saleStocks.length,
  restrictionNumber: -1,
})

const createdOrder: YishouCreateOrderData = {
  orderSn: '12641415441626',
  payStatus: 'wait_pay',
  orderAmount: 159.8,
  payTool: '4',
}

const checkoutReady = (over: Partial<CheckoutReady> = {}): CheckoutReady => ({
  items: [{ sku: 'a-sku0', num: 3 }],
  num: 10,
  goodsAmount: 150,
  shippingFee: 9.8,
  payTools: ['1', '4'],
  address,
  protocol: { recIds: 'rec-a,rec-b' },
  settledGoods: ['a', 'b'],
  ...over,
})

const createAdapter = (overrides: Partial<BatchAutoOrderAdapter> = {}): BatchAutoOrderAdapter => ({
  getAddresses: vi.fn().mockResolvedValue([address]),
  getOrderProductSkus: vi.fn(async (productId: string) => {
    if (productId === 'a') return skuResult('a', [3, 2, 0])
    return skuResult('b', [10])
  }),
  prepareCheckout: vi.fn(),
  prepareBatchCheckout: vi.fn().mockResolvedValue(checkoutReady()),
  createOrder: vi.fn().mockResolvedValue(createdOrder),
  discardCheckout: vi.fn().mockResolvedValue(undefined),
  getOrderDetail: vi.fn().mockResolvedValue({ expireAt: 1794336279000, orderAmount: 159.8 }),
  ...overrides,
})

const params = {
  goods: [
    { goodsId: 'a', goodsNo: 'NO-a' },
    { goodsId: 'b', goodsNo: 'NO-b' },
  ],
}

/** 取 prepareBatchCheckout 的入参 */
const prepareArgs = (adapter: BatchAutoOrderAdapter) =>
  (adapter.prepareBatchCheckout as ReturnType<typeof vi.fn>).mock.calls[0]

describe('placeBatchAutoOrder', () => {
  it('多个商品合并成一单，每个商品固定分配 5 件（多规格轮询分配）', async () => {
    const adapter = createAdapter()

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(true)
    expect(result.orderSn).toBe(createdOrder.orderSn)
    expect(result.orderedGoods?.map(item => item.goodsId)).toEqual(['a', 'b'])
    expect(adapter.prepareBatchCheckout).toHaveBeenCalledTimes(1)
    expect(adapter.createOrder).toHaveBeenCalledTimes(1)

    const [entries, pickedAddress] = prepareArgs(adapter)
    expect(pickedAddress).toEqual(address)
    expect(entries).toHaveLength(2)
    // a：库存 [3,2,0] 按轮询分配 5 件 → 3 + 2
    expect(entries[0]).toEqual({
      goodsId: 'a',
      goodsNo: 'NO-a',
      lines: [
        { sku: 'a-sku0', num: 3 },
        { sku: 'a-sku1', num: 2 },
      ],
    })
    // b：库存 10 → 5 件
    expect(entries[1].lines).toEqual([{ sku: 'b-sku0', num: BATCH_AUTO_ORDER_NUM }])

    const [protocol, payTool] = (adapter.createOrder as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(protocol).toEqual({ recIds: 'rec-a,rec-b' })
    expect(payTool).toBe('4')
  })

  it('单个商品停售 / 无规格时跳过，其余商品照常合并下单', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn(async (productId: string) => {
        if (productId === 'a') return skuResult('a', [3, 2])
        if (productId === 'b') return skuResult('b', [0, 0])
        return skuResult(productId, [1], false)
      }),
    })

    const result = await placeBatchAutoOrder(adapter, {
      goods: [
        { goodsId: 'a', goodsNo: 'NO-a' },
        { goodsId: 'b', goodsNo: 'NO-b' },
        { goodsId: 'c', goodsNo: 'NO-c' },
      ],
    })

    expect(result.success).toBe(true)
    expect(result.orderedGoods?.map(item => item.goodsId)).toEqual(['a'])
    expect(result.skipped?.map(item => item.goodsId)).toEqual(['b', 'c'])
    const [entries] = prepareArgs(adapter)
    expect(entries.map((entry: { goodsId: string }) => entry.goodsId)).toEqual(['a'])
  })

  it('全部商品都无规格时不下单，返回可重试失败', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn(async (productId: string) => skuResult(productId, [0])),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('sku')
    expect(result.retryable).toBe(true)
    expect(adapter.prepareBatchCheckout).not.toHaveBeenCalled()
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('结算只认可部分商品时，orderedGoods 只记录实际进入订单的商品', async () => {
    const adapter = createAdapter({
      prepareBatchCheckout: vi
        .fn()
        .mockResolvedValue(checkoutReady({ settledGoods: ['a'] })),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(true)
    expect(result.orderedGoods?.map(item => item.goodsId)).toEqual(['a'])
  })

  it('结算结果为空时放弃结算并返回可重试失败', async () => {
    const adapter = createAdapter({
      prepareBatchCheckout: vi
        .fn()
        .mockResolvedValue(checkoutReady({ items: [], num: 0 })),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('confirm')
    expect(result.retryable).toBe(true)
    expect(adapter.discardCheckout).toHaveBeenCalledTimes(1)
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('结算阶段售罄属于可重试失败', async () => {
    const adapter = createAdapter({
      prepareBatchCheckout: vi
        .fn()
        .mockRejectedValue(
          new StockCheckError(StockCheckErrorType.API_ERROR, '本批商品均无法加入购物车（可能已售罄或规格失效）')
        ),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('confirm')
    expect(result.retryable).toBe(true)
    expect(result.uncertain).toBeUndefined()
  })

  it('建单请求超时：结果未知，不清购物车、不自动重试', async () => {
    const adapter = createAdapter({
      createOrder: vi.fn().mockRejectedValue(new Error('timeout of 20000ms exceeded')),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('create')
    expect(result.uncertain).toBe(true)
    expect(result.retryable).toBeUndefined()
    // 结果未知时不动购物车，避免干扰可能已经存在的订单
    expect(adapter.discardCheckout).not.toHaveBeenCalled()
  })

  it('建单普通失败：清掉本批购物车，不可重试', async () => {
    const adapter = createAdapter({
      createOrder: vi.fn().mockRejectedValue(new Error('收货地址不可用')),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('create')
    expect(result.retryable).toBeUndefined()
    expect(result.uncertain).toBeUndefined()
    expect(adapter.discardCheckout).toHaveBeenCalledTimes(1)
  })

  it('缺少地址时直接失败，不进入结算', async () => {
    const adapter = createAdapter({
      getAddresses: vi.fn().mockResolvedValue([]),
    })

    const result = await placeBatchAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('address')
    expect(adapter.prepareBatchCheckout).not.toHaveBeenCalled()
  })

  it('重复商品按 goodsId 去重', async () => {
    const adapter = createAdapter()

    await placeBatchAutoOrder(adapter, {
      goods: [
        { goodsId: 'a', goodsNo: 'NO-a' },
        { goodsId: 'a', goodsNo: 'NO-a' },
      ],
    })

    expect(adapter.getOrderProductSkus).toHaveBeenCalledTimes(1)
    const [entries] = prepareArgs(adapter)
    expect(entries).toHaveLength(1)
  })
})
