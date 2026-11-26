/**
 * Tab 累计商品的可见性
 *
 * 抓取阶段会把黑名单店铺的商品直接丢掉，但「先记录、后拉黑」的历史记录
 * 仍留在 state.seenProducts 里。卡片统计（project）与「累计商品」弹窗
 * （seen 接口）必须用同一套过滤，否则外层数字会永远大于里层。
 */

export interface SeenProductLike {
  supplyId?: string
}

/** 累计商品可搜索字段（关键词匹配用） */
export interface SeenSearchableLike {
  productName?: string
  shortName?: string
  productNo?: string
  shopName?: string
  marketName?: string
}

/** 去掉黑名单店铺的商品；没有 supplyId 的老记录保留（无法判断归属） */
export const filterVisibleSeen = <T extends SeenProductLike>(
  items: T[],
  blacklisted: Iterable<string>
): T[] => {
  const blocked = blacklisted instanceof Set ? blacklisted : new Set(blacklisted)
  if (blocked.size === 0) return items
  return items.filter(item => !item.supplyId || !blocked.has(item.supplyId))
}

/**
 * 按关键词过滤累计商品：商品名 / 短名 / 货号 / 店铺名 / 市场名，大小写不敏感。
 * keyword 为空（或只有空白）时原样返回。与市场筛选一样在服务端做，
 * 先筛后排序再分页，翻页顺序才连续、total 才准确。
 */
export const filterSeenByKeyword = <T extends SeenSearchableLike>(
  items: T[],
  keyword: string
): T[] => {
  const q = String(keyword || '').trim().toLowerCase()
  if (!q) return items
  return items.filter(item =>
    [item.productName, item.shortName, item.productNo, item.shopName, item.marketName].some(field =>
      (field || '').toLowerCase().includes(q)
    )
  )
}

/** 累计商品排序所需的最小字段 */
export interface SeenSortableLike {
  price: number
  originalPrice?: number
  firstSeenAt: string
}

/** 累计商品支持的四种排序方式 */
export type SeenSortMode = 'recent' | 'discount' | 'priceAsc' | 'priceDesc'

/**
 * 对累计商品排序（不改原数组，返回新数组）。
 * 排序在服务端全量做完后分页，翻页顺序才连续。四种方式：
 * - recent（默认）：首次发现时间倒序
 * - discount：折扣力度大的在前（现价/原价，比值越小力度越大），无折扣置后
 * - priceAsc / priceDesc：价格升 / 降，无价格（老记录 price=0）统一置后
 * 各组内部同值按首次发现时间倒序，保证顺序稳定。
 */
export const sortSeenProducts = <T extends SeenSortableLike>(
  items: T[],
  sort: string
): T[] => {
  const byTimeDesc = (a: T, b: T) =>
    new Date(b.firstSeenAt).getTime() - new Date(a.firstSeenAt).getTime()

  const sorted = [...items]
  if (sort === 'discount') {
    // 折扣比率 = 现价 / 原价（0~1，越小折扣越低、力度越大）。
    // 没有原价或原价不高于现价时视为「无折扣」，排在有折扣商品之后。
    const discountRatio = (item: T): number | null => {
      if (
        !item.originalPrice ||
        item.originalPrice <= 0 ||
        item.price <= 0 ||
        item.originalPrice <= item.price
      ) {
        return null
      }
      return item.price / item.originalPrice
    }
    sorted.sort((a, b) => {
      const da = discountRatio(a)
      const db = discountRatio(b)
      if (da === null && db !== null) return 1
      if (da !== null && db === null) return -1
      if (da !== null && db !== null && da !== db) return da - db
      return byTimeDesc(a, b)
    })
  } else if (sort === 'priceAsc' || sort === 'priceDesc') {
    const asc = sort === 'priceAsc'
    sorted.sort((a, b) => {
      const aNoPrice = !a.price || a.price <= 0
      const bNoPrice = !b.price || b.price <= 0
      // 无价格排在后面（升序降序一致）
      if (aNoPrice && !bNoPrice) return 1
      if (!aNoPrice && bNoPrice) return -1
      if (aNoPrice && bNoPrice) return byTimeDesc(a, b)
      if (a.price !== b.price) return asc ? a.price - b.price : b.price - a.price
      return byTimeDesc(a, b)
    })
  } else {
    sorted.sort(byTimeDesc)
  }
  return sorted
}
