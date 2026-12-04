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
import { findMergeSkuConflicts } from './merge-sku'
import type { CheckoutReady, OrderListItem, OrderListResult, YishouAddress, YishouCreateOrderData } from './types'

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

/** 构造待支付订单列表项（预检用） */
const orderListItem = (
  orderSn: string,
  items: Array<{ goodsNo: string; goodsName?: string; specKeys?: string[]; specText?: string }>
): OrderListItem => ({
  orderSn,
  status: '1',
  statusName: '待付款',
  addTime: '2026-12-04 10:00:00',
  totalNum: items.length,
  payTool: '4',
  message: '',
  items: items.map((item, index) => ({
    goodsId: `g${index}`,
    goodsNo: item.goodsNo,
    goodsName: item.goodsName ?? '测试商品',
    goodsImage: '',
    specText: item.specText ?? '',
    specKeys: item.specKeys ?? [],
    price: 100,
    num: 1,
    goodsStatus: '1',
  })),
})

const waitPayList = (orders: OrderListItem[]): OrderListResult => ({
  items: orders,
  page: 1,
  pageSize: 10,
  status: 'wait_pay',
  hasMore: false,
})

describe('findMergeSkuConflicts 同款同规格检测', () => {
  it('同商品同规格 → 冲突', () => {
    const conflicts = findMergeSkuConflicts([
      { orderSn: 'A', items: [{ goodsNo: '1378701637', goodsName: '连衣裙', specKeys: ['黑色|S'] }] },
      { orderSn: 'B', items: [{ goodsNo: '1378701637', goodsName: '连衣裙', specKeys: ['黑色|S'] }] },
    ])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].orderSns).toEqual(['A', 'B'])
    expect(conflicts[0].label).toContain('连衣裙')
    expect(conflicts[0].label).toContain('黑色 S')
  })

  it('同商品不同规格 → 不冲突（M + L 可以合并）', () => {
    const conflicts = findMergeSkuConflicts([
      { orderSn: 'A', items: [{ goodsNo: '1378701637', specKeys: ['黑色|M'] }] },
      { orderSn: 'B', items: [{ goodsNo: '1378701637', specKeys: ['黑色|L'] }] },
    ])
    expect(conflicts).toEqual([])
  })

  it('不同商品同名规格 → 不冲突', () => {
    const conflicts = findMergeSkuConflicts([
      { orderSn: 'A', items: [{ goodsNo: '1001', specKeys: ['黑色|S'] }] },
      { orderSn: 'B', items: [{ goodsNo: '1002', specKeys: ['黑色|S'] }] },
    ])
    expect(conflicts).toEqual([])
  })

  it('缺 specKeys 时从 specText 兜底解析，忽略件数差异', () => {
    const conflicts = findMergeSkuConflicts([
      { orderSn: 'A', items: [{ goodsNo: '1378701637', specText: '黑色 S ×1' }] },
      { orderSn: 'B', items: [{ goodsNo: '1378701637', specText: '黑色 S ×3' }] },
    ])
    expect(conflicts).toHaveLength(1)
  })

  it('规格完全识别不出时，同商品按保守策略判冲突', () => {
    const conflicts = findMergeSkuConflicts([
      { orderSn: 'A', items: [{ goodsNo: '1378701637', specKeys: [], specText: '' }] },
      { orderSn: 'B', items: [{ goodsNo: '1378701637', specKeys: [], specText: '' }] },
    ])
    expect(conflicts).toHaveLength(1)
  })

  it('同一订单内部同 SKU 多行不重复计数', () => {
    const conflicts = findMergeSkuConflicts([
      {
        orderSn: 'A',
        items: [
          { goodsNo: '1378701637', specKeys: ['黑色|S'] },
          { goodsNo: '1378701637', specKeys: ['黑色|S'] },
        ],
      },
      { orderSn: 'B', items: [{ goodsNo: '1378701637', specKeys: ['黑色|S'] }] },
    ])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].orderSns).toEqual(['A', 'B'])
  })
})

describe('mergeOrders 合并前 SKU 预检', () => {
  it('检测到同 SKU → validate 失败，不执行任何 edit', async () => {
    const adapter = makeAdapter({
      getOrderList: vi.fn().mockResolvedValue(
        waitPayList([
          orderListItem('A', [{ goodsNo: '1378701637', goodsName: '连衣裙', specKeys: ['黑色|S'] }]),
          orderListItem('B', [{ goodsNo: '1378701637', goodsName: '连衣裙', specKeys: ['黑色|S'] }]),
        ])
      ),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(false)
    expect(result.stage).toBe('validate')
    expect(result.message).toContain('相同商品规格')
    expect(result.message).toContain('连衣裙')
    expect(adapter.editPendingOrderGoods).not.toHaveBeenCalled()
    expect(adapter.prepareMergedCheckout).not.toHaveBeenCalled()
  })

  it('同商品不同规格 → 预检放行，正常合并', async () => {
    const adapter = makeAdapter({
      getOrderList: vi.fn().mockResolvedValue(
        waitPayList([
          orderListItem('A', [{ goodsNo: '1378701637', specKeys: ['黑色|M'] }]),
          orderListItem('B', [{ goodsNo: '1378701637', specKeys: ['黑色|L'] }]),
        ])
      ),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(true)
    expect(adapter.editPendingOrderGoods).toHaveBeenCalledTimes(2)
  })

  it('预检查询失败不阻断合并', async () => {
    const adapter = makeAdapter({
      getOrderList: vi.fn().mockRejectedValue(new Error('网络异常')),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(true)
    expect(adapter.editPendingOrderGoods).toHaveBeenCalledTimes(2)
  })

  it('订单不在待支付列表（不可判定）时跳过预检', async () => {
    const adapter = makeAdapter({
      getOrderList: vi.fn().mockResolvedValue(waitPayList([])),
    })
    const result = await mergeOrders(adapter, { orderSns: ['A', 'B'] })

    expect(result.success).toBe(true)
  })
})
