/**
 * Tab / 优惠券 / 专题列表排序参数透传
 *
 * - sort 枚举（-1 全部 / 0 综合 / 1 爆款 / 3 批发价升 / 4 批发价降 / 5 上新 / 6 销量）
 *   由调用方传入，适配器只负责原样透传；
 * - -1 是「全部」UI 态，不向接口传 sort；
 * - 默认值保持原样：Tab=1 爆款，优惠券=0 综合，专题=0 综合（专题接口枚举 0~5）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ httpPost: vi.fn() }))

vi.mock('../../utils/http', () => ({
  httpPost: mocks.httpPost,
  httpRequest: vi.fn(),
}))

import { YishouAdapter } from './index'

const bodyOf = () =>
  (mocks.httpPost.mock.calls as Array<[string, Record<string, string>, unknown, unknown]>)[0][1]

beforeEach(() => {
  mocks.httpPost.mockReset()
  mocks.httpPost.mockResolvedValue({ code: '200', msg: 'success', data: { list: [], goods: [] } })
})

describe('getTabGoodsList 排序参数', () => {
  const adapter = () => new YishouAdapter({ channel: 'app', uid: 'u', token: 't' })

  it('sort=5（上新）原样透传', async () => {
    await adapter().getTabGoodsList('33713', 1, 20, 5)
    expect(bodyOf().sort).toBe('5')
  })

  it('sort=0（综合）保留，不回退成默认值', async () => {
    await adapter().getTabGoodsList('33713', 1, 20, 0)
    expect(bodyOf().sort).toBe('0')
  })

  it('sort=-1（全部）不向接口传 sort 字段', async () => {
    await adapter().getTabGoodsList('33713', 1, 20, -1)
    expect('sort' in bodyOf()).toBe(false)
  })

  it('未传 sort 时默认仍为 1（爆款）', async () => {
    await adapter().getTabGoodsList('33713')
    expect(bodyOf().sort).toBe('1')
  })
})

describe('getSpecialGoodsList 排序与参数', () => {
  const adapter = () => new YishouAdapter({ channel: 'app', uid: 'u', token: 't' })

  it('sort=5（上新）原样透传，并带 special_id 与分页参数', async () => {
    await adapter().getSpecialGoodsList('622089', 2, 40, 5)
    const body = bodyOf()
    expect(body.special_id).toBe('622089')
    expect(body.sort).toBe('5')
    expect(body.pageindex).toBe('2')
    expect(body.pagesize).toBe('40')
    expect(body.app_code).toBe('0')
  })

  it('sort=0（综合）保留，未传 sort 时默认 0', async () => {
    await adapter().getSpecialGoodsList('622089', 1, 40, 0)
    expect(bodyOf().sort).toBe('0')
    mocks.httpPost.mockClear()
    await adapter().getSpecialGoodsList('622089')
    expect(bodyOf().sort).toBe('0')
  })

  it('sort=-1（全部 UI 态）不向接口传 sort 字段', async () => {
    await adapter().getSpecialGoodsList('622089', 1, 40, -1)
    expect('sort' in bodyOf()).toBe(false)
  })
})

describe('getCouponGoodsList 排序参数', () => {
  const adapter = () => new YishouAdapter({ channel: 'app', uid: 'u', token: 't' })

  it('sort=0 保持透传', async () => {
    await adapter().getCouponGoodsList('295633', 1, 40, 0)
    expect(bodyOf().sort).toBe('0')
  })

  it('sort=-1（全部）不向接口传 sort 字段', async () => {
    await adapter().getCouponGoodsList('295633', 1, 40, -1)
    expect('sort' in bodyOf()).toBe(false)
  })
})
