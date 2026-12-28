/**
 * 任务的共享契约
 *
 * 任务在服务端只有一种对外形状：TaskSummary。
 * 列表与详情都用 project() 产出同一份结构，前端只按这份结构渲染，
 * 不允许再手写一份 DTO。
 */

import type { AutoOrderView, OrderBrief } from './order'
import type { TaskTarget } from './platform'

/** 未绑定出口线路 / 网卡时的默认出口标识 */
export const DEFAULT_EGRESS_IP = 'default'

/** 任务种类 */
export type TaskKind = 'stock' | 'price' | 'tab' | 'renew' | 'timed-order'

/** 任务状态 */
export type TaskStatus = 'running' | 'stopped' | 'completed'

/** 3 折活动模板 ID：该模板商品更新快，默认更频繁地检测 */
export const THREE_OFF_TEMPLATE_ID = '108603'

/** Tab / 优惠券监控默认检测间隔（秒） */
export const DEFAULT_TAB_INTERVAL_SECONDS = 60

/** 3 折模板下默认检测间隔（秒） */
export const DEFAULT_TAB_THREE_OFF_INTERVAL_SECONDS = 30

/** 按活动模板 ID 取默认检测间隔：3 折模板 30 秒，其余 60 秒 */
export const defaultTabIntervalFor = (templateId?: string): number =>
  String(templateId || '').trim() === THREE_OFF_TEMPLATE_ID
    ? DEFAULT_TAB_THREE_OFF_INTERVAL_SECONDS
    : DEFAULT_TAB_INTERVAL_SECONDS

/** Tab / 优惠券监控默认每抓取多少次首页后执行一次全量抓取 */
export const DEFAULT_TAB_FULL_SCAN_EVERY = 30

/**
 * Tab 商品列表排序方式（与平台接口 sort 枚举一致）
 *
 * -1 是「全部」UI 态，不传给接口；其余值原样透传给平台列表接口。
 */
export const TAB_SORT = {
  /** 全部（UI 态，不传给接口） */
  ALL: -1,
  /** 综合 */
  NORMAL: 0,
  /** 爆款 */
  HOT: 1,
  /** 批发价升 */
  PRICE_ASC: 3,
  /** 批发价降 */
  PRICE_DESC: 4,
  /** 上新 */
  NEW: 5,
  /** 销量 */
  SALE: 6,
} as const

export type TabSortValue = (typeof TAB_SORT)[keyof typeof TAB_SORT]

/** 创建任务默认排序：爆款（1） */
export const DEFAULT_TAB_SORT: TabSortValue = TAB_SORT.HOT

/** 排序值归一：只接受平台枚举，未传或非法值回退默认（爆款） */
export const normalizeTabSort = (
  value: unknown,
  fallback: number = DEFAULT_TAB_SORT
): number => {
  if (value === undefined || value === null || String(value).trim() === '') return fallback
  const parsed = Number(value)
  return Object.values(TAB_SORT).includes(parsed as TabSortValue) ? parsed : fallback
}

/**
 * 专题商品列表排序方式（POST /goods/get_goods 的 sort 枚举）
 *
 * 实测有效取值 0~5：0 综合、1 销量、2 销量（并列项顺序与 1 不同）、
 * 3 批发价升、4 批发价降、5 上新；其余取值接口会静默回落到销量排序。
 */
export const SPECIAL_SORT = {
  /** 综合 */
  NORMAL: 0,
  /** 销量 */
  SALE: 1,
  /** 销量（并列项顺序与「销量」不同） */
  SALE_ALT: 2,
  /** 批发价升 */
  PRICE_ASC: 3,
  /** 批发价降 */
  PRICE_DESC: 4,
  /** 上新 */
  NEW: 5,
} as const

export type SpecialSortValue = (typeof SPECIAL_SORT)[keyof typeof SPECIAL_SORT]

/** 专题任务默认排序：综合（0） */
export const DEFAULT_SPECIAL_SORT: SpecialSortValue = SPECIAL_SORT.NORMAL

/** 专题排序值归一：只接受 0~5，未传或非法值回退默认（综合） */
export const normalizeSpecialSort = (
  value: unknown,
  fallback: number = DEFAULT_SPECIAL_SORT
): number => {
  if (value === undefined || value === null || String(value).trim() === '') return fallback
  const parsed = Number(value)
  return Object.values(SPECIAL_SORT).includes(parsed as SpecialSortValue) ? parsed : fallback
}

/** 语义色：价格涨 red / 跌 green，符合国内习惯 */
export type Tone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'up'
  | 'down'

/** 卡片上的小标签：自动下单、限定规格、累计新商品…… */
export interface TaskBadge {
  text: string
  tone: Tone
}

/** 卡片上的统计胶囊 */
export interface TaskStat {
  key: string
  label: string
  value: string | number
  tone?: Tone
}

/** 任务事件的统一类型 */
export type TaskEventType =
  | 'price.changed'
  | 'coupon.changed'
  | 'stock.arrived'
  | 'stock.sku_waiting'
  | 'tab.new_items'
  | 'order.created'
  | 'order.failed'
  | 'order.retrying'
  | 'order.missed'
  | 'renew.succeeded'
  | 'renew.finished'
  | 'error'

/**
 * 任务事件
 *
 * 所有「历史记录」都收敛成这一种结构：价格变化、优惠券变化、到货、新商品、
 * 下单成功/失败、续期成功/结束。前端只有一个事件列表组件。
 */
export interface TaskEvent {
  id: string
  type: TaskEventType
  /** 发生时间（毫秒时间戳） */
  at: number
  title: string
  detail?: string
  tone: Tone
  /** 邮件是否发送成功；未发邮件为 undefined */
  emailSent?: boolean
  orderSn?: string
  amount?: number
  /** 价格变化 */
  previousPrice?: number
  currentPrice?: number
  delta?: number
  deltaPercent?: number
  direction?: 'up' | 'down'
  /** 优惠券变化 */
  added?: Array<{ kind: string; label: string }>
  removed?: Array<{ kind: string; label: string }>
  /** Tab 新商品 */
  count?: number
  items?: Array<{ productId: string; productName: string; price?: number; productNo?: string }>
  /** 续期 */
  remainingBefore?: number
  expireAfter?: number
  verified?: boolean
}

/** 需要单独强调的提示（不进入事件流） */
export interface TaskNotice {
  type: 'sku_waiting' | 'no_stock' | 'order_failed' | 'uncertain' | 'collection_blocked'
  title: string
  detail?: string
  tone: Tone
}

/** 任务配置的只读投影 */
export interface TaskConfigView {
  /** 检测间隔（秒） */
  interval?: number
  /** 持续时长（秒） */
  duration?: number
  /** 价格通知条件 */
  notifyOn?: 'any' | 'drop' | 'rise'
  /** 最小变动金额 */
  minPriceDelta?: number
  /** 限定规格（到货任务） */
  skus?: string[] | null
  /** 到货 / 价格任务的监控通道：普通（自身轮询）/ 收藏夹（共享引擎订阅）；老任务缺省按普通 */
  channel?: 'normal' | 'collection'
  /** 自动下单配置 */
  autoOrder?: AutoOrderView | null
  /** Tab 监控每抓取多少次首页后执行一次全量抓取（默认 30 次） */
  fullScanEvery?: number
  /** 优惠券 ID（Tab 监控 source=coupon 时展示；与续期 source 语义不同，故独立字段） */
  couponId?: string
  /** 专题 ID（Tab 监控 source=special 时展示） */
  specialId?: string
  /** 续期任务来源 */
  source?: 'manual' | 'auto'
  /** 定时下单：计划执行时间（毫秒时间戳） */
  orderAt?: number
}

/**
 * 任务绑定的账号（创建任务时固化的凭证快照）
 *
 * 纯展示用途：运行中的任务不会因为「切换当前账号」而换号，
 * 这里把「它到底在用哪个号」显式暴露出来，避免用户误以为跟着当前账号走。
 */
export interface TaskAccountBrief {
  /** 账号记录 ID */
  id: string
  /** 展示标签：账号备注优先，否则「尾号 1234」 */
  label: string
  /** 是否为该用户当前的激活账号 */
  active: boolean
  /** 账号记录已被删除（凭证可能已失效） */
  missing?: boolean
}

/**
 * 手动全量抓取的状态（Tab 监控用）
 *
 * 卡片上的「全量抓取」按钮只负责排队，真正的抓取由运行中的监控循环执行，
 * 所以这里要暴露 pending / running 两个中间态，页面据此显示按钮进度。
 */
export interface TaskScanView {
  status: 'pending' | 'running' | 'done' | 'failed'
  /** 请求发起时间（毫秒时间戳） */
  requestedAt: number
  /** 实际开始抓取的时间 */
  startedAt?: number
  /** 抓取结束时间 */
  finishedAt?: number
  /** 本次抓到的商品总数 */
  scanned?: number
  /** 本次新记入记录的商品数 */
  added?: number
  /** 失败原因 */
  error?: string
}

/**
 * 任务列表/详情统一视图
 */
export interface TaskSummary {
  id: string
  kind: TaskKind
  status: TaskStatus
  /** ISO 时间字符串 */
  createdAt: string
  updatedAt?: string
  target: TaskTarget
  badges: TaskBadge[]
  stats: TaskStat[]
  config: TaskConfigView
  /** 最近事件（列表默认 5 条，详情返回全部） */
  events: TaskEvent[]
  order?: OrderBrief | null
  /** 买够才结束模式下：全部订单与累计件数 */
  orders?: OrderBrief[] | null
  orderedNum?: number
  notice?: TaskNotice | null
  lastError?: string
  /** 手动全量抓取状态；只有实现该能力的任务（Tab 监控）才有 */
  scan?: TaskScanView
  /** 绑定的请求账号；未选账号（匿名）或无凭证时为 undefined */
  account?: TaskAccountBrief
  /** 任务请求出口线路 key（绑定出口线路时为线路 key，否则为空） */
  egressKey?: string
  /** 任务请求出口网卡地址（旧的 localAddress 出口模式） */
  localAddress?: string
  /** 任务账号对应的出口 IP 标识（未绑定出口时为 default），与创建查重口径一致 */
  egressIp?: string
  /** 出口展示名（出口线路名称；默认出口 / 未匹配线路时回退 IP） */
  egressLabel?: string
}

/** 创建前查重结果里的同类任务摘要 */
export interface TaskDuplicateBrief {
  id: string
  productName?: string
  /** 任务账号的出口 IP（未绑定出口时为 default） */
  egressIp: string
  /** 出口展示名（出口线路名称 / 默认出口 / 未匹配线路时回退 IP） */
  egressLabel: string
}

/**
 * 创建前查重响应（价格 / 到货监控）
 *
 * sameEgress 非空表示当前账号出口已有同商品运行中任务，会拒绝创建；
 * otherEgress 非空表示其他出口已有同商品运行中任务，允许创建但前端需二次确认。
 */
export interface TaskDuplicateCheckPayload {
  currentEgressIp: string
  currentEgressLabel: string
  sameEgress: TaskDuplicateBrief[]
  otherEgress: TaskDuplicateBrief[]
}

/** 列表接口响应体 */
export interface TaskListPayload {
  tasks: TaskSummary[]
  total: number
  /** 本次请求入口的当前账号出口 IP（用于列表默认筛选当前出口） */
  currentEgressIp?: string
}

/** 创建/重启接口响应体 */
export interface TaskCreatedPayload {
  taskId: string
  task: TaskSummary
  message: string
}

/** 详情接口响应体 */
export interface TaskDetailPayload {
  task: TaskSummary
}

/** 事件类型 → 中文标签（前端与邮件共用） */
export const TASK_EVENT_LABELS: Record<TaskEventType, string> = {
  'price.changed': '价格变化',
  'coupon.changed': '优惠券变化',
  'stock.arrived': '到货',
  'stock.sku_waiting': '等待规格',
  'tab.new_items': '新商品',
  'order.created': '已下单',
  'order.failed': '下单失败',
  'order.retrying': '重试下单',
  'order.missed': '错过执行',
  'renew.succeeded': '已续期',
  'renew.finished': '已结束',
  error: '异常',
}
