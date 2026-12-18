import { describe, expect, it } from 'vitest'
import { buildTabSeenPage } from './tab-seen-page'
import type { TabSeenItem } from './kinds/state'

const createdAt = new Date('2026-12-01T00:00:00.000Z')

const item = (overrides: Partial<TabSeenItem> & { productId: string }): TabSeenItem => ({
  productName: `商品${overrides.productId}`,
  price: 100,
  firstSeenAt: '2026-12-18T00:00:00.000Z',
  ...overrides,
})

describe('buildTabSeenPage', () => {
  it('老任务只有 seenProductIds 时补成可展示记录', () => {
    const page = buildTabSeenPage(
      { seenProductIds: ['p1', 'p2'] },
      createdAt,
      [],
      {}
    )
    expect(page.total).toBe(2)
    expect(page.totalAll).toBe(2)
    expect(page.items[0]).toMatchObject({
      productId: 'p1',
      displayName: '商品 p1',
      firstSeenAt: createdAt.toISOString(),
    })
  })

  it('按供应商补齐老记录缺失的店铺名', () => {
    const page = buildTabSeenPage(
      {
        seenProducts: [
          item({ productId: 'p1', supplyId: 's1', shopName: '旧店铺' }),
          item({ productId: 'p2', supplyId: 's1', shopName: undefined }),
          item({ productId: 'p3', supplyId: 's2', shopName: undefined }),
        ],
      },
      createdAt,
      [],
      {}
    )
    expect(page.items.find(i => i.productId === 'p2')?.shopName).toBe('旧店铺')
    expect(page.items.find(i => i.productId === 'p3')?.shopName).toBeUndefined()
  })

  it('黑名单店铺不进入列表与总数', () => {
    const page = buildTabSeenPage(
      {
        seenProducts: [
          item({ productId: 'p1', supplyId: 'blocked' }),
          item({ productId: 'p2', supplyId: 'ok' }),
          item({ productId: 'p3' }),
        ],
      },
      createdAt,
      new Set(['blocked']),
      {}
    )
    expect(page.totalAll).toBe(2)
    expect(page.items.map(i => i.productId).sort()).toEqual(['p2', 'p3'])
  })

  it('市场选项去空去重并按中文排序，市场筛选后再统计 total', () => {
    const page = buildTabSeenPage(
      {
        seenProducts: [
          item({ productId: 'p1', marketName: '男装' }),
          item({ productId: 'p2', marketName: '女装' }),
          item({ productId: 'p3', marketName: '男装' }),
          item({ productId: 'p4', marketName: '  ' }),
        ],
      },
      createdAt,
      [],
      { market: '男装' }
    )
    expect(page.markets).toHaveLength(2)
    expect(page.markets).toEqual(expect.arrayContaining(['男装', '女装']))
    expect(page.totalAll).toBe(4)
    expect(page.total).toBe(2)
    expect(page.items.every(i => i.marketName === '男装')).toBe(true)
  })

  it('关键词匹配商品名 / 短名 / 货号 / 店铺 / 市场，大小写不敏感', () => {
    const page = buildTabSeenPage(
      {
        seenProducts: [
          item({ productId: 'p1', productName: '冬季羽绒服', productNo: 'ABC123' }),
          item({ productId: 'p2', shortName: '牛仔裤', shopName: '牛仔工厂' }),
          item({ productId: 'p3', productName: '半身裙', productNo: 'XYZ' }),
        ],
      },
      createdAt,
      [],
      { q: 'abc' }
    )
    expect(page.total).toBe(1)
    expect(page.items[0].productId).toBe('p1')
  })

  it('排序、分页与 displayName 兜底：先筛后排再分页', () => {
    const products = [
      item({ productId: 'p1', price: 300, productName: '【A店】高价款', firstSeenAt: '2026-12-18T00:00:03.000Z' }),
      item({ productId: 'p2', price: 100, productName: '低价款', firstSeenAt: '2026-12-18T00:00:01.000Z' }),
      item({ productId: 'p3', price: 200, productName: '中价款', shortName: '短名', firstSeenAt: '2026-12-18T00:00:02.000Z' }),
    ]
    const page = buildTabSeenPage({ seenProducts: products }, createdAt, [], {
      sort: 'priceAsc',
      offset: 1,
      limit: 1,
    })
    expect(page.total).toBe(3)
    expect(page.offset).toBe(1)
    expect(page.limit).toBe(1)
    expect(page.hasMore).toBe(true)
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ productId: 'p3', displayName: '短名' })

    const high = buildTabSeenPage({ seenProducts: products }, createdAt, [], { sort: 'priceDesc' })
    expect(high.items[0].productId).toBe('p1')
    expect(high.items[0].displayName).toBe('高价款')
  })

  it('分页参数缺省与上限：默认 50，limit 最多 200', () => {
    const many = Array.from({ length: 250 }, (_, i) => item({ productId: `p${i}` }))
    expect(buildTabSeenPage({ seenProducts: many }, createdAt, [], {}).limit).toBe(50)
    expect(buildTabSeenPage({ seenProducts: many }, createdAt, [], { limit: 999 }).items).toHaveLength(200)
  })
})
