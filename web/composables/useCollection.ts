import type { Ref } from 'vue'
import type { ApiResponse } from '@core/contract'

/** 本次查询使用的账号摘要（脱敏） */
export interface CollectionAccount {
  id: string
  phone: string
  /** 显示标题；为空时展示手机号 */
  title: string
}

// 收藏夹商品类型
interface CollectionItem {
  productId: string
  productName: string
  brandName: string
  productNo: string
  inStock: boolean
  price: number
  productUrl: string
  productImage: string
  marketName: string
  salesOf7: number
  message: string
  collectId: string
}

// 收藏夹查询结果
interface CollectionResult {
  inStockItems: CollectionItem[]
  outOfStockItems: CollectionItem[]
  total: number
  inStockCount: number
  outOfStockCount: number
  page: number
  pageSize: number
  hasMore: boolean
  /** 本次查询使用的账号；未选中账号时为 null */
  account?: CollectionAccount | null
}

/**
 * 追加去重：同一 collectId 只保留第一次出现的条目
 *
 * 收藏夹按收藏时间倒序，翻页期间新增收藏会把旧商品挤到下一页，
 * 原样 concat 会出现重复卡片和错位的 key。
 */
const mergeById = (prev: CollectionItem[], next: CollectionItem[]): CollectionItem[] => {
  const seen = new Set(prev.map(item => item.collectId))
  return [...prev, ...next.filter(item => !seen.has(item.collectId))]
}

/**
 * 收藏夹管理组合式函数
 *
 * @param accountId 指定账号 ID（通常来自路由 query）；为空时查看当前账号的收藏夹
 */
export const useCollection = (accountId?: Ref<string | null>) => {
  const requestedAccountId = computed(() => accountId?.value?.trim() || null)
  const toast = useToast()
  const router = useRouter()

  // 收藏夹状态
  const collectionResult = ref<CollectionResult | null>(null)
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  // 分页状态
  const currentPage = ref(1)
  const pageSize = ref(20)
  const hasMore = ref(false)

  // 所有已加载的商品
  const allInStockItems = ref<CollectionItem[]>([])
  const allOutOfStockItems = ref<CollectionItem[]>([])

  /**
   * 查询收藏夹
   */
  const fetchCollection = async (page: number = 1, append: boolean = false): Promise<CollectionResult | null> => {
    isLoading.value = true
    error.value = null

    try {
      // 收藏夹需要登录态：不传 accountId 时服务端按当前账号取快照
      const response = await $fetch<ApiResponse<CollectionResult>>('/api/collection', {
        query: {
          page: String(page),
          pageSize: String(pageSize.value),
          ...(requestedAccountId.value ? { accountId: requestedAccountId.value } : {}),
        },
      })

      if (response.success && response.data) {
        collectionResult.value = response.data
        currentPage.value = page
        hasMore.value = response.data.hasMore

        // 累加或重置商品列表
        if (append) {
          // 翻页期间新增收藏会把旧商品往后挤，第二页可能重复第一页末尾的条目
          allInStockItems.value = mergeById(
            allInStockItems.value,
            response.data.inStockItems
          )
          allOutOfStockItems.value = mergeById(
            allOutOfStockItems.value,
            response.data.outOfStockItems
          )
        } else {
          allInStockItems.value = response.data.inStockItems
          allOutOfStockItems.value = response.data.outOfStockItems
        }

        return response.data
      } else {
        const errorMsg = response.error?.message || '查询失败'
        error.value = errorMsg
        toast.error(errorMsg)
        return null
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : '网络请求失败'
      error.value = errorMsg
      toast.error(errorMsg)
      return null
    } finally {
      isLoading.value = false
    }
  }

  /**
   * 刷新收藏夹
   */
  const refresh = async () => {
    currentPage.value = 1
    allInStockItems.value = []
    allOutOfStockItems.value = []
    await fetchCollection(1, false)
  }

  /**
   * 加载更多
   */
  const loadMore = async () => {
    if (!hasMore.value || isLoading.value) {
      return
    }
    await fetchCollection(currentPage.value + 1, true)
  }

  /**
   * 跳转到商品详情页（按 goods_id）
   */
  const goToProductDetail = (productId: string) => {
    router.push(`/stock/${productId}`)
  }

  /**
   * 重置状态
   */
  const reset = () => {
    collectionResult.value = null
    error.value = null
    currentPage.value = 1
    hasMore.value = false
    allInStockItems.value = []
    allOutOfStockItems.value = []
  }

  return {
    // 状态
    collectionResult,
    isLoading,
    error,
    currentPage,
    pageSize,
    hasMore,
    allInStockItems,
    allOutOfStockItems,

    // 方法
    fetchCollection,
    refresh,
    loadMore,
    goToProductDetail,
    reset,
  }
}
