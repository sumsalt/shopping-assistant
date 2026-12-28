/**
 * 任务编排服务
 *
 * 唯一同时接触 registry（运行态）与 store（落盘）的地方。
 * 路由、definition、前端都不得绕过它直接操作任务。
 */

import { withEmailOrigin } from '@core'
import type { TaskDuplicateCheckPayload, TaskSummary } from '@core/contract'
import { describeTaskAccount, resolveCurrentTaskAccount, resolveTaskEgress } from '../../utils/taskAccount'
import { ingressKeyOf } from '../../utils/networkAddresses'
import { collectionAccountIdForIngress } from '../../utils/accountBindings'
import { egressIpLabel, egressIpOfAccountId, egressIpOfTask } from '../../utils/taskEgressIp'
import { ErrorCode } from '../../utils/response'
import { generateTaskId, TaskRegistry } from './registry'
import { listRunningTasks } from './store'
import {
  TaskApiError,
  type TaskKindDefinition,
  type TaskProjectOptions,
  type TaskRecordBase,
  type TaskRunContext,
} from './types'

export interface TaskCreateRequest {
  body: any
  user: { username: string; email: string }
  /** 请求入口（公网 IP / 对应网卡），由 HTTP 层解析后传入 */
  ingress?: { publicIp: string; localAddress: string }
}

/** 计算已运行秒数 */
const elapsedSeconds = (record: TaskRecordBase): number =>
  (new Date().getTime() - record.createdAt.getTime()) / 1000

export class TaskService<S> {
  constructor(
    public readonly definition: TaskKindDefinition<S>,
    public readonly registry: TaskRegistry<S>
  ) {}

  /** 创建任务 */
  async create({ body, user, ingress }: TaskCreateRequest): Promise<TaskRecordBase<S>> {
    // 账号解析统一由各任务定义负责（4 种任务都实现了 resolveAccount）：
    // 跟随当前激活账号，有凭证就用、匿名模式则回退匿名配置。
    // 是否需要登录态由任务在自己的 create/resolveAccount 里按业务校验。
    const custom = this.definition.resolveAccount!({
      body,
      user,
      ...(ingress ? { ingress } : {}),
    })
    const resolved = {
      config: custom.secret,
      accountId: custom.accountId,
      hasCredential: custom.hasCredential,
    }

    const accountId = resolved.accountId
    const { state } = await this.definition.create({
      body: body && typeof body === 'object' ? body : {},
      user,
      accountId,
      ...(resolved.config ? { secret: resolved.config } : {}),
      ...(ingress ? { ingress } : {}),
    })

    const record: TaskRecordBase<S> = {
      id: generateTaskId(this.definition.kind),
      kind: this.definition.kind,
      userId: user.username,
      userEmail: user.email,
      status: 'running',
      createdAt: new Date(),
      updatedAt: new Date(),
      version: this.definition.version,
      state,
      ...(accountId ? { accountId } : {}),
      ...(resolved.config ? { secret: resolved.config } : {}),
    }

    this.definition.uniqueness?.(record, this.registry.all())

    this.registry.add(record)
    this.start(record)
    return record
  }

  /**
   * 创建前查重
   *
   * 按「当前账号的出口 IP + 商品」比对运行中任务：同出口由前端直接拦截，
   * 其他出口允许创建但需要二次确认。
   */
  checkDuplicates(input: {
    body: any
    user: { username: string }
    ingress?: { publicIp: string; localAddress: string; egressKey?: string }
  }): TaskDuplicateCheckPayload {
    const product = input.body?.product
    if (!product?.productId && !product?.productNo) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '缺少商品信息')
    }
    // 与创建时解析账号的口径一致：按当前入口找关联账号，再由账号算出口 IP
    // 收藏夹通道取该入口的收藏夹账号，普通通道取当前激活账号
    const ingressKey = ingressKeyOf(input.ingress?.publicIp)
    const channel = input.body?.config?.channel === 'collection' ? 'collection' : 'normal'
    const accountId =
      channel === 'collection'
        ? collectionAccountIdForIngress(ingressKey)
        : resolveCurrentTaskAccount(input.user.username, 'normal', ingressKey).accountId
    const egressIp = egressIpOfAccountId(accountId)
    if (!this.definition.findDuplicates) {
      return {
        currentEgressIp: egressIp,
        currentEgressLabel: egressIpLabel(egressIp),
        sameEgress: [],
        otherEgress: [],
      }
    }
    return this.definition.findDuplicates({
      product: {
        ...(product.productId ? { productId: String(product.productId) } : {}),
        ...(product.productNo ? { productNo: String(product.productNo) } : {}),
      },
      userId: input.user.username,
      egressIp,
      all: this.registry.all(),
    })
  }

  /** 启动（新任务 / 续跑共用） */
  start(record: TaskRecordBase<S>, options: { resume?: boolean; durationSeconds?: number } = {}): void {
    const ctx: TaskRunContext = {
      save: (mode = 'soon') => this.registry.touch(record, mode),
      resume: Boolean(options.resume),
      ...(options.durationSeconds !== undefined ? { durationSeconds: options.durationSeconds } : {}),
      log: (message, level = 'info') => {
        const line = `[${this.definition.label}] ${record.id} ${message}`
        if (level === 'error') console.error(line)
        else if (level === 'warn') console.warn(line)
        else console.log(line)
      },
    }

    // 把任务绑定的账号写入邮件异步上下文：core 监控循环里发出的所有邮件
    // （到货 / 价格 / Tab / 下单）都在 run 的异步链里，自动带上账号标签。
    const accountLabel = describeTaskAccount(record.userId, record.accountId)?.label
    this.registry.launch(
      record,
      () =>
        withEmailOrigin(
          {
            ...(accountLabel ? { account: accountLabel } : {}),
          },
          () => this.definition.run(record, ctx)
        ),
      error => {
        this.definition.onError?.(record, error)
        this.registry.touch(record, 'now')
      }
    )
  }

  /**
   * 统一投影
   *
   * kind 各自的 project() 只关心业务字段；绑定的账号在这里统一补上，
   * 保证列表、详情、创建、重发四个入口的视图完全一致。
   */
  project(record: TaskRecordBase<S>, options: TaskProjectOptions = {}): TaskSummary {
    const view = this.definition.project(record, options)
    const account = describeTaskAccount(record.userId, record.accountId, options.activeAccountId)
    const egress = resolveTaskEgress(record)
    const egressIp = egressIpOfTask(record)
    return {
      ...view,
      ...(account ? { account } : {}),
      ...(egress.egressKey ? { egressKey: egress.egressKey } : {}),
      ...(egress.localAddress ? { localAddress: egress.localAddress } : {}),
      // 出口筛选与创建查重统一按任务关联账号算出口 IP（收藏夹通道取收藏夹账号）
      egressIp,
      egressLabel: egressIpLabel(egressIp),
    }
  }

  /** 列表：只返回当前 schema 版本的任务，避免未迁移数据把页面打崩 */
  list(userId: string, options: TaskProjectOptions = {}): TaskSummary[] {
    return this.registry
      .listFor(userId)
      .filter(record => record.version >= this.definition.version)
      .map(record => this.project(record, options))
  }

  /** 详情 */
  status(username: string, taskId: string, options: TaskProjectOptions = {}): TaskSummary {
    const record = this.requireOwned(username, taskId, '查询')
    return this.project(record, { ...options, full: true })
  }

  /**
   * 请求任务立刻执行一次全量抓取
   *
   * 只排队不等待：写标记后由运行中的监控循环在 1 秒内消费并抓取。
   * 任务没在跑时明确拒绝——否则标记会一直挂着，用户以为抓了其实没抓。
   */
  requestFullScan(username: string, taskId: string): TaskRecordBase<S> {
    const record = this.requireOwned(username, taskId, '操作')

    if (!this.definition.requestFullScan) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '该任务不支持手动抓取')
    }
    if (record.status !== 'running') {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '任务未在运行，无法触发全量抓取')
    }

    this.definition.requestFullScan(record)
    this.registry.touch(record, 'now')
    return record
  }

  /** 删除 */
  async remove(username: string, taskId: string): Promise<void> {
    const record = this.requireOwned(username, taskId, '删除')
    // 删除前清理副作用（如收藏夹通道取消收藏 + 注销订阅），失败不阻止删除
    try {
      await this.definition.onRemove?.(record)
    } catch (error) {
      console.error(`[${this.definition.label}] 删除清理失败:`, error)
    }
    this.registry.abort(taskId)
    this.registry.remove(taskId)
  }

  /** 重新发起 */
  async restart(
    username: string,
    taskId: string,
    ingress?: { publicIp: string; localAddress: string }
  ): Promise<TaskRecordBase<S>> {
    const original = this.requireOwned(username, taskId, '操作')
    const { state } = this.definition.restart(original)

    // 账号跟随：实现了 resolveRestartAccount 的任务（到货 / 价格 / Tab）重发时切到当前激活账号；
    // 未实现的（订单续期）沿用原账号——续期账号是"要续哪个账号的订单"，不能随当前账号漂移。
    // 当前账号按入口区分，因此这里要把请求入口一并传下去。
    const account = this.definition.resolveRestartAccount
      ? this.definition.resolveRestartAccount({
          record: original,
          user: { username, email: original.userEmail },
          ...(ingress ? { ingress } : {}),
        })
      : null
    const accountId = account ? account.accountId : original.accountId
    const secret = account ? account.secret : original.secret

    if (this.definition.removeOriginalOnRestart) {
      this.registry.abort(original.id)
      this.registry.remove(original.id)
    }

    const record: TaskRecordBase<S> = {
      id: generateTaskId(this.definition.kind),
      kind: this.definition.kind,
      userId: original.userId,
      userEmail: original.userEmail,
      status: 'running',
      createdAt: new Date(),
      updatedAt: new Date(),
      version: this.definition.version,
      state,
      ...(accountId ? { accountId } : {}),
      ...(secret ? { secret } : {}),
    }

    // 查重时排除被重发的原任务本身（未开启 removeOriginalOnRestart 时它仍在注册表里），
    // 是否保留旧任务由 removeOriginalOnRestart 决定，不应被自己挡住
    this.definition.uniqueness?.(
      record,
      this.registry.all().filter(item => item.id !== original.id)
    )
    this.registry.add(record)
    this.start(record)
    return record
  }

  /**
   * 批量重新发起运行中的任务
   *
   * 只处理 status=running 的记录：已完成 / 已停止的任务跳过并回传原因，
   * 避免前端列表过期或并发操作导致「把已结束的任务又跑起来」。
   * 逐个重发，单个失败（唯一性冲突、凭证失效等）不影响其余任务。
   */
  async restartMany(
    username: string,
    taskIds: string[],
    ingress?: { publicIp: string; localAddress: string }
  ): Promise<{ restarted: string[]; failed: Array<{ taskId: string; message: string }> }> {
    return this.restartManyWithFilter(
      username,
      taskIds,
      ingress,
      status => status === 'running',
      '任务未在运行，未重新发起'
    )
  }

  /**
   * 批量重新启动已停止的任务
   *
   * 只处理 status=stopped 的记录：运行中 / 已完成的任务跳过并回传原因。
   * 与重发运行中同一套逐个重发逻辑，单个失败不影响其余任务。
   */
  async restartStoppedMany(
    username: string,
    taskIds: string[],
    ingress?: { publicIp: string; localAddress: string }
  ): Promise<{ restarted: string[]; failed: Array<{ taskId: string; message: string }> }> {
    return this.restartManyWithFilter(
      username,
      taskIds,
      ingress,
      status => status === 'stopped',
      '任务未处于已停止状态，未重新发起'
    )
  }

  /** 批量重发的公共实现：按状态白名单筛选，逐个重发并收集失败原因 */
  private async restartManyWithFilter(
    username: string,
    taskIds: string[],
    ingress: { publicIp: string; localAddress: string } | undefined,
    eligible: (status: TaskRecordBase<S>['status']) => boolean,
    ineligibleMessage: string
  ): Promise<{ restarted: string[]; failed: Array<{ taskId: string; message: string }> }> {
    const restarted: string[] = []
    const failed: Array<{ taskId: string; message: string }> = []

    for (const taskId of taskIds) {
      try {
        const record = this.requireOwned(username, taskId, '重新发起')
        if (!eligible(record.status)) {
          failed.push({ taskId, message: ineligibleMessage })
          continue
        }
        await this.restart(username, taskId, ingress)
        restarted.push(taskId)
      } catch (error) {
        failed.push({
          taskId,
          message: error instanceof Error ? error.message : '重新发起失败',
        })
      }
    }

    return { restarted, failed }
  }

  /**
   * 批量停止运行中的任务
   *
   * 只处理 status=running 的记录：已停止 / 已完成的任务跳过并回传原因。
   * 逐个停止，单个失败不影响其余任务。
   */
  stopMany(
    username: string,
    taskIds: string[]
  ): { stopped: string[]; failed: Array<{ taskId: string; message: string }> } {
    const stopped: string[] = []
    const failed: Array<{ taskId: string; message: string }> = []

    for (const taskId of taskIds) {
      try {
        const record = this.requireOwned(username, taskId, '停止')
        if (record.status !== 'running') {
          failed.push({ taskId, message: '任务未在运行，无法停止' })
          continue
        }
        this.stop(username, taskId)
        stopped.push(taskId)
      } catch (error) {
        failed.push({
          taskId,
          message: error instanceof Error ? error.message : '停止失败',
        })
      }
    }

    return { stopped, failed }
  }

  /**
   * 停止运行中的任务：中止循环并落 stopped，保留记录（可重新发起）。
   *
   * 与删除的区别：停止不移除记录、不清空业务状态；abort 会触发各 runner 的收尾，
   * 收藏夹通道在此释放订阅与收藏项。清空 controller 让 launch 的 promise 收尾跳过，
   * 否则收尾会把状态覆盖成 completed。
   */
  stop(username: string, taskId: string): TaskRecordBase<S> {
    const record = this.requireOwned(username, taskId, '停止')
    if (record.status !== 'running') {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '任务未在运行，无法停止')
    }

    // abort 触发 runner 收尾：收藏夹通道会 releaseCollected + unsubscribeCollection
    this.registry.abort(taskId)
    // 关键：清空 controller，使 launch 的 promise.then 因 controller 变化而跳过，
    // 从而保留这里写入的 stopped（与 extend 同一手法）
    record.controller = undefined
    record.status = 'stopped'
    record.updatedAt = new Date()
    this.registry.touch(record, 'now')
    return record
  }

  /**
   * 延长运行中的任务：把时长重置为 durationSeconds（从当前时刻重新计时），保留累计统计。
   *
   * 用于「已有同类任务时把时长更新为 12 小时」：不新建任务、不换 id，
   * 只重置计时起点并在原 record 上以新时长重启监控循环。
   */
  extend(username: string, taskId: string, durationSeconds: number): TaskRecordBase<S> {
    const record = this.requireOwned(username, taskId, '更新')
    if (record.status !== 'running') {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '任务未在运行，无法更新时长')
    }

    if (!this.definition.extend) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '该任务不支持修改时长')
    }

    // 时长属于业务字段：由任务种类自己写入 state（引擎不感知 state 结构）
    this.definition.extend(record, durationSeconds)
    // 重置计时起点：保证进程重启后 remaining 仍按新时长计算
    record.createdAt = new Date()
    record.status = 'running'

    // 中止旧循环，在同一 record 上按新时长重启（run 以现有 state 为基数，累计不清零）
    this.registry.abort(record.id)
    record.controller = undefined
    // 确保在内存表内并落盘（get 可能返回仅来自 DB 的副本）
    this.registry.add(record)
    this.start(record, { resume: true, durationSeconds })
    return record
  }

  /** 进程启动时恢复该 kind 的任务；返回成功续跑数 */
  restoreAll(): number {
    let resumed = 0

    for (const row of listRunningTasks<S>(this.definition.kind)) {
      const record: TaskRecordBase<S> = {
        id: row.id,
        kind: row.kind,
        userId: row.userId,
        userEmail: row.userEmail,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        version: row.version,
        state: row.state,
        ...(row.accountId ? { accountId: row.accountId } : {}),
        ...(row.secret ? { secret: row.secret } : {}),
      }

      try {
        if (record.version < this.definition.version) {
          console.warn(
            `[Restore] ${this.definition.label} ${record.id} 版本 ${record.version} < ${this.definition.version}，跳过`
          )
          record.status = 'stopped'
          this.registry.add(record)
          continue
        }

        const duration = this.definition.durationOf(record)
        const remaining = Number.isFinite(duration)
          ? Math.max(0, Number(duration) - elapsedSeconds(record))
          : Number.POSITIVE_INFINITY

        if (remaining <= 0) {
          record.status = 'completed'
          this.registry.add(record)
          continue
        }

        const others = this.registry.listFor(record.userId).filter(item => item.id !== record.id)
        if (this.definition.canRestore && !this.definition.canRestore(record, others)) {
          record.status = 'stopped'
          this.registry.add(record)
          continue
        }

        if (this.definition.restore && !this.definition.restore(record, remaining)) {
          if (record.status === 'running') record.status = 'stopped'
          this.registry.add(record)
          continue
        }

        record.status = 'running'
        record.controller = undefined
        this.registry.add(record)
        this.start(record, {
          resume: true,
          ...(Number.isFinite(remaining) ? { durationSeconds: Math.floor(Number(remaining)) } : {}),
        })
        resumed++
      } catch (error) {
        console.error(`[Restore] 恢复${this.definition.label} ${record.id} 失败:`, error)
        record.status = 'stopped'
        this.registry.add(record)
      }
    }

    return resumed
  }

  /** 取任务并校验所有权 */
  requireOwned(username: string, taskId: string, action: string): TaskRecordBase<S> {
    const record = this.registry.get(taskId)
    if (!record) throw new TaskApiError(ErrorCode.NOT_FOUND, '任务不存在')
    if (record.userId !== username) {
      throw new TaskApiError(ErrorCode.FORBIDDEN, `无权${action}此任务`)
    }
    return record
  }

}
