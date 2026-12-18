import type { Ref } from 'vue'
import type { ApiResponse } from '@core/contract'
import type { OrderDetail } from '@core'
import type { OrderAccount } from './useOrders'

/** 服务端返回的订单详情数据 */
export interface OrderDetailPayload extends OrderDetail {
  /** 本次查询使用的账号；未选中账号时为 null */
  account?: OrderAccount | null
}

/**
 * 订单详情组合式函数
 *
 * 一次拉全量字段（地址 / 优惠 / 运费 / 包裹），不做分段请求。
 * 详情是低频人工查看，不做轮询。
 */
export const useOrderDetail = (
  orderSn: Ref<string>,
  accountId?: Ref<string | null>
) => {
  const toast = useToast()

  const detail = ref<OrderDetailPayload | null>(null)
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  const fetchDetail = async (): Promise<void> => {
    const sn = orderSn.value?.trim()
    if (!sn) {
      error.value = '缺少订单号'
      return
    }

    isLoading.value = true
    error.value = null

    try {
      const query: Record<string, string> = {}
      const account = accountId?.value?.trim()
      if (account) {
        query.accountId = account
      }

      const response = await $fetch<ApiResponse<OrderDetailPayload>>(
        `/api/orders/${encodeURIComponent(sn)}`,
        { query }
      )

      if (response.success && response.data) {
        detail.value = response.data
      } else {
        const errorMsg = response.error?.message || '订单详情加载失败'
        error.value = errorMsg
        toast.error(errorMsg)
      }
    } catch (err) {
      // Nuxt $fetch 会把服务端响应体挂在 data 上，优先用它给出具体原因
      const responseMessage = (err as { data?: { error?: { message?: string } } })?.data?.error?.message
      const errorMsg = responseMessage || (err instanceof Error ? err.message : '网络请求失败')
      error.value = errorMsg
      toast.error(errorMsg)
    } finally {
      isLoading.value = false
    }
  }

  return {
    detail,
    isLoading,
    error,
    refresh: fetchDetail,
  }
}
