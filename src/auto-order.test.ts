/**
 * 自动下单编排层：规格 → 地址 → 结算准备 → 建单
 *
 * 编排层只做业务决策，协议细节由适配器封装。这里用假的 prepareCheckout / createOrder
 * 覆盖：多规格合单、库存削减、残留检测、失败语义、支付方式回落、precheck 不建单。
 */

import { describe, expect, it, vi } from 'vitest'
import { StockCheckError, StockCheckErrorType } from './types'
import type { AutoOrderAdapter } from './auto-order'
import { DISCOUNT_RECHECK_COOLDOWN_MS, placeAutoOrder, precheckAutoOrder } from './auto-order'
import type {
  CheckoutReady,
  YishouAddress,
  YishouCreateOrderData,
  ProductSkuResult,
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

const skuResult = (saleStocks: number[]): ProductSkuResult => ({
  platform: 'yishou',
  productId: '338956151',
  productName: '测试商品',
  productNo: '1381301740',
  price: 53.81,
  productImage: '',
  productUrl: '',
  images: [],
  tags: [],
  props: [],
  coupons: [],
  couponsNew: [],
  inStock: true,
  stockMessage: '商品有货，可以购买',
  sales: 0,
  colors: ['蓝色', '黑色'],
  sizes: ['M', 'L'],
  skuList: saleStocks.map((sale, index) => ({
    skuId: `85000${index}`,
    color: index < 2 ? '蓝色' : '黑色',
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

/** 构造结算就绪结果；默认「结算认可 850001 一件」 */
const checkoutReady = (over: Partial<CheckoutReady> = {}): CheckoutReady => ({
  items: [{ sku: '850001', num: 1 }],
  num: 1,
  goodsAmount: 53.81,
  shippingFee: 6,
  payTools: ['1', '4'],
  address,
  protocol: { recIds: '1381301740' },
  ...over,
})

const createdOrder: YishouCreateOrderData = {
  orderSn: '12641415441626',
  payStatus: 'wait_pay',
  orderAmount: 59.81,
  payTool: '4',
}

/** 构造一个全成功路径的假适配器 */
const createAdapter = (overrides: Partial<AutoOrderAdapter> = {}): AutoOrderAdapter => ({
  getAddresses: vi.fn().mockResolvedValue([address]),
  getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 3])),
  prepareCheckout: vi.fn().mockResolvedValue(checkoutReady()),
  createOrder: vi.fn().mockResolvedValue(createdOrder),
  discardCheckout: vi.fn().mockResolvedValue(undefined),
  getOrderDetail: vi.fn().mockResolvedValue({ expireAt: 1794336279000, orderAmount: 59.81 }),
  ...overrides,
})

const params = {
  goodsId: '338956151',
  goodsNo: '1381301740',
  config: { enabled: true, num: 1 },
}

/** 取 prepareCheckout 的调用入参 */
const prepareArgs = (adapter: AutoOrderAdapter) =>
  (adapter.prepareCheckout as ReturnType<typeof vi.fn>).mock.calls[0][0]
/** 取 createOrder 的调用入参 (protocol, payTool) */
const createArgs = (adapter: AutoOrderAdapter) =>
  (adapter.createOrder as ReturnType<typeof vi.fn>).mock.calls[0]

describe('placeAutoOrder', () => {
  it('商品级停售时前置拦截，不进入加购建单', async () => {
    const stopped = { ...skuResult([0, 3]), inStock: false, stockMessage: '商品已停售' }
    const adapter = createAdapter({ getOrderProductSkus: vi.fn().mockResolvedValue(stopped) })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.message).toContain('停售')
    expect(adapter.prepareCheckout).not.toHaveBeenCalled()
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('商品级 inStock 缺失（旧适配器）时不拦截，兼容历史数据', async () => {
    const legacy = { ...skuResult([0, 3]) } as any
    delete legacy.inStock
    const adapter = createAdapter({ getOrderProductSkus: vi.fn().mockResolvedValue(legacy) })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(true)
  })

  it('挑第一个有货规格并建单成功', async () => {
    const adapter = createAdapter()
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(true)
    expect(result.orderSn).toBe('12641415441626')
    expect(result.orderAmount).toBe(59.81)
    expect(result.sku).toBe('850001')
    expect(result.skuLabel).toBe('蓝色 / L')
    expect(result.expireAt).toBe(1794336279000)

    // 编排层只把「买哪些规格、几件 + 地址」交给适配器，不碰 selected
    expect(prepareArgs(adapter)).toMatchObject({
      goodsId: '338956151',
      goodsNo: '1381301740',
      lines: [{ sku: '850001', num: 1 }],
      address,
    })
    // 建单用 prepareCheckout 返回的协议上下文，支付方式按结算结果回落
    expect(createArgs(adapter)[0]).toEqual(checkoutReady().protocol)
    expect(createArgs(adapter)[1]).toBe('4')
  })

  it('没有可售规格时不下单，标记为可重试', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 0])),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('sku')
    expect(result.retryable).toBe(true)
    expect(adapter.prepareCheckout).not.toHaveBeenCalled()
    // 先查规格再取地址：规格全无货时不该白白多打一次地址接口
    expect(adapter.getAddresses).not.toHaveBeenCalled()
  })

  it('结算时已无库存：放弃结算并标记可重试', async () => {
    const adapter = createAdapter({
      prepareCheckout: vi.fn().mockResolvedValue(checkoutReady({ items: [], num: 0 })),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.retryable).toBe(true)
    expect(adapter.discardCheckout).toHaveBeenCalledWith(checkoutReady({ items: [], num: 0 }).protocol)
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('建单请求超时：标记结果未知，不能自动重试，也不清购物车', async () => {
    const adapter = createAdapter({
      createOrder: vi.fn().mockRejectedValue(
        new StockCheckError(StockCheckErrorType.NETWORK_ERROR, '请求超时（20000ms）')
      ),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('create')
    expect(result.uncertain).toBe(true)
    expect(result.retryable).toBeFalsy()
    expect(adapter.discardCheckout).not.toHaveBeenCalled()
  })

  it('建单返回 5xx：标记结果未知并放弃结算（一手会锁单）', async () => {
    const adapter = createAdapter({
      createOrder: vi.fn().mockRejectedValue(
        new StockCheckError(StockCheckErrorType.API_ERROR, 'HTTP 请求失败: 500 Internal Server Error')
      ),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('create')
    expect(result.uncertain).toBe(true)
    expect(result.message).toContain('锁单')
    expect(adapter.discardCheckout).toHaveBeenCalled()
  })

  it('建单时补贴优惠变动：按可重试处理，30 秒后重新结算', async () => {
    const adapter = createAdapter({
      createOrder: vi
        .fn()
        .mockRejectedValue(
          new StockCheckError(
            StockCheckErrorType.API_ERROR,
            '一手平台 API 错误: 有商品补贴发生优惠变动，订单优惠价格已重新计算'
          )
        ),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('create')
    expect(result.retryable).toBe(true)
    expect(result.cooldownMs).toBe(DISCOUNT_RECHECK_COOLDOWN_MS)
    // 结算上下文已失效，购物车必须清掉，下一轮重新加购结算
    expect(adapter.discardCheckout).toHaveBeenCalled()
  })

  it('建单参数错误：放弃结算，避免下一轮加购累加数量', async () => {
    const adapter = createAdapter({
      createOrder: vi.fn().mockRejectedValue(new StockCheckError(StockCheckErrorType.API_ERROR, '参数错误')),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.retryable).toBeFalsy()
    expect(adapter.discardCheckout).toHaveBeenCalled()
  })

  it('配置的支付方式不可用时回落到结算返回的可用方式', async () => {
    const adapter = createAdapter({
      prepareCheckout: vi.fn().mockResolvedValue(checkoutReady({ payTools: ['1'] })),
    })
    const result = await placeAutoOrder(adapter, {
      ...params,
      config: { enabled: true, num: 1, payTool: '4' },
    })

    expect(result.success).toBe(true)
    expect(createArgs(adapter)[1]).toBe('1')
  })

  it('建单不返回金额且详情查询失败时，用结算金额估算', async () => {
    const adapter = createAdapter({
      createOrder: vi.fn().mockResolvedValue({ orderSn: '12641415441626', payStatus: 'wait_pay' }),
      getOrderDetail: vi.fn().mockRejectedValue(new Error('boom')),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(true)
    expect(result.orderAmount).toBe(59.81) // 商品 53.81 + 运费 6.00
    expect(result.expireAt).toBeUndefined()
  })

  it('登录态失效：不可重试', async () => {
    const adapter = createAdapter({
      getAddresses: vi.fn().mockRejectedValue(
        new StockCheckError(StockCheckErrorType.AUTH_REQUIRED, '登录已失效')
      ),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('address')
    expect(result.retryable).toBeFalsy()
    expect(result.uncertain).toBeFalsy()
  })

  it('件数超上限时按 99 封顶，非法值按 1 处理', async () => {
    const adapter = createAdapter()
    const result = await placeAutoOrder(adapter, {
      ...params,
      config: { enabled: true, num: 9999 },
    })
    // num 被 normalizeNum 封顶到 99；循环分配把唯一有货规格（库存 3）吃满
    expect(result.requestedNum).toBe(99)
    expect(prepareArgs(adapter).lines).toEqual([{ sku: '850001', num: 3 }])

    // 非法值 0 回落到 1 件
    await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 0 } })
    expect((adapter.prepareCheckout as ReturnType<typeof vi.fn>).mock.calls[1][0].lines).toEqual([
      { sku: '850001', num: 1 },
    ])
  })

  it('库存不够时按实际可买数量下单', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 1])),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 5 } })

    expect(result.success).toBe(true)
    expect(prepareArgs(adapter).lines).toEqual([{ sku: '850001', num: 1 }])
    expect(result.num).toBe(1)
    expect(result.requestedNum).toBe(5)
    expect(result.numReduced).toBe(true)
    expect(result.message).toContain('实际可买 1 件')
  })

  it('两个规格各 1 件、要 2 件时合并成一单', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([1, 1])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850000', num: 1 }, { sku: '850001', num: 1 }], num: 2 })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 2 } })

    expect(result.success).toBe(true)
    expect(adapter.prepareCheckout).toHaveBeenCalledTimes(1)
    expect(prepareArgs(adapter).lines).toEqual([
      { sku: '850000', num: 1 },
      { sku: '850001', num: 1 },
    ])
    expect(result.num).toBe(2)
    expect(result.numReduced).toBe(false)
    expect(result.items).toEqual([
      { sku: '850000', skuLabel: '蓝色 / M', num: 1 },
      { sku: '850001', skuLabel: '蓝色 / L', num: 1 },
    ])
    expect(result.skuLabel).toBe('蓝色 / M、蓝色 / L')
  })

  it('要 5 件但 2 个规格时循环分配吃满 [3,2]，共 5 件', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([3, 4])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850000', num: 3 }, { sku: '850001', num: 2 }], num: 5 })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 5 } })

    expect(result.success).toBe(true)
    expect(prepareArgs(adapter).lines).toEqual([
      { sku: '850000', num: 3 },
      { sku: '850001', num: 2 },
    ])
    expect(result.num).toBe(5)
    expect(result.numReduced).toBe(false)
  })

  it('每个有货规格各 1 件，合计不超过 5 件', async () => {
    // 7 个都有货的规格，上限 5 → 只铺前 5 个规格、各 1 件
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([2, 3, 1, 1, 4, 2, 1])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({
          items: [
            { sku: '850000', num: 1 },
            { sku: '850001', num: 1 },
            { sku: '850002', num: 1 },
            { sku: '850003', num: 1 },
            { sku: '850004', num: 1 },
          ],
          num: 5,
        })
      ),
    })
    const result = await placeAutoOrder(adapter, {
      ...params,
      config: { enabled: true, num: 5 },
    })

    expect(result.success).toBe(true)
    // 每个规格只取 1 件（不会把第一个规格的 2/3 件一次买光）
    expect(prepareArgs(adapter).lines).toEqual([
      { sku: '850000', num: 1 },
      { sku: '850001', num: 1 },
      { sku: '850002', num: 1 },
      { sku: '850003', num: 1 },
      { sku: '850004', num: 1 },
    ])
    expect(result.num).toBe(5)
    expect(result.items?.every(item => item.num === 1)).toBe(true)
  })

  it('总库存不足上限时循环分配买满所有有货库存', async () => {
    // [1,0,2] 要 5 件 → 循环分配 850000×1、850002×2，共 3 件（全部有货库存）
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([1, 0, 2])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({
          items: [
            { sku: '850000', num: 1 },
            { sku: '850002', num: 2 },
          ],
          num: 3,
        })
      ),
    })
    const result = await placeAutoOrder(adapter, {
      ...params,
      config: { enabled: true, num: 5 },
    })

    expect(result.success).toBe(true)
    expect(prepareArgs(adapter).lines).toEqual([
      { sku: '850000', num: 1 },
      { sku: '850002', num: 2 },
    ])
    expect(result.num).toBe(3)
    expect(result.numReduced).toBe(true)
  })

  it('结算时某个规格卖完，只下剩下的规格', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([1, 1])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850001', num: 1 }], num: 1 })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 2 } })

    expect(result.success).toBe(true)
    expect(result.num).toBe(1)
    expect(result.numReduced).toBe(true)
    expect(result.items).toEqual([{ sku: '850001', skuLabel: '蓝色 / L', num: 1 }])
  })

  it('结算出现本次没加购的规格时放弃结算重试，避免买错规格', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 1])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850002', num: 1 }] })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 1 } })

    expect(result.success).toBe(false)
    expect(result.retryable).toBe(true)
    expect(result.message).toContain('残留')
    expect(adapter.discardCheckout).toHaveBeenCalled()
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('指定多个规格时只在其中挑选有货的', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 0, 2])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850002', num: 1 }] })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, skus: ['850001', '850002'] })

    expect(result.success).toBe(true)
    expect(result.sku).toBe('850002')
    expect(prepareArgs(adapter).lines).toEqual([{ sku: '850002', num: 1 }])
  })

  it('指定规格都没货时不做回退，标记为可重试', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([2, 0])),
    })
    const result = await placeAutoOrder(adapter, { ...params, skus: ['850001'] })

    expect(result.success).toBe(false)
    expect(result.stage).toBe('sku')
    expect(result.retryable).toBe(true)
    expect(result.message).toContain('所选规格')
    expect(adapter.prepareCheckout).not.toHaveBeenCalled()
  })

  it('结算时商品刚被下架（E011）：归为可重试，交给上层下一轮再抢', async () => {
    const adapter = createAdapter({
      prepareCheckout: vi.fn().mockRejectedValue(
        new StockCheckError(
          StockCheckErrorType.API_ERROR,
          '一手平台 API 错误: 部分商品原价278.98! 秋上新夹克 特2525# zx已下架，请返回进货车重新选择结算商品[E011]'
        )
      ),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.retryable).toBe(true)
    expect(result.message).toContain('E011')
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('购物车有残留导致结算件数变多时放弃并重试，避免多买', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 3])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850001', num: 6 }], num: 6 })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 3 } })

    expect(result.success).toBe(false)
    expect(result.retryable).toBe(true)
    expect(result.message).toContain('残留')
    expect(adapter.discardCheckout).toHaveBeenCalled()
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('指定地址不存在时回退到列表第一个地址，照常下单', async () => {
    const adapter = createAdapter()
    const result = await placeAutoOrder(adapter, {
      ...params,
      config: { enabled: true, addressId: 'not-exist' },
    })

    expect(result.success).toBe(true)
    expect(adapter.getAddresses).toHaveBeenCalled()
    // 回退用了第一个地址（默认地址），而不是报错中断
    expect(prepareArgs(adapter).address).toEqual(address)
    expect(adapter.createOrder).toHaveBeenCalled()
  })

  it('账号完全没有收货地址时仍在 address 阶段失败', async () => {
    const adapter = createAdapter({ getAddresses: vi.fn().mockResolvedValue([]) })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.stage).toBe('address')
    expect(result.message).toContain('没有收货地址')
    expect(adapter.prepareCheckout).not.toHaveBeenCalled()
  })

  it('prepareCheckout 抛「没货」类错误时标记可重试', async () => {
    const adapter = createAdapter({
      prepareCheckout: vi.fn().mockRejectedValue(new Error('购物车里找不到本次加购的规格（可能已被抢完）')),
    })
    const result = await placeAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.retryable).toBe(true)
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })
})

describe('precheckAutoOrder', () => {
  it('走完结算准备后放弃结算，不建单', async () => {
    const adapter = createAdapter()
    const result = await precheckAutoOrder(adapter, params)

    expect(result.success).toBe(true)
    expect(result.goodsAmount).toBe(53.81)
    expect(result.shippingFee).toBe(6)
    expect(result.skuLabel).toBe('蓝色 / L')
    expect(adapter.discardCheckout).toHaveBeenCalled()
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })

  it('显示合并后的每个规格与件数', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([1, 1])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({
          items: [{ sku: '850000', num: 1 }, { sku: '850001', num: 1 }],
          num: 2,
        })
      ),
    })
    const result = await precheckAutoOrder(adapter, { ...params, config: { enabled: true, num: 5 } })

    expect(result.success).toBe(true)
    expect(result.num).toBe(2)
    expect(result.items).toHaveLength(2)
    expect(result.message).toContain('蓝色 / M × 1')
    expect(result.message).toContain('蓝色 / L × 1')
  })

  it('无货时返回可重试原因', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([0, 0])),
    })
    const result = await precheckAutoOrder(adapter, params)

    expect(result.success).toBe(false)
    expect(result.retryable).toBe(true)
    expect(adapter.createOrder).not.toHaveBeenCalled()
  })
})

describe('件数分配：SKU 循环分配（自动 / 手动统一口径）', () => {
  it('库存 [3,3,3]、要 5 件 → 循环分配 [2,2,1]', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([3, 3, 3])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({
          items: [
            { sku: '850000', num: 2 },
            { sku: '850001', num: 2 },
            { sku: '850002', num: 1 },
          ],
          num: 5,
        })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 5 } })

    expect(result.success).toBe(true)
    expect(prepareArgs(adapter).lines).toEqual([
      { sku: '850000', num: 2 },
      { sku: '850001', num: 2 },
      { sku: '850002', num: 1 },
    ])
    expect(result.num).toBe(5)
    expect(result.numReduced).toBe(false)
  })

  it('库存 [2,1,1]、要 5 件 → 买满全部库存 [2,1,1]', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([2, 1, 1])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({
          items: [
            { sku: '850000', num: 2 },
            { sku: '850001', num: 1 },
            { sku: '850002', num: 1 },
          ],
          num: 4,
        })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 5 } })

    expect(result.success).toBe(true)
    expect(prepareArgs(adapter).lines).toEqual([
      { sku: '850000', num: 2 },
      { sku: '850001', num: 1 },
      { sku: '850002', num: 1 },
    ])
    expect(result.num).toBe(4)
    expect(result.numReduced).toBe(true)
  })

  it('单规格库存充足时一单按库存吃满', async () => {
    const adapter = createAdapter({
      getOrderProductSkus: vi.fn().mockResolvedValue(skuResult([5])),
      prepareCheckout: vi.fn().mockResolvedValue(
        checkoutReady({ items: [{ sku: '850000', num: 5 }], num: 5 })
      ),
    })
    const result = await placeAutoOrder(adapter, { ...params, config: { enabled: true, num: 5 } })

    expect(result.success).toBe(true)
    expect(prepareArgs(adapter).lines).toEqual([{ sku: '850000', num: 5 }])
    expect(result.num).toBe(5)
    expect(result.numReduced).toBe(false)
  })
})
