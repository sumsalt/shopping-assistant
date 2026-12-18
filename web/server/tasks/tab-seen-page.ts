/**
 * Tab 累计商品分页视图（纯函数，不依赖存储 / 服务）
 *
 * 旧数据补齐、店铺名回填、黑名单过滤、市场聚合 / 筛选、关键词搜索、
 * 排序、分页与展示名兜底都在这里；路由入口见 `tab-seen-query.ts`。
 */

import type { TabSeenItem, TabTaskState } from './kinds/state'
import { filterSeenByKeyword, filterVisibleSeen, sortSeenProducts } from './kinds/tab-seen'

export interface TabSeenQuery {
  offset?: number
  limit?: number
  sort?: string
  market?: string
  q?: string
}

export interface TabSeenViewItem extends TabSeenItem {
  displayName: string
}

export interface TabSeenPage {
  markets: string[]
  /** 未做市场筛选的总数，供「全部」选项展示 */
  totalAll: number
  /** 当前筛选后的总数 */
  total: number
  offset: number
  limit: number
  hasMore: boolean
  items: TabSeenViewItem[]
}

/** 老记录没有店铺名：用同一供应商较新记录里的店铺名补齐，避免显示成「供应商 xxxx」 */
const fillShopNames = (products: TabSeenItem[]): TabSeenItem[] => {
  const shopNameBySupply = new Map<string, string>()
  for (const item of products) {
    if (item.supplyId && item.shopName && !shopNameBySupply.has(item.supplyId)) {
      shopNameBySupply.set(item.supplyId, item.shopName)
    }
  }
  return products.map(item => {
    if (item.shopName || !item.supplyId) return item
    const shopName = shopNameBySupply.get(item.supplyId)
    return shopName ? { ...item, shopName } : item
  })
}

/** 卡片上展示「不带店铺名的商品名」：新记录用短名，老记录去掉开头的「【店铺名】」前缀 */
const stripShopPrefix = (name: string): string =>
  name.replace(/^\s*【[^】]*】\s*/, '').trim() || name.trim()

/** 纯构建：输入任务状态、黑名单与查询参数，返回分页后的展示视图 */
export const buildTabSeenPage = (
  state: Pick<TabTaskState, 'seenProducts' | 'seenProductIds'>,
  createdAt: Date,
  blacklist: Iterable<string>,
  query: TabSeenQuery
): TabSeenPage => {
  // 老任务只有 ID 列表，补成没有名称的记录，保证至少能看到记录数
  const products: TabSeenItem[] = state.seenProducts?.length
    ? state.seenProducts
    : (state.seenProductIds ?? []).map(productId => ({
        productId,
        productName: '',
        price: 0,
        firstSeenAt: createdAt.toISOString(),
      }))

  // 店铺黑名单：已经记录过的商品也要隐藏（取消黑名单后会自动恢复显示）
  // 与卡片统计共用 filterVisibleSeen，保证外层数字与弹窗总数一致
  const visibleProducts = filterVisibleSeen(fillShopNames(products), blacklist)

  // 市场筛选选项：从全量（已排除黑名单）记录里提取，按中文 locale 排序保证稳定
  const markets = Array.from(
    new Set(
      visibleProducts
        .map(item => (item.marketName || '').trim())
        .filter(name => name.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b, 'zh-CN'))

  const market = String(query.market || '').trim()
  const marketFiltered =
    market && market !== 'all'
      ? visibleProducts.filter(item => (item.marketName || '').trim() === market)
      : visibleProducts

  const keyword = String(query.q || '').trim()
  const filteredProducts = filterSeenByKeyword(marketFiltered, keyword)

  const sorted = sortSeenProducts(filteredProducts, String(query.sort || '').trim())

  const rawOffset = Number(query.offset)
  const rawLimit = Number(query.limit)
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50

  const items = sorted.slice(offset, offset + limit).map(item => ({
    ...item,
    displayName:
      item.shortName?.trim() ||
      stripShopPrefix(item.productName || '') ||
      `商品 ${item.productId}`,
  }))

  return {
    markets,
    totalAll: visibleProducts.length,
    total: sorted.length,
    offset,
    limit,
    hasMore: offset + limit < sorted.length,
    items,
  }
}
