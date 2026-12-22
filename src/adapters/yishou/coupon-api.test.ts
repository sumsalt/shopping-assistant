/**
 * 优惠券档位映射测试
 *
 * 原始样本取自 2026-11-30 小程序抓包（templateId=120509）：
 * 一场活动下 200/400/800 三档共用同一个 coupon_id，券 ID 每天变化。
 */

import { describe, expect, it } from 'vitest'
import { formatCouponLabel, mapCouponTemplate, mapTemplateTabs } from './coupon-api'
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

describe('mapCouponTemplate 合并发放计划与时段状态', () => {
  /** 今天 18:00 ~ 次日 07:00 的券，与昨天、明天各一张 */
  const YESTERDAY = { start: 1795946400, end: 1795993200 } // 11-29 18:00 ~ 11-30 07:00
  const TODAY = { start: 1796032800, end: 1796079600 } // 11-30 18:00 ~ 12-01 07:00
  const TOMORROW = { start: 1796119200, end: 1796166000 } // 12-01 18:00 ~ 12-02 07:00

  const scheduleRaw: YishouCouponTemplateRaw = {
    template_marketing: [
      {
        list: [
          {
            data: [
              {
                coupon_id: '290343',
                condition_goods_amount: '800',
                reduce_amount: '400',
                pick_start_time: String(TODAY.start),
                pick_end_time: String(TODAY.end),
                picked_number: '711',
                pick_max: '60000',
                red_packet_status: '1',
              },
            ],
          },
        ],
      },
    ],
    redPacketList: [
      { coupon_id: '281914', condition_goods_amount: '800', reduce_amount: '400', pick_start_time: String(YESTERDAY.start), pick_end_time: String(YESTERDAY.end) },
      { coupon_id: '290343', condition_goods_amount: '800', reduce_amount: '400', pick_start_time: String(TODAY.start), pick_end_time: String(TODAY.end) },
      { coupon_id: '290344', condition_goods_amount: '800', reduce_amount: '400', pick_start_time: String(TOMORROW.start), pick_end_time: String(TOMORROW.end) },
    ],
  }

  it('把发放计划里活动楼层没覆盖的日期也带出来，并标记领取中 / 已结束 / 即将开始', () => {
    const now = (TODAY.start + 3600) * 1000 // 今天 19:00
    const result = mapCouponTemplate(scheduleRaw, 'yishou', '120509', now)

    expect(result.coupons.map(c => [c.couponId, c.state])).toEqual([
      ['290343', 'active'],
      ['290344', 'upcoming'],
      ['281914', 'ended'],
    ])
    expect(result.activeCouponIds).toEqual(['290343'])
    expect(result.now).toBe(now)
  })

  it('同一档券两边都有时只保留一条，并保留活动楼层的已领量', () => {
    const result = mapCouponTemplate(scheduleRaw, 'yishou', '120509', (TODAY.start + 60) * 1000)
    const today = result.coupons.filter(c => c.couponId === '290343')

    expect(today).toHaveLength(1)
    expect(today[0].pickedNumber).toBe(711)
    expect(today[0].status).toBe('1')
  })

  it('当前不在领券时间时 activeCouponIds 为空，最近的券排在最前', () => {
    const beforeOpen = (TODAY.start - 600) * 1000 // 今天 17:50，还没开领
    const result = mapCouponTemplate(scheduleRaw, 'yishou', '120509', beforeOpen)

    expect(result.activeCouponIds).toEqual([])
    expect(result.coupons[0]).toMatchObject({ couponId: '290343', state: 'upcoming' })
    expect(result.coupons[1]).toMatchObject({ couponId: '290344', state: 'upcoming' })
    expect(result.coupons[2]).toMatchObject({ couponId: '281914', state: 'ended' })
  })

  it('活动楼层为空时也能只靠发放计划给出列表', () => {
    const now = (TODAY.start + 60) * 1000
    const result = mapCouponTemplate({ redPacketList: scheduleRaw.redPacketList }, 'yishou', '120509', now)

    expect(result.coupons).toHaveLength(3)
    expect(result.activeCouponIds).toEqual(['290343'])
  })
})


describe('mapTemplateTabs', () => {
  /** 取自 2026-12-22 抓包（templateId=125386，满2000减1100）的 tabList 片段 */
  const captureRaw: YishouCouponTemplateRaw = {
    template_marketing: [
      {
        list: [
          {
            data: [
              {
                coupon_id: '294392',
                condition_goods_amount: '2000',
                reduce_amount: '1100',
              },
            ],
          },
        ],
      },
    ],
    tabList: [
      { tabName: '羽绒服', tabId: '207324' },
      { tabName: '羊毛外套', tabId: '207325' },
      { tabName: '短外套', tabId: 133352 },
      { tabName: '牛仔裤', tabId: '120946' },
      { tabName: '套装', tabId: '120943' },
    ],
  }

  it('解析抓包里的 tabList，保持顺序并归一成字符串 ID', () => {
    const result = mapTemplateTabs(captureRaw, 'yishou', '125386')

    expect(result.platform).toBe('yishou')
    expect(result.templateId).toBe('125386')
    expect(result.tabs).toEqual([
      { tabId: '207324', tabName: '羽绒服' },
      { tabId: '207325', tabName: '羊毛外套' },
      { tabId: '133352', tabName: '短外套' },
      { tabId: '120946', tabName: '牛仔裤' },
      { tabId: '120943', tabName: '套装' },
    ])
  })

  it('同一活动里的券档位不影响 tabList 解析（两个能力共用响应）', () => {
    // 模板响应同时带券和 Tab；Tab 解析只产出 tabList，不掺入券 ID
    const result = mapTemplateTabs(captureRaw, 'yishou', '125386')
    expect(result.tabs.some(tab => tab.tabId === '294392')).toBe(false)
  })

  it('跳过空 tabId、去重重复 tabId，名称缺失时给兜底', () => {
    const raw: YishouCouponTemplateRaw = {
      tabList: [
        { tabName: '无 ID', tabId: '' },
        { tabName: '重复', tabId: '1' },
        { tabName: '重复第二次', tabId: ' 1 ' },
        { tabName: '', tabId: '2' },
      ],
    }

    const result = mapTemplateTabs(raw, 'yishou', '125386')
    expect(result.tabs).toEqual([
      { tabId: '1', tabName: '重复' },
      { tabId: '2', tabName: 'Tab 2' },
    ])
  })

  it('缺失 / 空 tabList 返回空列表而不是抛错', () => {
    expect(mapTemplateTabs(null, 'yishou', '125386').tabs).toEqual([])
    expect(mapTemplateTabs({}, 'yishou', '125386').tabs).toEqual([])
    expect(mapTemplateTabs({ tabList: [] }, 'yishou', '125386').tabs).toEqual([])
  })
})
