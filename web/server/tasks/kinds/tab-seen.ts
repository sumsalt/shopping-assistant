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
