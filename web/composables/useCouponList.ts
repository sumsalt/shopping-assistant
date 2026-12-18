import type { ApiResponse } from '@core/contract'
import type { CouponListItem, CouponListResult } from '@core'

/** 服务端返回的券列表（附带账号口径，供页面提示「未登录也能选券」） */
export interface CouponListPayload extends CouponListResult {
  /** 当前账号是否有登录态 */
  hasCredential: boolean
  account: { id: string; phone: string; title: string } | null
}

/**
 * 券列表缓存时长
 *
 * 券按「18:00 ~ 次日 07:00」发放，卡在时段边界上时缓存过久会把「已结束」显示成
 * 「领取中」，因此只缓存 1 分钟；连续切换监控类型时仍能省掉重复请求。
 */
const CACHE_TTL_MS = 60 * 1000

/**
 * 优惠券档位列表
 *
 * 用于创建优惠券监控前选券：一手券 ID 每天随活动变化，页面上不能写死。
 * 只做「拉取 + 缓存 + 错误提示」，不做轮询。
 */
export const useCouponList = () => {
  const coupons = ref<CouponListItem[]>([])
  /** 服务端判定状态用的当前时间（毫秒），用来按同一时钟渲染「领取中 / 开领时间」 */
  const serverNow = ref(Date.now())
  /** 领取中的券 ID；空数组表示当前不在领券时间 */
  const activeCouponIds = ref<string[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const hasCredential = ref(true)

  /** 上次成功拉取的时间（毫秒），用于缓存判断 */
  let loadedAt = 0
  /** 上次成功拉取的模板 ID；切换活动模板时必须重新拉取 */
  let loadedTemplateId = ''
  /** 请求序号：快速切换模板时丢弃旧请求的返回，避免旧活动券覆盖新活动 */
  let requestSeq = 0

  const load = async (force = false, templateId = ''): Promise<void> => {
    const targetTemplateId = String(templateId ?? '').trim()
    const templateChanged = targetTemplateId !== loadedTemplateId
    if (
      !force &&
      !templateChanged &&
      coupons.value.length > 0 &&
      Date.now() - loadedAt < CACHE_TTL_MS
    ) {
      return
    }

    if (templateChanged) {
      coupons.value = []
      activeCouponIds.value = []
    }

    const seq = ++requestSeq
    isLoading.value = true
    error.value = null

    try {
      const query = targetTemplateId ? `?templateId=${encodeURIComponent(targetTemplateId)}` : ''
      const response = await $fetch<ApiResponse<CouponListPayload>>(`/api/tab-monitor/coupons${query}`)
      if (seq !== requestSeq) return

      if (response.success && response.data) {
        coupons.value = response.data.coupons || []
        activeCouponIds.value = response.data.activeCouponIds || []
        serverNow.value = response.data.now || Date.now()
        hasCredential.value = response.data.hasCredential !== false
        loadedAt = Date.now()
        loadedTemplateId = targetTemplateId
        if (coupons.value.length === 0) {
          error.value = '当前活动没有可选的券，可手动填写券 ID'
        }
      } else {
        error.value = response.error?.message || '券列表加载失败，可手动填写券 ID'
      }
    } catch (err) {
      if (seq !== requestSeq) return
      const responseMessage = (err as { data?: { error?: { message?: string } } })?.data?.error
        ?.message
      error.value = responseMessage || (err instanceof Error ? err.message : '券列表加载失败')
    } finally {
      if (seq === requestSeq) isLoading.value = false
    }
  }

  /** 从列表里挑 800-400 档（创建「800-400」监控时的默认选项） */
  const findPreferred = (threshold = 800, reduce = 400): CouponListItem | undefined =>
    coupons.value.find(item => item.threshold === threshold && item.reduce === reduce)

  return {
    coupons,
    activeCouponIds,
    serverNow,
    isLoading,
    error,
    hasCredential,
    load,
    findPreferred,
  }
}
