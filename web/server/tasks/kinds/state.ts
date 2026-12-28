/**
 * 各任务（stock / price / tab / renew / timed-order）的业务状态（落盘结构 v2）
 *
 * 约束：
 * 1. 只放业务数据，不放凭证（凭证在 tasks.secret 列）；
 * 2. 所有字段都是 JSON 可序列化的；
 * 3. 历史兼容只在 migrate 阶段处理，运行期不再做 `?? []` 兜底；
 * 4. 事件列表是唯一的历史记录来源，列表/详情都从它投影。
 */

import type {
  AccountRef,
  AutoOrderPolicy,
  OrderBrief,
  ProductRef,
  TabRef,
  TaskEvent,
} from '@core/contract'

/**
 * 收藏夹通道的任务托管信息
 *
 * 仅作诊断展示：加收藏 / 删收藏 / 脏数据清理都由共享收藏夹引擎负责，
 * 任务本身不持有收藏夹账号，也不用这里的 collectId 做清理。
 */
export interface CollectionCustody {
  /** 商品货号（一手收藏按 goods_no 定位） */
  productNo: string
  /** 收藏条目 ID（创建时记录，便于排查） */
  collectId: string
  /**
   * 创建任务时的入口公网 IP（诊断用；收藏夹账号已固化为下面的 accountId）
   *
   * 老任务没有该字段。
   */
  entryIp?: string
  /**
   * 创建时选定的收藏夹账号 ID（按入口 IP 解析后固化）
   *
   * 老任务没有该字段，运行时回退全局默认收藏夹账号。
   */
  accountId?: string
  /**
   * 补收藏熔断标记
   *
   * 一手侧「显示已收藏、收藏夹列表却不返回」的商品，自动补收藏永远不可能成功。
   * 连续失败到阈值后写这里，任务卡片据此提示「需人工在 App 取消收藏后重新收藏」。
   * 恢复（人工处理或探针成功）后删除该字段。
   */
  blocked?: {
    /** 熔断时间戳 */
    at: number
    /** 连续失败次数 */
    attempts: number
    /** 给用户看的处理建议 */
    message: string
  }
}

/** 到货任务的落盘状态 */
export interface StockTaskState {
  product: ProductRef
  config: {
    interval: number
    duration: number
    /** 限定规格；为空表示全部规格 */
    skus?: string[]
    autoOrder?: AutoOrderPolicy
    /** 检测通道：normal=各自循环；collection=共享收藏夹循环 */
    channel?: 'normal' | 'collection'
  }
  /** 收藏夹通道的托管信息（仅 channel=collection 时有值） */
  collection?: CollectionCustody
  result: {
    checkCount: number
    errorCount: number
    detected: boolean
    matchedSkus?: string[]
    matchedSkuLabel?: string
    skuWaiting?: boolean
    emailSent?: boolean
    error?: string
    order?: OrderBrief
    /** 买够才结束模式下：累计买到的件数与全部订单 */
    orderedNum?: number
    orders?: OrderBrief[]
    orderError?: string
    orderStage?: string
    orderUncertain?: boolean
    orderAttempts?: number
  }
  events: TaskEvent[]
  /** 自动续期钩子的一次性守卫 */
  autoRenewTriggered?: boolean
}

/** 价格任务的落盘状态 */
export interface PriceTaskState {
  product: ProductRef
  config: {
    interval: number
    duration?: number
    notifyOn: 'any' | 'drop' | 'rise'
    minPriceDelta: number
    autoOrder?: AutoOrderPolicy
    /** 检测通道：normal=各自循环；collection=共享收藏夹循环 */
    channel?: 'normal' | 'collection'
  }
  /** 收藏夹通道的托管信息（仅 channel=collection 时有值） */
  collection?: CollectionCustody
  checkCount: number
  detectedCount: number
  /** 最近一次快照，用于列表展示与重启基线 */
  snapshot?: {
    productId: string
    productName: string
    productNo?: string
    productImage?: string
    shopPrice: number
    checkedAt: number
    /** 最近一轮的商品级库存状态（与价格同源），列表据此展示「有货/无货」 */
    inStock?: boolean
    /** 无货原因（缺货 / 已下架 / 已停售） */
    stockMessage?: string
    /** 重启后复用，避免把已有优惠券当成「新增」再提醒一次 */
    coupons?: Array<{ couponId: string; typeTitle: string; title: string }>
    couponsNew?: Array<{ couponId: string; threshold: number; reduce: number }>
  }
  order?: OrderBrief
  /** 买够才结束模式下：累计买到的件数与全部订单 */
  orderedNum?: number
  orders?: OrderBrief[]
  orderError?: string
  orderSkipped?: 'no_stock'
  lastError?: string
  events: TaskEvent[]
  autoRenewTriggered?: boolean
}

/** Tab 已见商品（与核心库 TabSeenProduct 对齐，独立声明避免 server 依赖核心实现） */
export interface TabSeenItem {
  productId: string
  productName: string
  productNo?: string
  shortName?: string
  price: number
  productImage?: string
  productUrl?: string
  supplyId?: string
  shopName?: string
  marketName?: string
  /** 抓取时的有货状态；老记录没有该字段，按未知处理 */
  inStock?: boolean
  /** ISO 字符串 */
  firstSeenAt: string
}

/** Tab 任务的落盘状态 */
export interface TabTaskState {
  tab: TabRef
  config: {
    /** 监控来源，老任务缺省视为 tab */
    source?: 'tab' | 'coupon' | 'special'
    /** 优惠券 ID（source=coupon 时必填） */
    couponId?: string
    /** 专题 ID（source=special 时必填） */
    specialId?: string
    /** 创建时选中的活动模板 ID（3 折模板默认 30 秒检测） */
    templateId?: string
    interval: number
    duration: number
    page?: number
    pageSize?: number
    /** 每抓取多少次首页后执行一次全量抓取，默认 30 次 */
    fullScanEvery?: number
    sort?: number
    minPrice?: number
    maxPrice?: number
    /** 累计新增多少件商品后提醒，默认 2 */
    minChangeCount?: number
    dailyResetEnabled?: boolean
    /** 每日重建时刻（HH:mm，支持分钟粒度），默认 ['04:00','16:40'] */
    dailyResetTimes?: string[]
    /** 旧配置：整点列表，仅 dailyResetTimes 缺省时生效 */
    dailyResetHours?: number[]
    /** 旧配置：单个整点，优先级最低 */
    dailyResetHour?: number
    /**
     * 折扣自动下单（Tab 监控专用）
     *
     * 每翻一页，折扣 ≤ maxDiscount 且未在本任务下过单的商品合并成一单，
     * 每个商品固定买 5 件。老任务没有该字段，按关闭处理。
     */
    autoOrder?: {
      enabled: boolean
      /** 折扣阈值（折），默认 1.1 */
      maxDiscount: number
    }
  }
  checkCount: number
  detectedCount: number
  currentTotal: number
  lastDetectedAt?: number
  seenProductIds?: string[]
  seenProducts?: TabSeenItem[]
  /** 任务内已成功自动下单的商品去重键（tabDedupeKey），避免同一商品重复下单 */
  orderedProductKeys?: string[]
  /**
   * 折扣自动下单被熔断的原因（登录失效 / 建单结果未知等不可重试错误）
   *
   * 有值时不再尝试自动下单，避免不确定结果时重复建单；重新发起任务会清空。
   */
  autoOrderBlocked?: string
  /**
   * 手动全量抓取状态（卡片按钮触发）
   *
   * 按钮只写 pending，由运行循环消费后改成 running / done / failed；
   * 抓取失败时页面数据保持原样，只把错误落在 error 上。
   */
  manualScan?: {
    status: 'pending' | 'running' | 'done' | 'failed'
    requestedAt: number
    startedAt?: number
    finishedAt?: number
    scanned?: number
    added?: number
    error?: string
  }
  /** 监控循环异常结束时的错误原因（引擎通过 onError 钩子写入） */
  lastError?: string
  events: TaskEvent[]
}

/** 续期任务的落盘状态 */export interface RenewTaskState {
  account: AccountRef
  source: 'manual' | 'auto'
  sourceTaskId?: string
  config: {
    duration: number
  }
  checkCount: number
  scannedCount: number
  /** 最近一次扫描到的待付款订单数（当前待付款单量） */
  waitPayCount?: number
  renewedCount: number
  skippedCount: number
  finishedCount: number
  lastError?: string
  lastScanAt?: number
  events: TaskEvent[]
  /** 已发「即将结束」提醒所对应的计时起点（createdAt 毫秒）；延长任务重置计时后会自动失效 */
  endingSoonNotifiedForCreatedAt?: number
  /** 上次尝试发提醒的时间（毫秒），用于发信失败后的节流重试 */
  endingSoonLastAttemptAt?: number
}

/**
 * 定时下单任务的落盘状态
 *
 * 到点后走自动下单链路（加购 → 结算 → 建单），没货 / 被抢完 / 商品下架这类
 * 「暂时买不到」的失败每 30 秒重试一次，最多 120 次；登录态失效、结果未知等
 * 不可重试的错误立即结束，由邮件通知用户到 App 核对。
 */
export interface TimedOrderTaskState {
  product: ProductRef
  config: {
    /** 计划执行时间（毫秒时间戳） */
    orderAt: number
    /** 购买件数 */
    num: number
    /** 限定规格；为空表示自动挑有货规格 */
    skus?: string[]
    /** 收货地址 ID；为空用账号默认地址 */
    addressId?: string
    /** 支付方式：1 支付宝 / 4 微信（只影响返回的支付参数，付款仍需人工完成） */
    payTool: '1' | '4'
  }
  /** waiting=等待到点 / ordering=正在下单 / retrying=没货等待重试 / success / failed */
  phase: 'waiting' | 'ordering' | 'retrying' | 'success' | 'failed'
  /** 实际发起下单的次数（含重启后的补偿执行与重试） */
  attemptCount: number
  /** 下一次重试的时间（毫秒时间戳）；仅 phase=retrying 时有值，重启恢复据此续跑 */
  nextRetryAt?: number
  /** 最近一次错误 */
  lastError?: string
  order?: OrderBrief
  events: TaskEvent[]
  /** 下单成功后自动续期钩子的一次性守卫 */
  autoRenewTriggered?: boolean
}
