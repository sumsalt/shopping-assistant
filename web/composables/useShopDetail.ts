import type { Ref } from 'vue'
import type { ApiResponse } from '@core/contract'
import type { ShopDetail, ShopGoodsPage } from '@core'

/** 服务端返回的店铺详情（一手资料 + 本地评分记录） */
export interface ShopDetailPayload {
  detail: ShopDetail
  /** 当前用户对该店铺的评分，0 = 未评分 */
  rating: number
  /** 本地评分记录（备注 / 更新于），未评分时为 null */
  shop: {
    id: string
    name: string
    rating: number
    note: string
    url: string
    supplyId: string
    marketName: string
    category: string
    image: string
    updatedAt: string
  } | null
}

/**
 * 店铺详情组合式函数
 *
 * 首屏一次拿到店铺资料 + 第一页商品；翻页只拉商品列表并在本地追加，
 * 不做轮询。详情属于低频人工查看，闸门走 manual（bypass）。
 */
export const useShopDetail = (supplyId: Ref<string>) => {
  const toast = useToast()

  const detail = ref<ShopDetail | null>(null)
  const rating = ref(0)
  /** 已保存的店铺备注（评分弹窗回显用） */
  const note = ref('')
  /** 已保存的店铺分类（评分弹窗回显用） */
  const category = ref('')
  const isLoading = ref(false)
  const isLoadingMore = ref(false)
  const error = ref<string | null>(null)
  const page = ref(1)

  const hasMore = computed(() => {
    if (!detail.value) return false
    return page.value < (detail.value.goodsPageTotal || 0)
  })

  const readErrorMessage = (err: unknown): string => {
    const responseMessage = (err as { data?: { error?: { message?: string } } })?.data?.error
      ?.message
    return responseMessage || (err instanceof Error ? err.message : '网络请求失败')
  }

  const fetchDetail = async (): Promise<void> => {
    const id = supplyId.value?.trim()
    if (!id) {
      error.value = '缺少供应商标识'
      return
    }

    isLoading.value = true
    error.value = null
    page.value = 1

    try {
      const response = await $fetch<ApiResponse<ShopDetailPayload>>(
        `/api/shops/${encodeURIComponent(id)}`
      )

      if (response.success && response.data) {
        detail.value = response.data.detail
        rating.value = response.data.rating
        note.value = response.data.shop?.note ?? ''
        category.value = response.data.shop?.category ?? ''
      } else {
        const errorMsg = response.error?.message || '店铺详情加载失败'
        error.value = errorMsg
        toast.error(errorMsg)
      }
    } catch (err) {
      const errorMsg = readErrorMessage(err)
      error.value = errorMsg
      toast.error(errorMsg)
    } finally {
      isLoading.value = false
    }
  }

  /** 加载下一页商品并追加到列表末尾 */
  const loadMore = async (): Promise<void> => {
    const id = supplyId.value?.trim()
    if (!id || !detail.value || isLoadingMore.value || !hasMore.value) return

    isLoadingMore.value = true
    const next = page.value + 1

    try {
      const response = await $fetch<ApiResponse<ShopGoodsPage>>(
        `/api/shops/${encodeURIComponent(id)}/goods`,
        { query: { page: String(next) } }
      )

      if (response.success && response.data) {
        const seen = new Set(detail.value.goods.map(item => item.productId))
        const appended = response.data.goods.filter(item => !seen.has(item.productId))
        detail.value = {
          ...detail.value,
          goods: [...detail.value.goods, ...appended],
          goodsTotal: response.data.total || detail.value.goodsTotal,
          goodsPageTotal: response.data.pageTotal || detail.value.goodsPageTotal,
        }
        page.value = next
      } else {
        toast.error(response.error?.message || '加载更多商品失败')
      }
    } catch (err) {
      toast.error(readErrorMessage(err))
    } finally {
      isLoadingMore.value = false
    }
  }

  return {
    detail,
    rating,
    note,
    category,
    isLoading,
    isLoadingMore,
    error,
    hasMore,
    /** 已加载到第几页（1 开始） */
    page,
    refresh: fetchDetail,
    loadMore,
  }
}
