/**
 * 合并订单编排层测试
 *
 * 锁定三条关键行为：
 *   1. 成功链路：逐笔 edit → 汇总 goods_no → 结算 → 建单，回传新订单号
 *   2. edit 单笔失败跳过、用剩余订单继续合并（服务端 confirm/create 会忽略缺货商品）
 *   3. 入参校验：少于两笔 / 重复 SN 去重
 */

import { describe, expect, it, vi } from 'vitest'
import { mergeOrders, type MergeOrderAdapter } from './merge-order'
import type { CheckoutReady, YishouAddress, YishouCreateOrderData } from './types'

const address: YishouAddress = {
  addressId: '9739949', consignee: '王洪星', province: '31', city: '386',
  district: '3265', address: '画水镇许宅', mobile: '13858967456', area: '浙江省 金华市 东阳市',
}

const ready: CheckoutReady = {
  items: [
    { sku: '84918370', num: 1 },
    { sku: '84224725', num: 1 },
  ],
  num: 2,
  goodsAmount: 300.19,
  shippingFee: 6,
  payTools: ['1', '4'],
  address,
  protocol: { fake: true },
}

const created: YishouCreateOrderData = {
  orderSn: '12642716187445',
  payStatus: 'wait_pay',
  orderAmount: 306.19,
  payTool: '4',
}

const makeAdapter = (overrides: Partial<MergeOrderAdapter> = {}): MergeOrderAdapter => ({
  getAddresses: vi.fn().mockResolvedValue([address]),
  editPendingOrderGoods: vi.fn().mockImplementation(async (sn: string) =>
    sn === 'A' ? ['1380503459'] : ['1375202425']
  ),
  prepareMergedCheckout: vi.fn().mockResolvedValue(ready),
  createMergedOrder: vi.fn().mockResolvedValue(created),
  getOrderDetail: vi.fn().mockResolvedValue({ expireAt: 1795532400000 }),
  ...overrides,
})

describe('mergeOrders 合并订单编排', () => {
  it('成功：逐笔 edit → 汇总 goods_no → 结算 → 建单', async () => {
    const adapter = makeAdapter()
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'], payTool: '4' })

    expect(result.success).toBe(true)
    expect(result.orderSn).toBe('12642716187445')
    expect(result.orderAmount).toBe(306.19)
    expect(result.mergedCount).toBe(2)
    expect(result.goodsCount).toBe(2)
    expect(result.editedSns).toEqual(['A', 'B'])
    expect(result.skippedSns).toEqual([])
    expect(adapter.editPendingOrderGoods).toHaveBeenCalledTimes(2)
    expect(adapter.prepareMergedCheckout).toHaveBeenCalledWith(
      ['1380503459', '1375202425'],
      address
    )
    expect(adapter.createMergedOrder).toHaveBeenCalledWith(ready.protocol, '4')
  })

  it('单笔 edit 失败跳过：用剩余订单继续合并，回传跳过的订单号', async () => {
    const adapter = makeAdapter({
      editPendingOrderGoods: vi.fn().mockImplementation(async (sn: string) => {
        if (sn === 'B') throw new Error('订单已关闭')
        return sn === 'A' ? ['1380503459'] : ['1375202425']
      }),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B', 'C'] })

    expect(result.success).toBe(true)
    expect(result.orderSn).toBe('12642716187445')
    // 只有成功 edit 的 A、C 参与合并，B 被跳过
    expect(result.editedSns).toEqual(['A', 'C'])
    expect(result.skippedSns).toEqual(['B'])
    expect(result.mergedCount).toBe(2)
    expect(result.message).toContain('B')
    expect(result.message).toContain('跳过')
    // 三笔都尝试过 edit，但只用成功的商品结算
    expect(adapter.editPendingOrderGoods).toHaveBeenCalledTimes(3)
    expect(adapter.prepareMergedCheckout).toHaveBeenCalledWith(
      ['1380503459', '1375202425'],
      address
    )
    expect(adapter.createMergedOrder).toHaveBeenCalled()
  })

  it('全部 edit 失败：整体失败，不进入结算/建单', async () => {
    const adapter = makeAdapter({
      editPendingOrderGoods: vi.fn().mockRejectedValue(new Error('订单已关闭')),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(false)
    expect(result.stage).toBe('edit')
    expect(result.editedSns).toEqual([])
    expect(result.skippedSns).toEqual(['A', 'B'])
    expect(result.message).toContain('全部')
    expect(adapter.prepareMergedCheckout).not.toHaveBeenCalled()
    expect(adapter.createMergedOrder).not.toHaveBeenCalled()
  })

  it('只剩一笔 edit 成功也允许合并（跳过另一笔）', async () => {
    const adapter = makeAdapter({
      editPendingOrderGoods: vi.fn().mockImplementation(async (sn: string) => {
        if (sn === 'B') throw new Error('订单已关闭')
        return ['1380503459']
      }),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(true)
    expect(result.editedSns).toEqual(['A'])
    expect(result.skippedSns).toEqual(['B'])
    expect(result.mergedCount).toBe(1)
    expect(adapter.prepareMergedCheckout).toHaveBeenCalledWith(['1380503459'], address)
  })

  it('结算失败：如实返回阶段，已关闭订单号保留', async () => {
    const adapter = makeAdapter({
      prepareMergedCheckout: vi.fn().mockRejectedValue(new Error('购物车缺货')),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(false)
    expect(result.stage).toBe('checkout')
    expect(result.editedSns).toEqual(['A', 'B'])
    expect(adapter.createMergedOrder).not.toHaveBeenCalled()
  })

  it('支付方式：结算不支持时回落到微信(4)', async () => {
    const adapter = makeAdapter({
      prepareMergedCheckout: vi.fn().mockResolvedValue({ ...ready, payTools: ['4'] }),
    })
    await mergeOrders(adapter, { orderSns: ['A', 'B'], payTool: '1' })
    expect(adapter.createMergedOrder).toHaveBeenCalledWith(ready.protocol, '4')
  })

  it('少于两笔 / 全部重复 → 校验失败，不碰 edit', async () => {
    const adapter = makeAdapter()

    const one = await mergeOrders(adapter, { orderSns: ['A'] })
    expect(one.success).toBe(false)
    expect(one.stage).toBe('validate')

    const dup = await mergeOrders(adapter, { orderSns: ['A', 'A'] })
    expect(dup.success).toBe(false)
    expect(dup.stage).toBe('validate')
    expect(adapter.editPendingOrderGoods).not.toHaveBeenCalled()
  })

  it('指定地址不存在时回退到列表第一个地址，照常合并', async () => {
    const adapter = makeAdapter()
    const result = await mergeOrders(adapter, {
      orderSns: ['A', 'B'],
      addressId: 'not-exist',
    })
    expect(result.success).toBe(true)
    expect(adapter.getAddresses).toHaveBeenCalled()
    // 回退用了第一个地址，而不是报错中断
    expect(adapter.prepareMergedCheckout).toHaveBeenCalledWith(
      ['1380503459', '1375202425'],
      address
    )
  })

  it('没有收货地址 → address 阶段失败', async () => {
    const adapter = makeAdapter({ getAddresses: vi.fn().mockResolvedValue([]) })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })
    expect(result.success).toBe(false)
    expect(result.stage).toBe('address')
    expect(result.message).toContain('没有收货地址')
    expect(adapter.editPendingOrderGoods).not.toHaveBeenCalled()
  })
})
