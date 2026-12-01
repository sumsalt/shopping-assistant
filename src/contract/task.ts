/**
 * 任务的共享契约
 *
 * 任务在服务端只有一种对外形状：TaskSummary。
 * 列表与详情都用 project() 产出同一份结构，前端只按这份结构渲染，
 * 不允许再手写一份 DTO。
 */

import type { AutoOrderView, OrderBrief } from './order'
import type { TaskTarget } from './platform'

/** 任务种类 */
export type TaskKind = 'stock' | 'price' | 'tab' | 'renew' | 'timed-order'

/** 任务状态 */
export type TaskStatus = 'running' | 'stopped' | 'completed'

/** 语义色：价格涨 red / 跌 green，符合国内习惯 */
export type Tone =
  | 'neutral'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'up'
  | 'down'

/** 卡片上的小标签：自动下单、限定规格、逐轮对比…… */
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

/**
 * 一手的商品级库存状态位
 *
 * 收藏夹列表（collection_list）与商品详情（get_goods_info_v2）共用同一套字段名，
 * 但两个接口的刷新节奏不同，实际取值可能不一致——这正是需要采样对比的地方。
 */
export interface GoodsStockFlags {
  /** 是否缺货：1 缺货 / 0 有货 */
  is_stockout?: string
  /** 是否在售：1 在售 / 0 停售 */
  is_on_sale?: string
  /** 商品状态：1 正常 / 2 断货（下架看 is_apply_replenishment） */
  goods_status?: string
  /** 是否有货标记：1 有货（详情接口额外返回） */
  goods_in_stock?: string
  /** 是否补货中：1 补货中 / 2 未补货 */
  is_replenish?: string
  /** 商品可售状态：1 正常 / 2 断货 / 3 售罄 / 4 下架（售罄唯一可辨识字段） */
  is_apply_replenishment?: string
  /** 一手内部购买状态机（详情接口返回） */
  buy_status?: string
  /** 是否满足起订量（详情接口返回） */
  enough_number?: string
  /** 限购数量，-1 表示不限购 */
  restriction_number?: number
}

/** 单条规格的两级库存快照 */
export interface SkuStockSample {
  skuId: string
  color: string
  size: string
  /** 总库存（一手 stock） */
  stock: number
  /** 可售库存（一手 sale_stock） */
  saleStock: number
  /** 该规格是否可下单（saleStock > 0） */
  inStock: boolean
}

/**
 * 「收藏夹说有货、下单说没货」的现场采样
 *
 * 两侧数据原样保留，用于事后分析商品级状态位与规格级可售库存的口径差异。
 * 只存分析必需字段，不落整份详情响应（图集/优惠券等与该问题无关）。
 */
export interface StockVarianceSample {
  at: number
  productId: string
  productNo: string
  productName: string
  /** 收藏夹侧（触发源） */
  collection: {
    inStock: boolean
    message: string
    price: number
    collectId: string
    flags: GoodsStockFlags
  }
  /** 商品详情侧（下单预检） */
  goods: {
    inStock: boolean
    stockMessage: string
    flags: GoodsStockFlags
    restrictionNumber: number
    /** 一手的销售/发货文案（详情接口 sale_note），判断补货状态用 */
    saleNote?: string
    skuTotal: number
    skuInStock: number
    /** 全部规格总库存之和 */
    stockSum: number
    /** 全部规格可售库存之和 */
    saleStockSum: number
    skus: SkuStockSample[]
  }
  /** 下单失败阶段与原始文案 */
  stage: string
  message: string
}

/** 任务事件的统一类型 */
export type TaskEventType =
  | 'price.changed'
  | 'coupon.changed'
  | 'stock.arrived'
  | 'stock.sku_waiting'
  | 'stock.variance'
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
  /** 库存口径不一致的现场采样（仅 stock.variance 事件携带） */
  diagnostics?: StockVarianceSample
}

/** 需要单独强调的提示（不进入事件流） */
export interface TaskNotice {
  type: 'sku_waiting' | 'no_stock' | 'order_failed' | 'uncertain'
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
  /** Tab 模式 */
  mode?: 'accumulate' | 'diff'
  /** 优惠券 ID（Tab 监控 source=coupon 时展示；与续期 source 语义不同，故独立字段） */
  couponId?: string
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
}

/** 列表接口响应体 */
export interface TaskListPayload {
  tasks: TaskSummary[]
  total: number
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
  'stock.variance': '库存不一致',
  'tab.new_items': '新商品',
  'order.created': '已下单',
  'order.failed': '下单失败',
  'order.retrying': '重试下单',
  'order.missed': '错过执行',
  'renew.succeeded': '已续期',
  'renew.finished': '已结束',
  error: '异常',
}
