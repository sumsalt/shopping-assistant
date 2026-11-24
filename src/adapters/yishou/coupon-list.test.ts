/**
 * 优惠券商品列表 getCouponGoodsList：
 * - 解包 data.goods（不是 data.list）
 * - 分页参数按抓包带全、coupon_id 正确
 * - 匿名态不 requireAuth，也能拿到商品（价格降级由接口负责）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ httpPost: vi.fn() }))

vi.mock('../../utils/http', () => ({
  httpPost: mocks.httpPost,
  httpRequest: vi.fn(),
}))

import { YishouAdapter } from './index'
import { COUPON_GOODS_LIST } from './endpoints'

const goodsItem = {
  goods_id: '345030877',
  goods_no: '1381500708',
  goods_name: '券商品',
  shop_price: '94.99',
  old_price: '0.00',
  goods_img: 'https://img.example/x.jpg',
  is_stockout: '0',
  is_on_sale: '1',
  goods_status: '1',
  supply_id: '524',
  one_market_name: '广州十三行',
  sales_of_7: 285,
  collect_id: '0',
}

const callArgs = () =>
  (mocks.httpPost.mock.calls as Array<[string, Record<string, string>, unknown, unknown]>)[0]

beforeEach(() => {
  mocks.httpPost.mockReset()
  mocks.httpPost.mockResolvedValue({
    code: '200',
    msg: 'success',
    data: { goods: [goodsItem], page_total: 88, totals: 3487 },
  })
})

describe('getCouponGoodsList', () => {
  it('解包 data.goods 并复用商品映射', async () => {
    const adapter = new YishouAdapter({ channel: 'app', uid: 'u', token: 't' })
    const result = await adapter.getCouponGoodsList('281914', 2, 40, 0)

    expect(result.inStockItems).toHaveLength(1)
    expect(result.inStockItems[0].productId).toBe('345030877')
    expect(result.inStockItems[0].price).toBe(94.99)
    expect(result.inStockItems[0].inStock).toBe(true)
  })

  it('URL 指向优惠券端点，分页参数按抓包带全', async () => {
    const adapter = new YishouAdapter({ channel: 'app', uid: 'u', token: 't' })
    await adapter.getCouponGoodsList('281914', 3, 40, 0)

    const [url, body] = callArgs()
    expect(url).toBe(COUPON_GOODS_LIST)
    expect(url).toContain('/coupon/getGoodsList')
    expect(body.coupon_id).toBe('281914')
    expect(body.sort).toBe('0')
    expect(body.page).toBe('3')
    expect(body.pageindex).toBe('3')
    expect(body.pageSize).toBe('40')
    expect(body.pagesize).toBe('40')
    expect(body.psize).toBe('40')
  })

  it('匿名配置（无 uid/token）也能发起请求并拿到商品，不抛鉴权错误', async () => {
    const adapter = new YishouAdapter({ channel: 'app' })
    const result = await adapter.getCouponGoodsList('281914', 1, 40, 0)
    expect(result.inStockItems).toHaveLength(1)
    expect(mocks.httpPost).toHaveBeenCalled()
  })

  it('接口报业务错误时抛出带上下文的错误', async () => {
    mocks.httpPost.mockResolvedValue({ code: '500', msg: '券不存在', data: null })
    const adapter = new YishouAdapter({ channel: 'app' })
    await expect(adapter.getCouponGoodsList('bad', 1, 40, 0)).rejects.toThrow(/券不存在|获取优惠券商品列表失败/)
  })
})
