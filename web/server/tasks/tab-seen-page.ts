/**
 * Tab 累计商品分页视图（纯函数，不依赖存储 / 服务）
 *
 * 旧数据补齐、店铺名回填、黑名单过滤、市场 / 店铺 / 评分 / 分类筛选、
 * 关键词搜索、排序、分页与展示名兜底都在这里；路由入口见 `tab-seen-query.ts`。
 */

import type { TabSeenItem, TabTaskState } from './kinds/state'
import { filterSeenByKeyword, filterVisibleSeen, sortSeenProducts } from './kinds/tab-seen'
import { SHOP_CATEGORIES } from '../../utils/shopCategories'

export interface TabSeenQuery {
  offset?: number
  limit?: number
  sort?: string
  market?: string
  q?: string
  /** 店铺筛选：supplyId，'all' 或空表示全部 */
  shop?: string
  /** 评分筛选：'1'-'5'、'unrated'，'all' 或空表示全部 */
  rating?: string
  /** 店铺分类筛选：分类名、'__none__' 表示未分类，'all' 或空表示全部 */
  category?: string
}

/** 用于筛选的店铺记录（来自店铺表） */
export interface TabSeenShopInfo {
  supplyId?: string
  name?: string
  rating?: number
  category?: string
}

/** 店铺筛选下拉项 */
export interface TabSeenShopOption {
  supplyId: string
  name: string
  rating: number
  category: string
}

export interface TabSeenViewItem extends TabSeenItem {
  displayName: string
}

export interface TabSeenPage {
  markets: string[]
  /** 当前累计商品涉及的店铺（已排除黑名单），用于店铺筛选 */
  shops: TabSeenShopOption[]
  /** 当前累计商品涉及的店铺分类（按枚举顺序），用于分类筛选 */
  categories: string[]
  /** 当前累计商品涉及的店铺评分（降序），用于评分筛选 */
  ratings: number[]
  /** 是否存在未评分（店铺表无记录 / 无评分）的商品 */
  hasUnrated: boolean
  /** 是否存在未分类（店铺表无记录 / 分类为空）的商品 */
  hasUncategorized: boolean
  /** 未做筛选的总数，供「全部」选项展示 */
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

/** 纯构建：输入任务状态、黑名单、查询参数与店铺表，返回分页后的展示视图 */
export const buildTabSeenPage = (
  state: Pick<TabTaskState, 'seenProducts' | 'seenProductIds'>,
  createdAt: Date,
  blacklist: Iterable<string>,
  query: TabSeenQuery,
  shopRecords: TabSeenShopInfo[] = []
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

  // 店铺表按 supplyId 建索引；同一供应商标识重复时取列表里靠前（最近更新）的记录
  const shopBySupplyId = new Map<string, TabSeenShopInfo>()
  for (const shop of shopRecords) {
    const supplyId = (shop.supplyId || '').trim()
    if (!supplyId || shopBySupplyId.has(supplyId)) continue
    shopBySupplyId.set(supplyId, shop)
  }

  const shopFor = (item: TabSeenItem): TabSeenShopInfo | undefined => {
    const supplyId = (item.supplyId || '').trim()
    return supplyId ? shopBySupplyId.get(supplyId) : undefined
  }

  const categoryFor = (item: TabSeenItem): string => (shopFor(item)?.category || '').trim()

  const ratingFor = (item: TabSeenItem): number | null => {
    const rating = Number(shopFor(item)?.rating)
    return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null
  }

  // 市场筛选选项：从全量（已排除黑名单）记录里提取，按中文 locale 排序保证稳定
  const markets = Array.from(
    new Set(
      visibleProducts
        .map(item => (item.marketName || '').trim())
        .filter(name => name.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b, 'zh-CN'))

  // 店铺筛选选项：只列店铺表与当前任务商品列表的交集店铺（店铺表里没有记录的不进选项）
  const shopOptionsMap = new Map<string, TabSeenShopOption>()
  for (const item of visibleProducts) {
    const supplyId = (item.supplyId || '').trim()
    if (!supplyId || shopOptionsMap.has(supplyId)) continue
    const shop = shopBySupplyId.get(supplyId)
    if (!shop) continue
    shopOptionsMap.set(supplyId, {
      supplyId,
      name: (shop.name || '').trim() || (item.shopName || '').trim() || `店铺 ${supplyId}`,
      rating: ratingFor(item) ?? 0,
      category: categoryFor(item),
    })
  }
  const shops = Array.from(shopOptionsMap.values()).sort(
    (a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.supplyId.localeCompare(b.supplyId)
  )

  // 分类 / 评分筛选选项：只列出当前任务里实际出现过的值，避免下拉里大量空选项
  const categorySet = new Set<string>()
  let hasUncategorized = false
  const ratingSet = new Set<number>()
  let hasUnrated = false
  for (const item of visibleProducts) {
    const category = categoryFor(item)
    if (category) categorySet.add(category)
    else hasUncategorized = true

    const rating = ratingFor(item)
    if (rating !== null) ratingSet.add(rating)
    else hasUnrated = true
  }
  const knownCategories = new Set<string>(SHOP_CATEGORIES)
  const categories = [
    ...SHOP_CATEGORIES.filter(category => categorySet.has(category)),
    ...Array.from(categorySet)
      .filter(category => !knownCategories.has(category))
      .sort((a, b) => a.localeCompare(b, 'zh-CN')),
  ]
  const ratings = Array.from(ratingSet).sort((a, b) => b - a)

  const market = String(query.market || '').trim()
  let filteredProducts =
    market && market !== 'all'
      ? visibleProducts.filter(item => (item.marketName || '').trim() === market)
      : visibleProducts

  const shopFilter = String(query.shop || '').trim()
  if (shopFilter && shopFilter !== 'all') {
    filteredProducts = filteredProducts.filter(
      item => (item.supplyId || '').trim() === shopFilter
    )
  }

  const ratingFilter = String(query.rating || '').trim()
  if (ratingFilter && ratingFilter !== 'all') {
    if (ratingFilter === 'unrated') {
      filteredProducts = filteredProducts.filter(item => ratingFor(item) === null)
    } else {
      const target = Number(ratingFilter)
      if (Number.isInteger(target) && target >= 1 && target <= 5) {
        filteredProducts = filteredProducts.filter(item => ratingFor(item) === target)
      }
    }
  }

  const categoryFilter = String(query.category || '').trim()
  if (categoryFilter && categoryFilter !== 'all') {
    filteredProducts =
      categoryFilter === '__none__'
        ? filteredProducts.filter(item => !categoryFor(item))
        : filteredProducts.filter(item => categoryFor(item) === categoryFilter)
  }

  const keyword = String(query.q || '').trim()
  const searchedProducts = filterSeenByKeyword(filteredProducts, keyword)

  const sorted = sortSeenProducts(searchedProducts, String(query.sort || '').trim())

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
    shops,
    categories,
    ratings,
    hasUnrated,
    hasUncategorized,
    totalAll: visibleProducts.length,
    total: sorted.length,
    offset,
    limit,
    hasMore: offset + limit < sorted.length,
    items,
  }
}
