/**
 * 到货监控任务定义
 *
 * 循环仍由核心库 createCancellableMonitor 驱动（下一迭代再切到 runMonitorLoop），
 * 这里只做输入校验、状态映射与统一视图投影。
 */

import {
  createCancellableMonitor,
  getOrderAdapter,
  placeAutoOrder,
  sendEmail,
  createBackInStockTemplate,
  createAutoOrderTemplate,
  createAutoOrderFailedTemplate,
  createStockVarianceTemplate,
  opsMailbox,
  MAX_AUTO_ORDER_NUM,
  orderNumForRound,
  isFullNumReached,
  normalizeNum,
  type AutoOrderConfig,
  type AutoOrderResult,
  type CollectionStockResult,
  type MonitorResult,
  type MonitorTask,
  type StockMonitorConfig,
} from '@core'
import type { OrderBrief, TaskKind, TaskSummary, Tone } from '@core/contract'
import type { StockVarianceSample, SkuStockSample } from '@core/contract'
import { ErrorCode } from '../../utils/response'
import { resolveAdapterConfigForUser } from '../../utils/adapterConfig'
import { ingressKeyOf } from '../../utils/networkAddresses'
import { resolveCurrentTaskAccount } from '../../utils/taskAccount'
import { ensureAutoRenewFromOrder } from '../auto-renew'
import { TaskApiError, capEvents, makeEvent } from '../engine/types'
import type { TaskKindDefinition, TaskRecordBase, TaskRunContext } from '../engine/types'
import type { StockTaskState } from './state'
import {
  assertCollectionAccountForIngress,
  assertOrderAddress,
  resolveOrderAccount,
  resolveOrderCredentials,
  subscribeCollection,
  unsubscribeCollection,
} from './collection-support'

const KIND: TaskKind = 'stock'
const VERSION = 2
const MAX_EVENTS = 50
const LIST_EVENT_LIMIT = 5
const MAX_MONITOR_SKUS = 50
const DEFAULT_DURATION = 6 * 60 * 60 // 6 小时，与前端统一的时长档位默认值一致
/** 库存口径不一致的采样通知间隔：同一任务 30 分钟内只发一次邮件/事件，日志不受限 */
const VARIANCE_NOTIFY_INTERVAL_MS = 30 * 60_000

const num = (value: unknown, fallback: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const readSkus = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map(item => String(item ?? '').trim()).filter(Boolean))].slice(
    0,
    MAX_MONITOR_SKUS
  )
}

const readAutoOrder = (
  raw: any,
  secret: { uid?: string; token?: string }
): StockTaskState['config']['autoOrder'] => {
  if (!raw?.enabled) return undefined
  if (!secret.uid || !secret.token) {
    throw new TaskApiError(
      ErrorCode.AUTH_REQUIRED,
      '自动下单需要一手登录态，请先在账号管理中选择带登录态的账号'
    )
  }

  const count = Number(raw.num ?? 1)
  if (!Number.isFinite(count) || count < 1 || count > MAX_AUTO_ORDER_NUM) {
    throw new TaskApiError(
      ErrorCode.INVALID_PARAMS,
      `购买件数需在 1~${MAX_AUTO_ORDER_NUM} 之间`
    )
  }

  return {
    enabled: true,
    num: Math.floor(count),
    payTool: raw.payTool === '1' ? '1' : '4',
    ...(raw.addressId ? { addressId: String(raw.addressId) } : {}),
    // 买够指定件数才结束（默认关闭）
    ...(raw.requireFullNum ? { requireFullNum: true } : {}),
  }
}

const toCoreAutoOrder = (state: StockTaskState): AutoOrderConfig | undefined => {
  const policy = state.config.autoOrder
  if (!policy) return undefined
  return {
    enabled: true,
    num: policy.num ?? 1,
    payTool: policy.payTool ?? '4',
    ...(policy.addressId ? { addressId: policy.addressId } : {}),
    ...(policy.sku ? { sku: policy.sku } : {}),
    ...(policy.requireFullNum ? { requireFullNum: true } : {}),
  }
}

const pushEvent = (state: StockTaskState, event: ReturnType<typeof makeEvent>): void => {
  const key = `${event.type}:${Math.floor(event.at / 1000)}`
  if (state.events.some(item => `${item.type}:${Math.floor(item.at / 1000)}` === key)) return
  state.events = capEvents([event, ...state.events], MAX_EVENTS)
}

export const stockDefinition: TaskKindDefinition<StockTaskState> = {
  kind: KIND,
  label: '到货监控',
  version: VERSION,
  // 重新发起采用「原地重建」：先中止并移除原任务，再建新任务（与价格监控 / 订单续期一致）。
  // 否则重发后列表里会同时留一条 stopped 旧任务和一条 running 新任务，语义混乱。
  removeOriginalOnRestart: true,

  resolveAccount({ body, user, ingress }) {
    // 收藏夹通道：监控由全局收藏夹账号执行（引擎持有），任务只快照「下单账号」= 当前激活账号。
    // 不下发 secret：任务不落任何凭证，下单时按 accountId 现取。
    // 当前账号按入口区分，必须带上本次请求的入口。
    const ingressKey = ingressKeyOf(ingress?.publicIp)
    if (body?.config?.channel === 'collection') {
      const base = resolveAdapterConfigForUser(user.username, ingressKey)
      if (body?.config?.autoOrder?.enabled && (!base.hasCredential || !base.account?.id)) {
        throw new TaskApiError(
          ErrorCode.AUTH_REQUIRED,
          '收藏夹通道自动下单需要一个带登录态的当前账号'
        )
      }
      return { accountId: base.account?.id ?? '', hasCredential: base.hasCredential }
    }
    // 普通通道：跟随当前激活账号——有登录态就带凭证，匿名模式则快照匿名配置
    const resolved = resolveAdapterConfigForUser(user.username, ingressKey)
    return { accountId: resolved.account?.id ?? '', secret: resolved.config, hasCredential: resolved.hasCredential }
  },

  async create({ body, secret, accountId, ingress }) {
    const product = body?.product
    if (!product?.productId) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        '请指定要监控的商品（一个任务只能监控一个商品）'
      )
    }

    const channel: 'normal' | 'collection' = body?.config?.channel === 'collection' ? 'collection' : 'normal'

    const rawInterval = body?.config?.interval
    // 实验分支：节奏由双层闸门控制，interval 仅作时长边界预估；缺省记为 0（自动设置）。
    const interval =
      rawInterval === undefined || rawInterval === null || rawInterval === ''
        ? 0
        : Number(rawInterval)

    if (!Number.isFinite(interval) || interval < 0) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '检测间隔不能为负数')
    }

    // 收藏夹通道：不能用 SKU；收藏由引擎托管，任务只快照下单账号
    const isCollection = channel === 'collection'
    const skus = isCollection ? [] : readSkus(body?.config?.skus)
    let autoOrder: StockTaskState['config']['autoOrder']
    let custody: StockTaskState['collection']

    if (isCollection) {
      const productNo = String(product.productNo || '').trim()
      if (!productNo) {
        throw new TaskApiError(
          ErrorCode.INVALID_PARAMS,
          '收藏夹通道需要商品货号（productNo），请从收藏夹 / 详情页选择商品'
        )
      }

      // 下单账号：创建时快照当前激活账号；开自动下单时校验登录态与收货地址
      const orderAccount = resolveOrderAccount(accountId)
      if (body?.config?.autoOrder?.enabled) {
        if (!orderAccount) {
          throw new TaskApiError(
            ErrorCode.AUTH_REQUIRED,
            '收藏夹通道自动下单需要一个带登录态的当前账号'
          )
        }
        await assertOrderAddress(orderAccount.adapterConfig)
      }
      autoOrder = readAutoOrder(body?.config?.autoOrder, orderAccount?.adapterConfig ?? {})

      // 当前入口必须已配置收藏夹账号（专属优先，其次全局默认），否则任务建了也不会被扫描。
      // 账号 ID 固化进任务：之后系统配置改动不影响这条任务用哪个收藏夹。
      const collectionAccountId = assertCollectionAccountForIngress(ingress?.publicIp)

      // 收藏夹完全交给引擎对账托管：任务创建只登记 productNo，不再加收藏。
      // 引擎发现「有订阅但收藏夹里没有」会在下一轮自动补上，失败也能持续自愈。
      custody = {
        productNo,
        collectId: '',
        accountId: collectionAccountId,
        ...(ingress?.publicIp ? { entryIp: ingress.publicIp } : {}),
      }
    } else {
      autoOrder = readAutoOrder(body?.config?.autoOrder, secret ?? {})
    }

    return {
      state: {
        product: {
          productId: String(product.productId),
          ...(product.productName ? { productName: String(product.productName) } : {}),
          ...(product.productImage ? { productImage: String(product.productImage) } : {}),
          ...(product.productNo ? { productNo: String(product.productNo) } : {}),
        },
        config: {
          interval,
          duration: num(body?.config?.duration, DEFAULT_DURATION),
          ...(skus.length ? { skus } : {}),
          ...(autoOrder ? { autoOrder } : {}),
          channel,
        },
        ...(custody ? { collection: custody } : {}),
        result: {
          checkCount: 0,
          errorCount: 0,
          detected: false,
        },
        events: [],
      },
    }
  },

  run(record: TaskRecordBase<StockTaskState>, ctx: TaskRunContext) {
    const state = record.state

    // 收藏夹通道：不启动自身循环，订阅共享收藏夹引擎；不依赖任务 secret
    if (state.config.channel === 'collection') {
      return runCollectionStockMonitor(record, state, ctx)
    }

    const adapterConfig = record.secret
    if (!adapterConfig) {
      throw new TaskApiError(ErrorCode.AUTH_REQUIRED, '任务缺少账号快照，无法继续监控')
    }

    const task: MonitorTask = {
      request: { platform: 'yishou', productId: state.product.productId },
      recipient: record.userEmail,
      subject: `🔔 ${state.product.productName ?? state.product.productId} 已到货`,
      productImage: state.product.productImage,
    }

    const config: StockMonitorConfig = {
      interval: state.config.interval,
      duration: ctx.durationSeconds ?? state.config.duration,
      adapterConfig,
      ...(state.config.skus ? { skus: state.config.skus } : {}),
      ...(toCoreAutoOrder(state) ? { autoOrder: toCoreAutoOrder(state) } : {}),
      initialCheckCount: state.result.checkCount,
      initialErrorCount: state.result.errorCount,
      initialOrderedNum: state.result.orderedNum,
      taskId: record.id,
    }

    const monitor = createCancellableMonitor(
      task,
      config,
      progress => {
        state.result.checkCount = progress.checkCount
        ctx.save()
      },
      result => {
        applyResult(record, state, result, ctx)
        ctx.save()
      }
    )

    // core 保持 resolve 契约，只在结果上打 fatalOrderError 标记；
    // 这里把它转成 reject，让任务引擎把任务标记为 stopped（而非正常 completed）。
    const promise = monitor.promise.then(result => {
      if (result.fatalOrderError) {
        // 让 project 的 lastError 徽标展示失败原因（stock 读 result.error）
        state.result.error = result.fatalOrderError
        throw new Error(result.fatalOrderError)
      }
      return result
    })
    return { controller: monitor.controller, promise }
  },

  project(record, options = {}) {
    const state = record.state
    const policy = state.config.autoOrder
    // 列表模式剥掉差异采样的明细：一条事件可能带几十个规格，列表页不需要，详情页才给
    const events = options.full
      ? state.events
      : state.events.slice(0, LIST_EVENT_LIMIT).map(({ diagnostics, ...rest }) => rest)

    return {
      id: record.id,
      kind: KIND,
      status: record.status,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      target: {
        type: 'product',
        id: state.product.productId,
        name: state.product.productName || state.product.productId,
        ...(state.product.productImage ? { image: state.product.productImage } : {}),
        ...(state.product.productNo ? { productNo: state.product.productNo } : {}),
        subtitle: `ID：${state.product.productId}`,
      },
      badges: [
        ...(state.config.skus?.length
          ? [{ text: `限定 ${state.config.skus.length} 个规格`, tone: 'info' as Tone }]
          : []),
        ...(policy
          ? [
              {
                text: `有货自动下单 × ${policy.num ?? 1}`,
                tone: 'warning' as Tone,
              },
            ]
          : []),
      ],
      stats: [
        { key: 'checks', label: '次请求', value: state.result.checkCount },
        {
          key: 'errors',
          label: '次失败',
          value: state.result.errorCount,
          tone: state.result.errorCount > 0 ? 'danger' : 'neutral',
        },
        ...(policy?.requireFullNum
          ? [
              {
                key: 'ordered',
                label: '已买件数',
                value: `${state.result.orderedNum ?? 0}/${policy.num ?? 1}`,
                tone: 'warning' as Tone,
              },
            ]
          : []),
        // 收藏夹说「有货」但下单买不到的次数：只做观测，不影响任务节奏
        ...(state.result.varianceCount
          ? [
              {
                key: 'variance',
                label: '次库存不一致',
                value: state.result.varianceCount,
                tone: 'warning' as Tone,
              },
            ]
          : []),
      ],
      config: {
        interval: state.config.interval,
        duration: state.config.duration,
        skus: state.config.skus ?? null,
        // 老任务没有 channel 字段，按普通通道处理
        channel: state.config.channel === 'collection' ? 'collection' : 'normal',
        autoOrder: policy
          ? {
              enabled: true,
              num: policy.num ?? 1,
              payTool: policy.payTool ?? '4',
              ...(policy.addressId ? { addressId: policy.addressId } : {}),
              ...(policy.requireFullNum ? { requireFullNum: true } : {}),
            }
          : { enabled: false },
      },
      events,
      order: state.result.order ?? null,
      ...(policy?.requireFullNum
        ? { orders: state.result.orders ?? [], orderedNum: state.result.orderedNum ?? 0 }
        : {}),
      notice: buildNotice(state),
      ...(state.result.error ? { lastError: state.result.error } : {}),
    } satisfies TaskSummary
  },

  restart(record) {
    const state = record.state
    return {
      state: {
        product: state.product,
        config: state.config,
        // 保留 productNo 供 run 订阅使用；collectId 仅诊断展示，由引擎扫到时回填
        ...(state.collection ? { collection: state.collection } : {}),
        result: { checkCount: 0, errorCount: 0, detected: false },
        events: [],
      },
    }
  },

  // 重发时切到当前激活账号：按原任务的通道解析，collection 通道不落 secret。
  // 若开了自动下单却无登录态，与 create 保持一致直接拦截，避免建出无法下单的任务。
  resolveRestartAccount({ record, user, ingress }) {
    const channel = record.state.config.channel
    const resolved = resolveCurrentTaskAccount(
      user.username,
      channel,
      ingressKeyOf(ingress?.publicIp)
    )
    if (channel === 'collection' && record.state.config.autoOrder?.enabled && !resolved.hasCredential) {
      throw new TaskApiError(
        ErrorCode.AUTH_REQUIRED,
        '收藏夹通道自动下单需要一个带登录态的当前账号'
      )
    }
    return resolved
  },

  durationOf(record) {
    return record.state.config.duration
  },

  uniqueness(record, all) {
    // 一手重新上架会换 productId（goods_id）但货号 productNo（goods_no）不变；
    // 按货号去重，避免同一商品重新上架后重复创建任务。无货号的历史记录退回 productId。
    // 命名空间前缀防止某商品的货号恰好等于另一商品的 ID 时误合并。
    const dedupeKey = (p: { productId?: string; productNo?: string } | undefined): string => {
      const no = String(p?.productNo ?? '').trim()
      return no ? `no:${no}` : `id:${String(p?.productId ?? '').trim()}`
    }
    const key = dedupeKey(record.state.product)
    const duplicate = all.find(
      item =>
        item.userId === record.userId &&
        item.status === 'running' &&
        dedupeKey((item.state as StockTaskState).product) === key
    )
    if (duplicate) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        '该商品已有到货监控任务在运行，请先删除后再发起'
      )
    }
  },

  restore(record) {
    const policy = record.state.config.autoOrder
    // 买够才结束模式：没买够就续跑接着买；买够了 / 下单结果未知 / 默认模式已下单：判定完成
    if (policy?.requireFullNum && !record.state.result.orderUncertain) {
      const reached = (record.state.result.orderedNum ?? 0) >= (policy.num ?? 1)
      if (reached) {
        record.status = 'completed'
        return false
      }
    } else if (record.state.result.order || record.state.result.orderUncertain) {
      record.status = 'completed'
      return false
    }
    // 实验分支：interval 不再驱动 sleep，允许 0；仅把负数等非法历史值纠正为 0
    if (!Number.isFinite(record.state.config.interval) || record.state.config.interval < 0) {
      record.state.config.interval = 0
    }
    return true
  },

  async onRemove(record) {
    const state = record.state
    if (state.config.channel !== 'collection') return

    const productNo = String(state.product.productNo || state.collection?.productNo || '').trim()
    if (!productNo) return

    // 只注销本任务的订阅：收藏由引擎对账清理（扫到且无订阅 → onDirty → releaseCollected）。
    // 同货号若有其他任务订阅，不受影响；任务不再直接删收藏，漏删也能在下一轮自愈。
    unsubscribeCollection(productNo, record.id, state.collection?.accountId)
  },
}

/** 把「收藏夹说有货 + 下单说没货」的现场拼成采样（两侧数据原样保留） */
export const buildVarianceSample = (
  state: StockTaskState,
  item: CollectionStockResult,
  failure: AutoOrderResult
): StockVarianceSample => {
  const snapshot = failure.skuSnapshot
  const skus: SkuStockSample[] = (snapshot?.skuList ?? []).map(sku => ({
    skuId: sku.skuId,
    color: sku.color,
    size: sku.size,
    stock: sku.stock,
    saleStock: sku.saleStock,
    inStock: sku.inStock,
  }))

  return {
    at: Date.now(),
    productId: item.productId,
    productNo: item.productNo,
    productName: item.productName || state.product.productName || item.productId,
    collection: {
      inStock: item.inStock,
      message: item.message,
      price: item.price,
      collectId: item.collectId,
      flags: item.flags ?? {},
    },
    goods: {
      inStock: snapshot?.inStock ?? false,
      stockMessage: snapshot?.stockMessage ?? '',
      flags: snapshot?.flags ?? {},
      restrictionNumber: snapshot?.restrictionNumber ?? -1,
      ...(snapshot?.saleNote ? { saleNote: snapshot.saleNote } : {}),
      skuTotal: skus.length,
      skuInStock: skus.filter(sku => sku.inStock).length,
      stockSum: skus.reduce((total, sku) => total + sku.stock, 0),
      saleStockSum: skus.reduce((total, sku) => total + sku.saleStock, 0),
      skus,
    },
    stage: failure.stage,
    message: failure.message ?? '',
  }
}

/**
 * 记录一次库存口径不一致
 *
 * 日志每次全量写（单行 JSON，可直接 grep「[库存不一致]」取完整数据）；
 * 事件与邮件按 30 分钟节流，避免同一商品等补货期间反复刷屏。
 * 邮件发运维邮箱（与审计告警一致，自发自收），不占用户信箱。
 * 只做采集，不改变任务的重试节奏。
 */
const recordStockVariance = async (
  record: TaskRecordBase<StockTaskState>,
  state: StockTaskState,
  item: CollectionStockResult,
  failure: AutoOrderResult,
  ctx: TaskRunContext
): Promise<void> => {
  const sample = buildVarianceSample(state, item, failure)
  state.result.varianceCount = (state.result.varianceCount ?? 0) + 1

  // 每次都留一行摘要（能看出频率与两侧状态位），完整快照只在节流窗口内写一次，
  // 避免商品长期等补货时把日志刷爆。
  const summary = [
    `task=${record.id}`,
    `product=${sample.productId}`,
    `collect={inStock:${sample.collection.inStock},is_stockout:${sample.collection.flags.is_stockout ?? '-'},msg:${sample.collection.message}}`,
    `detail={inStock:${sample.goods.inStock},sku:${sample.goods.skuInStock}/${sample.goods.skuTotal},saleSum:${sample.goods.saleStockSum},msg:${sample.goods.stockMessage}}`,
    `failure=${sample.stage}:${sample.message}`,
  ].join(' ')
  ctx.log(`[库存不一致] ${summary}`, 'info')

  if (Date.now() - (state.result.varianceNotifiedAt ?? 0) < VARIANCE_NOTIFY_INTERVAL_MS) return
  state.result.varianceNotifiedAt = Date.now()
  ctx.log(`[库存不一致-完整] ${JSON.stringify(sample)}`, 'info')

  const detail = [
    `收藏夹：${sample.collection.message || '有货'}${
      sample.collection.flags.is_stockout ? `（is_stockout=${sample.collection.flags.is_stockout}）` : ''
    }`,
    `详情：${sample.goods.stockMessage || sample.message}`,
    `${sample.goods.skuTotal} 个规格，可售合计 ${sample.goods.saleStockSum}`,
  ].join(' · ')

  // 与审计告警一致：这类「系统自查」邮件自发自收，发到运维邮箱而非任务创建者，
  // 避免排查类噪音占用用户信箱；用户侧只保留任务卡上的「N 次库存不一致」与事件。
  const email = await sendEmail({
    to: opsMailbox(),
    subject: `🔍 库存不一致：${sample.productName}`,
    html: createStockVarianceTemplate(sample),
  }).catch(() => ({ success: false as const }))

  pushEvent(
    state,
    makeEvent('stock.variance', {
      title: '收藏夹说有货，下单说没货',
      detail,
      tone: 'warning',
      emailSent: Boolean(email.success),
      diagnostics: sample,
    })
  )
}

/** 把一轮结果映射到 state + 事件 */
const applyResult = (
  record: TaskRecordBase<StockTaskState>,
  state: StockTaskState,
  result: MonitorResult,
  ctx: TaskRunContext
): void => {
  state.result.checkCount = result.checkCount
  state.result.errorCount = result.errorCount ?? state.result.errorCount
  state.result.detected = result.detected
  state.result.error = result.error
  state.result.matchedSkus = result.matchedSkus
  state.result.matchedSkuLabel = result.matchedSkuLabel
  state.result.skuWaiting = result.skuWaiting
  state.result.emailSent = result.emailSent
  state.result.orderError = result.orderError
  state.result.orderStage = result.orderStage
  state.result.orderUncertain = result.orderUncertain
  state.result.orderAttempts = result.orderAttempts

  // 累计件数（买够才结束模式）：每轮结果都回填，供进度展示与续跑
  if (result.orderedNum !== undefined) state.result.orderedNum = result.orderedNum

  if (result.orderSn && !state.result.orders?.some(item => item.orderSn === result.orderSn)) {
    const order: OrderBrief = {
      orderSn: result.orderSn,
      ...(result.orderAmount !== undefined ? { amount: result.orderAmount } : {}),
      ...(result.orderSkuLabel ? { skuLabel: result.orderSkuLabel } : {}),
      ...(result.orderItems ? { items: result.orderItems } : {}),
      ...(result.orderNum !== undefined ? { num: result.orderNum } : {}),
      ...(result.orderExpireAt !== undefined ? { expireAt: result.orderExpireAt } : {}),
      placedAt: Date.now(),
    }
    state.result.order = order
    state.result.orders = [...(state.result.orders ?? []), order]
    pushEvent(
      state,
      makeEvent('order.created', {
        title: '有货已自动下单',
        detail: `订单 ${result.orderSn}${state.result.orders.length > 1 ? `（第 ${state.result.orders.length} 单）` : ''}`,
        tone: 'success',
        orderSn: result.orderSn,
        ...(result.orderAmount !== undefined ? { amount: result.orderAmount } : {}),
      })
    )

    const guard = {
      accountId: record.accountId,
      autoRenewTriggered: state.autoRenewTriggered,
      userId: record.userId,
      userEmail: record.userEmail,
      id: record.id,
    }
    void ensureAutoRenewFromOrder(guard, () => ctx.save('soon')).then(() => {
      state.autoRenewTriggered = guard.autoRenewTriggered
    })
  }

  if (result.detected && !result.orderSn) {
    pushEvent(
      state,
      makeEvent('stock.arrived', {
        title: '检测到有货',
        ...(result.matchedSkuLabel ? { detail: `规格：${result.matchedSkuLabel}` } : {}),
        tone: 'success',
        emailSent: Boolean(result.emailSent),
      })
    )
  }

  if (result.skuWaiting) {
    pushEvent(
      state,
      makeEvent('stock.sku_waiting', {
        title: '商品有货，等待所选规格',
        detail: '商品整体已补货，但所选规格仍无库存',
        tone: 'warning',
      })
    )
  }

  if (!result.orderSn && result.orderError) {
    const existing = state.events.find(
      item => item.type === 'order.failed' && item.detail === result.orderError
    )
    if (!existing) {
      pushEvent(
        state,
        makeEvent('order.failed', {
          title: '自动下单未成功',
          detail: result.orderError,
          tone: result.orderUncertain ? 'danger' : 'warning',
        })
      )
    }
  }
}

const buildNotice = (state: StockTaskState): TaskSummary['notice'] => {
  const result = state.result
  if (result.orderUncertain) {
    return {
      type: 'uncertain',
      title: '下单结果未知，请人工核对',
      detail: '请求中断时订单可能已生成，任务已停止，不会自动重试',
      tone: 'danger',
    }
  }
  if (result.orderError && !result.order) {
    return {
      type: 'order_failed',
      title: '已检测到有货，但自动下单未成功',
      detail: result.orderError,
      tone: 'warning',
    }
  }
  if (result.skuWaiting) {
    return {
      type: 'sku_waiting',
      title: '商品已补货，等待所选规格',
      detail: '所选规格仍无库存，补货后会自动提醒',
      tone: 'warning',
    }
  }
  return null
}

/**
 * 收藏夹通道的到货监控 runner。
 *
 * 不自己轮询，而是订阅共享收藏夹引擎；引擎每轮把该商品的最新状态推到 handler。
 * 命中到货后复用普通通道的下单 / 邮件逻辑，然后注销订阅、结束任务。
 */
const runCollectionStockMonitor = (
  record: TaskRecordBase<StockTaskState>,
  state: StockTaskState,
  ctx: TaskRunContext
) => {
  const controller = new AbortController()
  const productNo = state.collection?.productNo || state.product.productNo || ''
  // 收藏夹账号在创建时固化；老任务没有该字段，走全局默认账号
  const collectionAccountId = state.collection?.accountId
  let settled = false

  const promise = new Promise<void>((resolve, reject) => {
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(durationTimer)
      // 自然结束 / 删除都走这里：只注销本任务订阅，收藏交给引擎对账清理，任务不直接操作收藏夹
      unsubscribeCollection(productNo, record.id, collectionAccountId)
      resolve()
    }
    // 不可重试的下单失败：同样注销本任务订阅，但以 reject 结束，
    // 让任务引擎把任务标记为 stopped（lastError 落到 state）。
    const fail = (message: string) => {
      if (settled) return
      settled = true
      clearTimeout(durationTimer)
      unsubscribeCollection(productNo, record.id, collectionAccountId)
      reject(new Error(message))
    }

    const orderPolicy = state.config.autoOrder
    // 下单凭证不落盘：按创建时快照的下单账号现取；取不到时只通知并告警
    const orderAdapter = orderPolicy?.enabled
      ? (() => {
          const config = resolveOrderCredentials(record.accountId)
          return config ? getOrderAdapter('yishou', config) : null
        })()
      : null
    let orderCooldownUntil = 0
    const requireFull = Boolean(orderPolicy?.requireFullNum)
    const targetNum = normalizeNum(orderPolicy?.num)
    let orderedNum = state.result.orderedNum ?? 0

    const handler = async (item: CollectionStockResult) => {
      if (settled || controller.signal.aborted || state.result.detected) return

      state.result.checkCount++
      ctx.save()

      if (!item.inStock) {
        // 仍无货：不触发，等下一轮
        return
      }

      // 到货：命中。收藏夹通道不支持 SKU，直接按商品级状态触发
      const result: MonitorResult = {
        productId: item.productId,
        productName: item.productName || state.product.productName || item.productId,
        detected: false,
        checkCount: state.result.checkCount,
      }

      try {
        if (orderPolicy?.enabled && !orderAdapter) {
          // 下单账号不可用（被删 / 掉登录态）：只通知并明确告警，不影响本次到货提醒
          result.detected = true
          result.orderError = '下单账号不可用（已删除或登录态失效），本次仅通知'
          ctx.log(result.orderError, 'warn')
          const email = await sendEmail({
            to: record.userEmail,
            subject: `🎉 已到货（收藏夹监控，自动下单已跳过）：${result.productName}`,
            html: createBackInStockTemplate(
              result.productName,
              item.price,
              item.productImage || state.product.productImage
            ),
          })
          result.emailSent = email.success
        } else if (orderAdapter && orderPolicy && Date.now() >= orderCooldownUntil) {
          const coreAutoOrder = toCoreAutoOrder(state) || { enabled: true }
          const roundAutoOrder = requireFull
            ? { ...coreAutoOrder, num: orderNumForRound(coreAutoOrder, orderedNum) }
            : coreAutoOrder
          const orderResult = await placeAutoOrder(orderAdapter, {
            goodsId: item.productId,
            goodsNo: item.productNo,
            config: roundAutoOrder,
            skus: [],
          })
          result.orderAttempts = (result.orderAttempts || 0) + 1
          result.orderStage = orderResult.stage
          if (!orderResult.success && orderResult.cooldownMs) {
            orderCooldownUntil = Date.now() + orderResult.cooldownMs
          }
          if (orderResult.success) {
            orderedNum += orderResult.num || 0
            result.orderedNum = orderedNum
            result.fullNumReached = requireFull && orderedNum >= targetNum
            // 默认模式下一单即完成；累计模式买够才检测到
            result.detected = !requireFull || result.fullNumReached
            result.orderSn = orderResult.orderSn
            result.orderAmount = orderResult.orderAmount
            result.orderExpireAt = orderResult.expireAt
            result.orderSkuLabel = orderResult.skuLabel
            result.orderItems = orderResult.items
            result.orderNum = orderResult.num
            const email = await sendEmail({
              to: record.userEmail,
              subject: `✅ 已自动下单（收藏夹监控）：${result.productName}（订单 ${orderResult.orderSn}）`,
              html: createAutoOrderTemplate({
                productName: result.productName,
                productImage: item.productImage || state.product.productImage,
                orderSn: orderResult.orderSn,
                orderAmount: orderResult.orderAmount,
                skuLabel: orderResult.skuLabel,
                items: orderResult.items,
                num: orderResult.num,
                requestedNum: orderResult.requestedNum,
                payTool: orderResult.payTool,
                expireAt: orderResult.expireAt,
              }),
            })
            result.emailSent = email.success
          } else {
            result.orderError = orderResult.message
            result.orderUncertain = orderResult.uncertain
            ctx.log(`收藏夹通道下单失败：${orderResult.message}`, 'warn')
            // 收藏夹说「有货」、下单预检说「买不到」：把两侧现场采样下来，
            // 用于事后判断是商品级状态位滞后，还是可售库存为 0。只采集，不改重试节奏。
            if (orderResult.stage === 'sku' && item.inStock) {
              await recordStockVariance(record, state, item, orderResult, ctx)
            }
            // 可重试（无货 / 被抢完 / 冷却中）：本轮不结束任务，下一轮再试
            applyResult(record, state, result, ctx)
            ctx.save()
            if (orderResult.retryable) return
            // 不可重试（登录态失效 / 配置错误 / 结果未知）：停下任务并告警，
            // 以 reject 结束让任务落 stopped（而非继续空转或正常 completed）。
            const email = await sendEmail({
              to: record.userEmail,
              subject: `⚠️ 自动下单失败（收藏夹监控）：${result.productName}`,
              html: createAutoOrderFailedTemplate({
                productName: result.productName,
                message: orderResult.message || '未知原因',
                stage: orderResult.stage,
                uncertain: orderResult.uncertain,
              }),
            })
            result.emailSent = email.success
            applyResult(record, state, result, ctx)
            ctx.save()
            fail(orderResult.message || '自动下单失败，任务已停止')
            return
          }
        } else {
          // 纯到货通知
          result.detected = true
          const email = await sendEmail({
            to: record.userEmail,
            subject: `🎉 已到货（收藏夹监控）：${result.productName}`,
            html: createBackInStockTemplate(
              result.productName,
              item.price,
              item.productImage || state.product.productImage
            ),
          })
          result.emailSent = email.success
        }

        applyResult(record, state, result, ctx)
        ctx.save()
        // 命中到货且（累计模式下）已买够：任务完成，注销订阅并结束
        if (result.detected) finish()
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error)
        applyResult(record, state, result, ctx)
        ctx.save()
      }
    }

    // 直接订阅即可：收藏完全交给引擎对账托管——有订阅但收藏夹里没有的商品会在下一轮
    // 由 onMissing 自动补收藏，无需任务在订阅前后 ensure/release。订阅已建立，
    // 若 await/启动期间任务已被删除（abort），abort 监听会走 finish 注销订阅。
    subscribeCollection(productNo, record.id, handler, collectionAccountId)

    controller.signal.addEventListener('abort', () => finish())

    // 时长边界：到期自动结束（收藏夹通道靠这里控制总时长，请求节奏靠闸门）
    const durationSec = ctx.durationSeconds ?? state.config.duration
    const durationTimer = setTimeout(
      () => finish(),
      durationSec > 0 ? durationSec * 1000 : 24 * 60 * 60 * 1000
    )
    if (typeof durationTimer.unref === 'function') durationTimer.unref()
  })

  return { controller, promise }
}
