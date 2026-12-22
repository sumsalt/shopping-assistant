/**
 * Tab 任务「累计商品」分页查询
 *
 * 与任务列表解耦：列表页只需要 TaskSummary，这个接口只在打开弹窗时调用。
 */

import type { ApiResponse } from '@core/contract'
import { useToast } from '@/composables/useToast'

export interface TabSeenProductItem {
  productId: string
  productName: string
  displayName?: string
  shortName?: string
  productNo?: string
  price: number
  /** 原价（划线价/门市价，高于现价时可算折扣） */
  originalPrice?: number
  productImage?: string
  productUrl?: string
  supplyId?: string
  shopName?: string
  marketName?: string
  /** 抓取时的收藏状态：'0' 未收藏、非 0 已收藏、undefined 未知（老记录） */
  collectId?: string
  /** 抓取时的有货状态；false 无货、true 有货、undefined 未知（老记录，不显示标记） */
  inStock?: boolean
  firstSeenAt: string
}

/** 店铺筛选选项（按当前任务累计商品实际涉及的店铺生成） */
export interface TabSeenShopOption {
  supplyId: string
  name: string
  rating: number
  category: string
}

export interface TabSeenListResponse {
  taskId: string
  tabName: string
  /** 当前任务累计商品涉及的市场（已排除黑名单、去重排序），用于筛选下拉 */
  markets: string[]
  /** 当前任务累计商品涉及的店铺，用于店铺筛选 */
  shops: TabSeenShopOption[]
  /** 当前任务累计商品涉及的店铺分类（按枚举顺序） */
  categories: string[]
  /** 当前任务累计商品涉及的店铺评分（降序） */
  ratings: number[]
  /** 是否有未评分的商品（店铺表无记录/无评分） */
  hasUnrated: boolean
  /** 是否有未分类的商品（店铺表无记录/分类为空） */
  hasUncategorized: boolean
  /** 未做筛选的总数 */
  totalAll: number
  total: number
  offset: number
  limit: number
  hasMore: boolean
  items: TabSeenProductItem[]
}

export type TabSeenSort = 'recent' | 'discount' | 'priceAsc' | 'priceDesc'

export interface TabSeenQueryParams {
  offset?: number
  limit?: number
  sort?: TabSeenSort
  market?: string
  keyword?: string
  shop?: string
  rating?: string
  category?: string
}

export const useTabSeen = () => {
  const toast = useToast()

  const fetchSeenProducts = async (
    taskId: string,
    params: TabSeenQueryParams = {}
  ): Promise<TabSeenListResponse | null> => {
    try {
      const response = await $fetch<ApiResponse<TabSeenListResponse>>('/api/tab-monitor/seen', {
        query: {
          taskId,
          offset: params.offset ?? 0,
          limit: params.limit ?? 50,
          sort: params.sort ?? 'recent',
          market: params.market ?? 'all',
          q: params.keyword ?? '',
          shop: params.shop ?? 'all',
          rating: params.rating ?? 'all',
          category: params.category ?? 'all',
        },
      })
      if (response.success && response.data) return response.data

      toast.error(response.error?.message || '加载累计商品失败')
      return null
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      return null
    }
  }

  return { fetchSeenProducts }
}
