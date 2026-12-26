/**
 * 任务引擎契约
 *
 * 每个任务种类只实现一个 TaskKindDefinition：
 *   create  —— 校验输入、建立基线，返回落盘状态
 *   run     —— 启动监控循环，返回 controller + promise
 *   project —— 把记录投影成统一 TaskSummary（纯函数）
 *   restart / restore / uniqueness —— 可选钩子
 *
 * 列表视图、详情视图、创建响应都由引擎统一生成，kind 不再各写一份。
 */

import type {
  AdapterConfig,
  TaskDuplicateCheckPayload,
  TaskEvent,
  TaskKind,
  TaskStatus,
  TaskSummary,
} from '@core/contract'

/** 任务记录：内存态 = 落盘字段 + 运行时 controller */
export interface TaskRecordBase<S = unknown> {
  id: string
  kind: TaskKind
  userId: string
  userEmail: string
  status: TaskStatus
  createdAt: Date
  updatedAt: Date
  /** payload schema 版本，与 definition.version 对应 */
  version: number
  /** 业务状态（落 payload） */
  state: S
  /** 创建时固化的账号 ID（自动续期钩子用，可缺失） */
  accountId?: string
  /** 请求凭证（只进 secret 列，project 永远拿不到） */
  secret?: AdapterConfig
  /** 仅内存 */
  controller?: AbortController
}

/** 请求入口信息（由 HTTP 层解析，任务只读不信任前端） */
export interface TaskIngress {
  /** 用户访问用的公网 IP；识别不到为空 */
  publicIp: string
  /** 对应本机网卡地址 */
  localAddress: string
}

/** 创建前查重入参（按商品 + 入口比对运行中任务） */
export interface TaskDuplicateCheckInput<S> {
  product: { productId?: string; productNo?: string }
  userId: string
  entryKey: string
  all: TaskRecordBase<S>[]
}

/** 创建输入 */
export interface TaskCreateInput {
  body: any
  user: { username: string; email: string }
  /** 服务端解析出的账号 ID；没有账号时为空串 */
  accountId: string
  /** 服务端解析出的凭证；匿名模式为空配置，收藏夹通道无凭证时为空 */
  secret?: AdapterConfig
  /** 本次请求的入口信息（收藏夹通道按入口选择账号） */
  ingress?: TaskIngress
}

/** 运行上下文 */
export interface TaskRunContext {
  /** 立即落盘 / 节流落盘 */
  save(mode?: 'now' | 'soon'): void
  /** 是否重启后续跑（用于保留已见集合、统计） */
  resume: boolean
  /** 续跑时的剩余时长（秒）；新任务为空，由 state.config.duration 决定 */
  durationSeconds?: number
  /** 运行日志（统一带任务前缀） */
  log(message: string, level?: 'info' | 'warn' | 'error'): void
}

/** 运行结果：由 service 交给 registry.launch 统一收尾 */
export interface TaskRunner {
  controller: AbortController
  promise: Promise<unknown>
}

/** 投影选项 */
export interface TaskProjectOptions {
  /** 详情：返回全部事件；列表：只返回最近 5 条 */
  full?: boolean
  /** 本次请求入口的当前账号 ID，用于给任务账号打「当前」标记 */
  activeAccountId?: string
}

/** 收藏夹补收藏熔断通知（收藏夹服务层发出，任务层只消费） */
export interface CollectionBlockNotice {
  /** true=熔断，false=已恢复 */
  blocked: boolean
  productNo: string
  accountId: string
  /** 连续失败次数（恢复时传 0） */
  attempts: number
  /** 熔断时间戳（恢复时为 0） */
  blockedAt: number
  message: string
}

/** 任务种类定义 */
export interface TaskKindDefinition<S> {
  kind: TaskKind
  label: string
  /** 当前 payload schema 版本 */
  version: number

  /**
   * 解析「用哪个账号创建」
   *
   * 跟随当前激活账号：有凭证就带、匿名模式则回退匿名配置。
   * 是否需要登录态由任务在自己的 create/resolveAccount 里按业务校验。
   */
  resolveAccount(input: {
    body: any
    user: { username: string; email: string }
    /** 本次请求的入口；当前账号按入口区分，解析时必须带上 */
    ingress?: TaskIngress
  }): { accountId: string; secret?: AdapterConfig; hasCredential: boolean }

  /**
   * 重新发起时解析账号（可选）
   *
   * 实现后，restart 会用它的结果替换原任务的 accountId/secret，让任务跟随当前激活账号。
   * 不实现则沿用原任务账号——订单续期即如此：它的账号是"要续期哪个账号的订单"，
   * 不能随当前激活账号漂移。
   *
   * 各任务通常直接委托 resolveCurrentTaskAccount，并重放自己 create 时的登录态校验。
   */
  resolveRestartAccount?(input: {
    record: TaskRecordBase<S>
    user: { username: string; email: string }
    ingress?: TaskIngress
  }): { accountId: string; secret?: AdapterConfig; hasCredential: boolean }

  /** 校验输入 + 建立初始状态（可发一次基线请求） */
  create(input: TaskCreateInput): Promise<{ state: S }> | { state: S }

  /** 启动循环。实现里不得自己持有 Map / 落盘，只能通过 ctx.save */
  run(record: TaskRecordBase<S>, ctx: TaskRunContext): TaskRunner

  /** 唯一视图投影：列表与详情共用，纯函数 */
  project(record: TaskRecordBase<S>, options?: TaskProjectOptions): TaskSummary

  /** 重新发起：以原任务为模板生成新状态（入口用于把任务归属到当前入口） */
  restart(record: TaskRecordBase<S>, options?: { ingress?: TaskIngress }): { state: S }

  /**
   * 手动全量抓取（可选）
   *
   * 只负责把「请抓一次全量」的标记写进 state，真正的抓取由运行中的循环消费执行；
   * 未实现的任务在 service 层直接拒绝，不会出现「点了没反应」。
   */
  requestFullScan?(record: TaskRecordBase<S>): void

  /** 任务时长（秒），用于重启后计算剩余时长；undefined 表示不限时 */
  durationOf(record: TaskRecordBase<S>): number | undefined

  /** 创建前查重（抛 TaskApiError） */
  uniqueness?(record: TaskRecordBase<S>, all: TaskRecordBase<S>[]): void

  /**
   * 创建前重复检查（可选）
   *
   * 返回同入口 / 其他入口的运行中重复任务，前端据此决定拒绝还是二次确认。
   * 只做查询不抛重复异常，真正的同入口拦截由 uniqueness 负责。
   */
  findDuplicates?(input: TaskDuplicateCheckInput<S>): TaskDuplicateCheckPayload

  /** 重启时是否删除原任务 */
  removeOriginalOnRestart?: boolean

  /**
   * 删除任务前的清理钩子（如收藏夹通道取消收藏、注销共享引擎订阅）。
   * 在 service.remove 调用，失败不应阻止任务删除。
   */
  onRemove?(record: TaskRecordBase<S>): void | Promise<void>

  /**
   * 重新发起时重置任务时长（可选）
   *
   * 由 service.extend 在「同 record 上按新时长重启」前调用，种类负责改自己的
   * state.config.duration；未实现的任务不支持延长时长。
   */
  extend?(record: TaskRecordBase<S>, durationSeconds: number): void

  /**
   * 循环异常结束时的业务收尾（可选）
   *
   * 引擎只负责把任务状态改为 stopped 并落盘；错误字段写到哪里由种类决定
   * （如到货写 result.error，价格写 state.lastError）。
   */
  onError?(record: TaskRecordBase<S>, error: unknown): void

  /**
   * 收藏夹补收藏熔断状态变化（可选）
   *
   * 订阅了共享收藏夹通道的任务在熔断 / 恢复时收到通知，负责把标记写进自己的
   * state.collection（任务卡片据此展示处理提示）。
   */
  onCollectionBlocked?(record: TaskRecordBase<S>, event: CollectionBlockNotice): void

  /**
   * 重启后续跑前的校正：
   * 返回 false 表示不续跑（已到期 / 已下单 / 结果未知），由 service 标记结束。
   */
  restore?(record: TaskRecordBase<S>, remainingSeconds: number): boolean

  /** 恢复前的查重（例如续期同账号只能有一个 running） */
  canRestore?(record: TaskRecordBase<S>, all: TaskRecordBase<S>[]): boolean
}

/** 业务错误：由 HTTP 层统一转响应 */
export class TaskApiError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'TaskApiError'
  }
}

/** 事件构造小工具：保证 id/at 齐全，kind 实现不用重复写 */
export const makeEvent = (
  type: TaskEvent['type'],
  data: Omit<TaskEvent, 'id' | 'type' | 'at'> & { at?: number; id?: string }
): TaskEvent => {
  const at = data.at ?? Date.now()
  return {
    ...data,
    id: data.id ?? `evt_${type}_${at}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    at,
  }
}

/** 事件列表统一裁剪：新 → 旧，最多 50 条 */
export const capEvents = (events: TaskEvent[], limit = 50): TaskEvent[] =>
  events.slice(0, limit)
