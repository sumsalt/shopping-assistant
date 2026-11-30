/**
 * 优惠券档位映射测试
 *
 * 原始样本取自 2026-11-30 小程序抓包（templateId=120509）：
 * 一场活动下 200/400/800 三档共用同一个 coupon_id，券 ID 每天变化。
 */

import { describe, expect, it } from 'vitest'
import { formatCouponLabel, mapCouponTemplate } from './coupon-api'
import type { YishouCouponTemplateRaw } from './coupon-api'

const sample: YishouCouponTemplateRaw = {
  template_marketing: [
    {
      count: 1,
      start_time: '1796028900',
      end_time: '1796079600',
      list: [
        {
          id: '240767',
          data: [
            {
              coupon_id: '290343',
              condition_goods_amount: '200',
              reduce_amount: '35',
              pick_start_time: '1796032800',
              pick_end_time: '1796079600',
              picked_number: '271',
              pick_max: '60000',
              red_packet_status: '1',
            },
            {
              coupon_id: '290343',
              condition_goods_amount: '400',
              reduce_amount: '120',
              pick_start_time: '1796032800',
              pick_end_time: '1796079600',
              picked_number: '290',
              pick_max: '60000',
              red_packet_status: '1',
            },
            {
              coupon_id: '290343',
              condition_goods_amount: '800',
              reduce_amount: '400',
              pick_start_time: '1796032800',
              pick_end_time: '1796079600',
              picked_number: '711',
              pick_max: '60000',
              red_packet_status: '1',
            },
          ],
        },
      ],
    },
  ],
}

describe('mapCouponTemplate', () => {
  it('摊平活动楼层，按门槛升序得到三档券', () => {
    const result = mapCouponTemplate(sample, 'yishou', '120509')

    expect(result.platform).toBe('yishou')
    expect(result.templateId).toBe('120509')
    expect(result.coupons.map(c => [c.couponId, c.threshold, c.reduce])).toEqual([
      ['290343', 200, 35],
      ['290343', 400, 120],
      ['290343', 800, 400],
    ])
    expect(result.coupons.map(c => c.label)).toEqual(['满200减35', '满400减120', '满800减400'])
  })

  it('秒级时间戳转毫秒，保留领取量与状态', () => {
    const result = mapCouponTemplate(sample, 'yishou', '120509')
    const last = result.coupons[2]

    expect(last.pickStartAt).toBe(1796032800 * 1000)
    expect(last.pickEndAt).toBe(1796079600 * 1000)
    expect(last.pickedNumber).toBe(711)
    expect(last.pickMax).toBe(60000)
    expect(last.status).toBe('1')
  })

  it('同一券 ID + 同一档位被多个楼层引用时只保留一条', () => {
    const duplicated: YishouCouponTemplateRaw = {
      template_marketing: [
        { list: [{ data: [{ coupon_id: '290343', condition_goods_amount: '800', reduce_amount: '400' }] }] },
        { list: [{ data: [{ coupon_id: '290343', condition_goods_amount: '800', reduce_amount: '400' }] }] },
      ],
    }

    const result = mapCouponTemplate(duplicated, 'yishou', '120509')
    expect(result.coupons).toHaveLength(1)
  })

  it('不同 coupon_id 的同档位券各自保留（活动并行时可能同时出现）', () => {
    const multiple: YishouCouponTemplateRaw = {
      template_marketing: [
        {
          list: [
            {
              data: [
                { coupon_id: '290343', condition_goods_amount: '800', reduce_amount: '400' },
                { coupon_id: '290344', condition_goods_amount: '800', reduce_amount: '400' },
              ],
            },
          ],
        },
      ],
    }

    const result = mapCouponTemplate(multiple, 'yishou', '120509')
    expect(result.coupons.map(c => c.couponId)).toEqual(['290343', '290344'])
  })

  it('跳过没有 coupon_id 的楼层（纯图片 / 跳转楼层）', () => {
    const raw: YishouCouponTemplateRaw = {
      template_marketing: [
        {
          list: [
            { data: [{ coupon_id: '', condition_goods_amount: '800', reduce_amount: '400' }] },
            { data: [{ coupon_id: '290343', condition_goods_amount: '800', reduce_amount: '400' }] },
          ],
        },
      ],
    }

    const result = mapCouponTemplate(raw, 'yishou', '120509')
    expect(result.coupons).toHaveLength(1)
    expect(result.coupons[0].couponId).toBe('290343')
  })

  it('缺字段 / 空响应返回空列表而不是抛错', () => {
    expect(mapCouponTemplate(null, 'yishou', '120509').coupons).toEqual([])
    expect(mapCouponTemplate({}, 'yishou', '120509').coupons).toEqual([])
    expect(
      mapCouponTemplate({ template_marketing: [{ list: [{ data: [] }] }] }, 'yishou', '120509').coupons
    ).toEqual([])
  })

  it('毫秒级时间戳原样保留（上游偶尔直接给毫秒）', () => {
    const raw: YishouCouponTemplateRaw = {
      template_marketing: [
        {
          list: [
            {
              data: [
                {
                  coupon_id: '290343',
                  condition_goods_amount: '800',
                  reduce_amount: '400',
                  pick_start_time: '1796032800000',
                },
              ],
            },
          ],
        },
      ],
    }

    expect(mapCouponTemplate(raw, 'yishou', '120509').coupons[0].pickStartAt).toBe(1796032800000)
  })
})

describe('formatCouponLabel', () => {
  it('按门槛 / 减免组合出文案', () => {
    expect(formatCouponLabel(800, 400)).toBe('满800减400')
    expect(formatCouponLabel(0, 35)).toBe('立减35')
    expect(formatCouponLabel(200, 0)).toBe('满200')
    expect(formatCouponLabel(0, 0)).toBe('优惠券')
  })
})
