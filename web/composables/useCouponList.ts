import type { ApiResponse } from '@/types'
import type { CouponListItem, CouponListResult } from '@core'

/** 服务端返回的券列表（附带账号口径，供页面提示「未登录也能选券」） */
export interface CouponListPayload extends CouponListResult {
  /** 当前账号是否有登录态 */
  hasCredential: boolean
  account: { id: string; phone: string; title: string } | null
}

/** 券列表缓存时长：同一场活动的券 ID 不会在几分钟内变，避免每次开弹窗都打一次请求 */
const CACHE_TTL_MS = 5 * 60 * 1000

/**
 * 优惠券档位列表
 *
 * 用于创建优惠券监控前选券：一手券 ID 每天随活动变化，页面上不能写死。
 * 只做「拉取 + 缓存 + 错误提示」，不做轮询。
 */
export const useCouponList = () => {
  const coupons = ref<CouponListItem[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const hasCredential = ref(true)

  /** 上次成功拉取的时间（毫秒），用于缓存判断 */
  let loadedAt = 0

  const load = async (force = false): Promise<void> => {
    if (isLoading.value) return
    if (!force && coupons.value.length > 0 && Date.now() - loadedAt < CACHE_TTL_MS) return

    isLoading.value = true
    error.value = null

    try {
      const response = await $fetch<ApiResponse<CouponListPayload>>('/api/tab-monitor/coupons')

      if (response.success && response.data) {
        coupons.value = response.data.coupons || []
        hasCredential.value = response.data.hasCredential !== false
        loadedAt = Date.now()
        if (coupons.value.length === 0) {
          error.value = '当前活动没有可选的券，可手动填写券 ID'
        }
      } else {
        error.value = response.error?.message || '券列表加载失败，可手动填写券 ID'
      }
    } catch (err) {
      const responseMessage = (err as { data?: { error?: { message?: string } } })?.data?.error
        ?.message
      error.value = responseMessage || (err instanceof Error ? err.message : '券列表加载失败')
    } finally {
      isLoading.value = false
    }
  }

  /** 从列表里挑 800-400 档（创建「800-400」监控时的默认选项） */
  const findPreferred = (threshold = 800, reduce = 400): CouponListItem | undefined =>
    coupons.value.find(item => item.threshold === threshold && item.reduce === reduce)

  return {
    coupons,
    isLoading,
    error,
    hasCredential,
    load,
    findPreferred,
  }
}
