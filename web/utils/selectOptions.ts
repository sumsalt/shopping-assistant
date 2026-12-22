/**
 * 下拉选项常量（Tab 监控 / 价格监控 / 到货监控 / 订单续期共用）
 *
 * 统一放在这里，避免各对话框各写一份、时长档位逐渐漂移。
 */

/**
 * 任务时长的唯一档位表：3 小时、6 小时、12 小时、1 天、3 天、5 天、7 天、14 天
 *
 * 所有任务创建弹窗都必须用这一份，不要再各写一份数组，也不要再让用户直接填秒数。
 */
export const TASK_DURATION_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 3 * 60 * 60, label: '3 小时' },
  { value: 6 * 60 * 60, label: '6 小时' },
  { value: 12 * 60 * 60, label: '12 小时' },
  { value: 1 * 24 * 60 * 60, label: '1 天' },
  { value: 3 * 24 * 60 * 60, label: '3 天' },
  { value: 5 * 24 * 60 * 60, label: '5 天' },
  { value: 7 * 24 * 60 * 60, label: '7 天' },
  { value: 14 * 24 * 60 * 60, label: '14 天' },
]

/** 各任务类型的默认时长（秒） */
export const DEFAULT_DURATION_BY_KIND = {
  /** 到货监控：12 小时 */
  stock: 12 * 60 * 60,
  /** 价格监控：14 天 */
  price: 14 * 24 * 60 * 60,
  /** Tab 监控：7 天 */
  tab: 7 * 24 * 60 * 60,
  /** 订单续期：12 小时 */
  renew: 12 * 60 * 60,
} as const

/** 自动下单的支付方式：4 = 微信，1 = 支付宝 */
export const PAY_TOOL_OPTIONS: Array<{ value: '1' | '4'; label: string }> = [
  { value: '4', label: '微信' },
  { value: '1', label: '支付宝' },
]
