/**
 * 订单详情映射测试
 *
 * 样本取自线上真实响应（姓名 / 手机号 / 地址已脱敏），字段口径与
 * `order/get_order_detail_v2` 保持一致：件数用 buy_num_total、运费拆四个字段、
 * 包裹在 parcel[]、商品按供应商分组在 purchased[]。
 */

import { describe, it, expect } from 'vitest'
import { mapOrderDetail, type YishouOrderDetailRaw } from './mappers'

/** 已发货订单（有运单号、有优惠、运费多退） */
const shippedRaw: YishouOrderDetailRaw = {
  order_sn: '12642016179896',
  order_status: '2',
  order_status_name: '已发货',
  add_time: '2026-11-17 23:13:53',
  pay_way: '支付宝支付 19.43\n红包抵扣 5\n',
  cancel_expire: '1794929662',
  goods_amount: '18.43',
  shipping_fee: '6.00',
  paid_shipping_fee: '6.00',
  real_shipping_fee: '3.20',
  refund_shipping_fee: '2.8',
  order_amount: '19.43',
  consignee: '张三',
  mobile: '13800000000',
  address: '浙江省金华市东阳市画水镇某村某号',
  custom_note: '杭州仓：平台匹配快递',
  delivery_option_name: '发货选项：全部囤货',
  coupon_derate: '5.00',
  cash_coupon: 5,
  full_scale_derate: '0.00',
  alone_derate: '0.00',
  derate_list: [{ title: '红包抵扣', desc: '-¥5.00' }],
  shipping_pop: {
    sub_title: '预付运费按预估重量计费，多退少不补',
    shipping_fee: '￥6.00',
    real_shipping_fee: '￥3.20',
    refund_shipping_fee: '￥2.8',
    weight_total: '(重量1.38kg)',
    is_pinkage: '0',
    real_pay_shipping_fee: '3.20',
  },
  weight_total: '0.370',
  parcel: [
    {
      shipped_num: 'YT7658190214992',
      buy_num: '1',
      fee: '3.20',
      shipping_name: 'yuantong',
      shipping_conpany: '圆通',
      shipping_company_telephone: '95554',
      parcel_weight: '1.38',
      shipping_time: '2026-11-22 17:56:59',
      origin_name: '杭州发货',
      total_num: '6',
      is_complete: '0',
    },
  ],
  shipping_info: { buy_num: '1', shipped_num: '1', signed_num: '0', stockout_num: '0' },
  purchased: [
    {
      origin_name: '杭州发货商品',
      goods: [
        {
          goods_id: '341880782',
          goods_no: '1379405328',
          goods_name: '测试商品',
          goods_thumb: 'https://example.com/a.jpg',
          shop_price: '18.43',
          shop_price_real: '13.43',
          buy_num_total: 1,
          shipped_num_total: 1,
          goods_status: '1',
        },
      ],
    },
  ],
}

describe('mapOrderDetail 订单详情映射', () => {
  it('收货信息原样映射（一手给的是单行地址，不做拆分）', () => {
    const detail = mapOrderDetail(shippedRaw)
    expect(detail.address).toEqual({
      consignee: '张三',
      mobile: '13800000000',
      address: '浙江省金华市东阳市画水镇某村某号',
    })
  })

  it('优惠优先用 derate_list 的现成文案，并汇总金额', () => {
    const detail = mapOrderDetail(shippedRaw)
    expect(detail.discounts).toEqual([{ title: '红包抵扣', desc: '-¥5.00' }])
    expect(detail.discountTotal).toBe(5)
  })

  it('derate_list 缺失时按四项金额兜底拼出优惠明细', () => {
    const detail = mapOrderDetail({
      ...shippedRaw,
      derate_list: [],
      coupon_derate: '5.00',
      full_scale_derate: '1.50',
    })
    expect(detail.discounts).toEqual([
      { title: '红包抵扣', desc: '-¥5.00' },
      { title: '满减优惠', desc: '-¥1.50' },
    ])
    expect(detail.discountTotal).toBe(6.5)
  })

  it('运费拆分明细：预付 / 实付 / 实际 / 多退 / 重量 / 计费说明', () => {
    const detail = mapOrderDetail(shippedRaw)
    expect(detail.shippingFee).toBe(6)
    expect(detail.shipping).toMatchObject({
      prepaidFee: 6,
      paidFee: 6,
      realFee: 3.2,
      refundFee: 2.8,
      weight: 1.38,
      tips: '预付运费按预估重量计费，多退少不补',
      freeShipping: false,
    })
  })

  it('包邮判定：实付运费为 0 即包邮', () => {
    const detail = mapOrderDetail({
      ...shippedRaw,
      shipping_fee: '0',
      paid_shipping_fee: '0',
      shipping_pop: { ...shippedRaw.shipping_pop, is_pinkage: '1' },
    })
    expect(detail.shipping.freeShipping).toBe(true)
  })

  it('商品件数取 buy_num_total，并带实付单价 / 已发件数 / 发货地', () => {
    const detail = mapOrderDetail(shippedRaw)
    expect(detail.items).toHaveLength(1)
    expect(detail.items[0]).toMatchObject({
      goodsId: '341880782',
      goodsName: '测试商品',
      price: 18.43,
      realPrice: 13.43,
      num: 1,
      shippedNum: 1,
      originName: '杭州发货商品',
    })
    expect(detail.goodsAmount).toBe(18.43)
    expect(detail.orderAmount).toBe(19.43)
  })

  it('包裹：运单号 / 快递公司 / 电话 / 发货时间 / 件数 / 签收状态', () => {
    const detail = mapOrderDetail(shippedRaw)
    expect(detail.parcels).toEqual([
      {
        trackingNo: 'YT7658190214992',
        company: '圆通',
        companyCode: 'yuantong',
        phone: '95554',
        shippingTime: '2026-11-22 17:56:59',
        originName: '杭州发货',
        buyNum: 1,
        totalNum: 6,
        fee: 3.2,
        weight: 1.38,
        completed: false,
      },
    ])
    expect(detail.progress).toEqual({ buyNum: 1, shippedNum: 1, signedNum: 0, stockoutNum: 0 })
  })

  it('未发货订单：parcel 为空数组，不产生假包裹', () => {
    const detail = mapOrderDetail({ ...shippedRaw, parcel: [], shipping_info: {} })
    expect(detail.parcels).toEqual([])
    expect(detail.progress).toBeUndefined()
  })

  it('parcel 里的空占位（无单号无公司）被过滤', () => {
    const detail = mapOrderDetail({
      ...shippedRaw,
      parcel: [{ shipped_num: '', shipping_conpany: '', buy_num: '0' }],
    })
    expect(detail.parcels).toEqual([])
  })

  it('待付款订单：cancel_expire 秒转毫秒', () => {
    const detail = mapOrderDetail({ ...shippedRaw, order_status: '1', cancel_expire: '1794929662' })
    expect(detail.cancelExpireAt).toBe(1794929662000)
  })

  it('空响应不抛错，给出安全的空结构', () => {
    const detail = mapOrderDetail({})
    expect(detail.orderSn).toBe('')
    expect(detail.items).toEqual([])
    expect(detail.discounts).toEqual([])
    expect(detail.parcels).toEqual([])
    expect(detail.address).toEqual({ consignee: '', mobile: '', address: '' })
  })
})
