import type { ApiResponse } from '@core/contract'
import type { TemplateTabItem, TemplateTabListResult } from '@core'

/** 服务端返回的活动模板 Tab 列表（附带账号口径） */
export interface TemplateTabListPayload extends TemplateTabListResult {
  /** 当前账号是否有登录态 */
  hasCredential: boolean
  account: { id: string; phone: string; title: string } | null
}

/**
 * 模板 Tab 列表缓存时长
 *
 * Tab 列表随活动模板调整，不像券按天换 ID；缓存 5 分钟避免反复切换监控类型时重复请求。
 */
const CACHE_TTL_MS = 5 * 60 * 1000

/**
 * 活动模板分类 Tab 列表
 *
 * 用于创建 Tab 监控前选 Tab：先选活动模板（templateId），再实时拉取该活动的 tabList。
 * 只做「拉取 + 缓存 + 错误提示」，不做轮询。
 */
export const useTemplateTabs = () => {
  const tabs = ref<TemplateTabItem[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const hasCredential = ref(true)

  /** 上次成功拉取的时间（毫秒），用于缓存判断 */
  let loadedAt = 0
  /** 上次成功拉取的模板 ID；切换活动模板时必须重新拉取 */
  let loadedTemplateId = ''
  /** 请求序号：快速切换模板时丢弃旧请求的返回，避免旧活动 Tab 覆盖新活动 */
  let requestSeq = 0

  const load = async (force = false, templateId = ''): Promise<void> => {
    const targetTemplateId = String(templateId ?? '').trim()
    const templateChanged = targetTemplateId !== loadedTemplateId
    if (
      !force &&
      !templateChanged &&
      tabs.value.length > 0 &&
      Date.now() - loadedAt < CACHE_TTL_MS
    ) {
      return
    }

    if (templateChanged) {
      tabs.value = []
    }

    const seq = ++requestSeq
    isLoading.value = true
    error.value = null

    try {
      const query = targetTemplateId ? `?templateId=${encodeURIComponent(targetTemplateId)}` : ''
      const response = await $fetch<ApiResponse<TemplateTabListPayload>>(`/api/tab-monitor/tabs${query}`)
      if (seq !== requestSeq) return

      if (response.success && response.data) {
        tabs.value = response.data.tabs || []
        hasCredential.value = response.data.hasCredential !== false
        loadedAt = Date.now()
        loadedTemplateId = targetTemplateId
        if (tabs.value.length === 0) {
          error.value = '当前活动模板没有可选的分类 Tab，可手动填写 Tab ID'
        }
      } else {
        error.value = response.error?.message || 'Tab 列表加载失败，可手动填写 Tab ID'
      }
    } catch (err) {
      if (seq !== requestSeq) return
      const responseMessage = (err as { data?: { error?: { message?: string } } })?.data?.error
        ?.message
      error.value = responseMessage || (err instanceof Error ? err.message : 'Tab 列表加载失败')
    } finally {
      if (seq === requestSeq) isLoading.value = false
    }
  }

  return {
    tabs,
    isLoading,
    error,
    hasCredential,
    load,
  }
}
