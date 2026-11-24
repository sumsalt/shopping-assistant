/**
 * 锁定 Tab 累计商品的关键词搜索：商品名 / 短名 / 货号 / 店铺 / 市场，
 * 大小写不敏感、空白关键词原样返回。与市场筛选同在服务端做，
 * 保证弹窗翻页顺序连续、total 准确。
 */
import { describe, expect, it } from 'vitest'
import { filterSeenByKeyword, filterVisibleSeen } from './tab-seen'

const items = [
  {
    productId: '1',
    productName: '【优品店】纯棉卫衣 AB123',
    shortName: '纯棉卫衣',
    productNo: 'AB123',
    shopName: '优品店',
    marketName: '女装市场',
    supplyId: 's1',
  },
  {
    productId: '2',
    productName: '【好物铺】运动短袖 CD456',
    shortName: '运动短袖',
    productNo: 'cd456',
    shopName: '好物铺',
    marketName: '男装市场',
    supplyId: 's2',
  },
  {
    productId: '3',
    productName: '老记录无货号',
    supplyId: 's3',
  },
]

describe('filterSeenByKeyword', () => {
  it('空白关键词原样返回（同一引用）', () => {
    expect(filterSeenByKeyword(items, '')).toBe(items)
    expect(filterSeenByKeyword(items, '   ')).toBe(items)
  })

  it('按商品名匹配（含店铺前缀）', () => {
    expect(filterSeenByKeyword(items, '卫衣').map(i => i.productId)).toEqual(['1'])
  })

  it('按短名匹配', () => {
    expect(filterSeenByKeyword(items, '运动短袖').map(i => i.productId)).toEqual(['2'])
  })

  it('按货号匹配，大小写不敏感', () => {
    expect(filterSeenByKeyword(items, 'ab123').map(i => i.productId)).toEqual(['1'])
    expect(filterSeenByKeyword(items, 'CD456').map(i => i.productId)).toEqual(['2'])
  })

  it('按店铺名 / 市场名匹配', () => {
    expect(filterSeenByKeyword(items, '优品店').map(i => i.productId)).toEqual(['1'])
    expect(filterSeenByKeyword(items, '男装市场').map(i => i.productId)).toEqual(['2'])
  })

  it('关键词前后空白会被去除', () => {
    expect(filterSeenByKeyword(items, '  卫衣  ').map(i => i.productId)).toEqual(['1'])
  })

  it('无匹配时返回空数组', () => {
    expect(filterSeenByKeyword(items, '不存在的商品')).toEqual([])
  })

  it('与市场黑名单过滤可叠加（先按关键词、再按黑名单）', () => {
    const keywordMatched = filterSeenByKeyword(items, '市场')
    expect(keywordMatched.map(i => i.productId)).toEqual(['1', '2'])
    expect(filterVisibleSeen(keywordMatched, ['s1']).map(i => i.productId)).toEqual(['2'])
  })
})
