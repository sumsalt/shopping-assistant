/**
 * 店铺详情映射测试
 *
 * 原始样本取自 2025-11-30 抓包（supply_id=10441），只保留映射用到的字段。
 */

import { describe, expect, it } from 'vitest'
import { mapSupplierGoods, mapSupplyMainInfo } from './shop-api'
import type { YishouSupplyMainInfoRaw, YishouSupplierGoodsRaw } from './shop-api'
import type { YishouTabGoodsData } from '../../types'

const mainInfo: YishouSupplyMainInfoRaw = {
  provider_id: '10441',
  provider_name: '素心兰/YOUMO',
  stall_name: '素心兰/YOUMO',
  provider_market: '十三行（1~3楼）',
  provider_image: 'https://img4.yishouapp.com/obs/baoban_web/2024/04/11/880748759e2d86da9a5600ac93.jpeg',
  supplier_address: '广州-十三行（1~3楼）',
  fans: 974377,
  dsr_total: 4.7,
  cop_date: '2018-07-25',
  remark: '素心兰牛仔有限公司是创造于2006年',
  is_strength: 1,
  is_live: 0,
  live_status_name: '11月30日19:30开播',
  supply_tag_list: [
    { content: [{ text: '严选品牌' }] },
    { content: [{ text: '实力' }, { text: '商家' }] },
    { content: [] },
  ],
  supply_appraise: {
    appraise_tag_list: [
      { tag_name: '版型好', select_num: 973 },
      { tag_name: '质量好', select_num: '512' },
      { tag_name: '', select_num: 10 },
    ],
    appraise_num: 1615,
  },
}

const goodsRaw: YishouSupplierGoodsRaw = {
  page_total: 27,
  totals: 799,
  supplier_id: '10441',
  goods: [
    {
      goods_id: '347391459',
      goods_no: '1383108437',
      goods_name: '冬季升级加厚复合密绒【素心兰/YOUMO】弯刀裤牛仔裤',
      goods_name_without_brand_name: '冬季升级加厚复合密绒弯刀裤牛仔裤',
      brand_name: '素心兰/YOUMO',
      shop_price: '134.60',
      old_price: '0.00',
      goods_thumb: 'https://img4.yishouapp.com/obs/baob/thumb.jpeg',
      goods_img: 'https://img4.yishouapp.com/obs/baob/img.jpeg',
      goods_status: '1',
      is_on_sale: '1',
      is_stockout: '0',
      is_replenish: '0',
      collect_id: '0',
      goods_kh: '38787-2',
      market_id: '115',
      market_one_id: '1',
      one_market_name: '广州十三行',
      supply_id: '10441',
      sales_of_7: 4319,
      sales: 265,
      first_sale_period: '3793',
      format_first_sale_time: '7天前上新',
      is_new: '0',
    } as unknown as YishouTabGoodsData,
  ],
}

describe('mapSupplyMainInfo', () => {
  it('映射店铺资料：名称 / 市场 / 粉丝 / 评分 / 标签 / 评价', () => {
    const shop = mapSupplyMainInfo(mainInfo)

    expect(shop.platform).toBe('yishou')
    expect(shop.supplyId).toBe('10441')
    expect(shop.name).toBe('素心兰/YOUMO')
    expect(shop.market).toBe('十三行（1~3楼）')
    expect(shop.address).toBe('广州-十三行（1~3楼）')
    expect(shop.fans).toBe(974377)
    expect(shop.dsrTotal).toBe(4.7)
    expect(shop.joinedAt).toBe('2018-07-25')
    expect(shop.isStrength).toBe(true)
    expect(shop.liveTitle).toBe('11月30日19:30开播')
    // 空 content 丢弃，多段文字拼成一个标签
    expect(shop.tags).toEqual(['严选品牌', '实力商家'])
    expect(shop.appraiseTags).toEqual([
      { name: '版型好', count: 973 },
      { name: '质量好', count: 512 },
    ])
    expect(shop.appraiseNum).toBe(1615)
  })

  it('缺字段时不报错：名称回落 stall_name，数值归零', () => {
    const shop = mapSupplyMainInfo({ supply_id: '1', stall_name: '某档口' })

    expect(shop.name).toBe('某档口')
    expect(shop.market).toBe('')
    expect(shop.fans).toBe(0)
    expect(shop.dsrTotal).toBe(0)
    expect(shop.tags).toEqual([])
    expect(shop.appraiseTags).toEqual([])
    expect(shop.isStrength).toBe(false)
    expect(shop.joinedAt).toBeUndefined()
  })
})

describe('mapSupplierGoods', () => {
  it('映射分页与商品列表（复用 Tab 商品口径）', () => {
    const page = mapSupplierGoods(goodsRaw, 1, '10441')

    expect(page.page).toBe(1)
    expect(page.pageTotal).toBe(27)
    expect(page.total).toBe(799)
    expect(page.supplyId).toBe('10441')
    expect(page.goods).toHaveLength(1)

    const item = page.goods[0]
    expect(item.productId).toBe('347391459')
    expect(item.productNo).toBe('1383108437')
    expect(item.productNameWithoutBrand).toBe('冬季升级加厚复合密绒弯刀裤牛仔裤')
    expect(item.price).toBe(134.6)
    expect(item.inStock).toBe(true)
    expect(item.supplyId).toBe('10441')
    expect(item.salesOf7).toBe(4319)
    expect(item.firstSaleText).toBe('7天前上新')
    expect(item.productUrl).toContain('347391459')
  })

  it('空列表与缺 supplyId 时回落入参', () => {
    const page = mapSupplierGoods({ goods: [] }, 3, '10441')

    expect(page.page).toBe(3)
    expect(page.pageTotal).toBe(0)
    expect(page.total).toBe(0)
    expect(page.supplyId).toBe('10441')
    expect(page.goods).toEqual([])
  })
})
