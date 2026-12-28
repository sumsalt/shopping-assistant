/**
 * Tab 监控任务管理组合式函数
 */

import { defaultTabIntervalFor } from '@core/contract'
import { useTaskSubmit } from './useTaskSubmit'

// Tab 监控配置类型
interface TabMonitorConfig {
  tabId: string
  tabName: string
  interval?: number
  duration?: number
  page?: number
  pageSize?: number
  /** 每抓取多少次首页后执行一次全量抓取，默认 30 次 */
  fullScanEvery?: number
  /** 活动模板 ID（3 折模板 108603 下默认 30 秒检测） */
  templateId?: string
  sort?: number
  minPrice?: number
  maxPrice?: number
  minChangeCount?: number
  /** 每日重建时刻列表（HH:mm，可多个），默认 ['04:00','16:40'] */
  dailyResetTimes?: string[]
  /** 监控来源：tab（默认）/ coupon 优惠券 / special 专题 */
  source?: 'tab' | 'coupon' | 'special'
  /** 优惠券 ID（source=coupon 时必填） */
  couponId?: string
  /** 专题 ID（source=special 时必填） */
  specialId?: string
  /** 折扣自动下单：折扣 ≤ maxDiscount（折）时按页合并下单 */
  autoOrder?: { enabled: boolean; maxDiscount?: number }
}

// 创建任务响应类型
interface CreateTabTaskResponse {
  taskId: string
  status: string
  message: string
  tabId: string
  tabName: string
  interval: number
  duration: number
}

// 任务状态响应类型
interface TabTaskStatusResponse {
  id: string
  status: 'running' | 'stopped' | 'completed'
  tabId: string
  tabName: string
  config: TabMonitorConfig
  createdAt: Date
  checkCount: number
  detectedCount: number
  currentTotal: number
  lastDetectedAt?: Date
}

/**
 * Tab 监控任务管理组合式函数
 */
export const useTabMonitor = () => {
  const { user, checkAuth } = useAuth()
  const toast = useToast()
  const { isLoading, error, submit, fetchStatus } = useTaskSubmit()
  const { confirmMonitorEgress } = useEgressConfirm()

  /**
   * 创建 Tab 监控任务
   */
  const createTabMonitorTask = async (
    config: TabMonitorConfig
  ): Promise<string | null> => {
    // 确保用户已登录
    await checkAuth()

    if (!user.value || !user.value.email) {
      toast.warning('请先登录并配置邮箱地址')
      return null
    }

    // 代理出口入口创建时二次确认：Tab 监控高频抓取，优先引导创建到主服务器出口
    const egressChoice = await confirmMonitorEgress({ taskLabel: 'Tab 监控', preferMain: true })
    if (!egressChoice) {
      return null
    }

    const isCoupon = config.source === 'coupon'
    const isSpecial = config.source === 'special'

    // 构建监控配置
    const monitorConfig: TabMonitorConfig = {
      tabId: config.tabId,
      tabName: config.tabName,
      interval:
        config.interval ||
        (isSpecial ? 60 : defaultTabIntervalFor(config.templateId)), // 默认 60 秒（3 折模板 30 秒）
      duration: config.duration || 7 * 24 * 60 * 60, // 默认 7 天
      page: config.page || 1,
      // 优惠券接口抓包每页 40 条，默认按 40；专题按 40；Tab 维持 20
      pageSize: config.pageSize || (isCoupon || isSpecial ? 40 : 20),
      ...(config.fullScanEvery ? { fullScanEvery: config.fullScanEvery } : {}),
      ...(config.templateId ? { templateId: config.templateId } : {}),
      sort: config.sort ?? (isCoupon || isSpecial ? 0 : 1),
      minPrice: config.minPrice || 0,
      maxPrice: config.maxPrice || 0,
      minChangeCount: config.minChangeCount || 2,
      ...(config.dailyResetTimes && config.dailyResetTimes.length > 0
        ? { dailyResetTimes: config.dailyResetTimes }
        : {}),
      ...(isCoupon ? { source: 'coupon' as const, couponId: config.couponId ?? config.tabId } : {}),
      ...(isSpecial
        ? { source: 'special' as const, specialId: config.specialId ?? config.tabId }
        : {}),
      ...(config.autoOrder ? { autoOrder: config.autoOrder } : {}),
    }

    const data = await submit<CreateTabTaskResponse>(
      '/api/tab-monitor/create',
      {
        tabId: config.tabId,
        tabName: config.tabName,
        config: monitorConfig,
        recipient: user.value.email,
      },
      {
        successMessage: `已创建 Tab 监控任务: ${config.tabName}${
          egressChoice.egressKey ? '（主服务器出口）' : ''
        }`,
        failureMessage: '创建任务失败',
        ...(egressChoice.egressKey ? { headers: { 'x-egress': egressChoice.egressKey } } : {}),
      }
    )

    return data?.taskId ?? null
  }

  /**
   * 查询任务状态
   */
  const getTaskStatus = (taskId: string): Promise<TabTaskStatusResponse | null> =>
    fetchStatus<TabTaskStatusResponse>('/api/tab-monitor/status', taskId)

  return {
    // 状态
    isLoading,
    error,

    // 方法
    createTabMonitorTask,
    getTaskStatus,
  }
}
