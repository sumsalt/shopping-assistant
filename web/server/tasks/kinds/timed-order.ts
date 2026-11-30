/**
 * 定时下单任务定义
 *
 * 用户在商品详情页指定一个时间点，到点自动走一遍下单链路（加购 → 结算 → 建单）。
 * 只执行一次：成功或失败都结束任务，失败不重试，发邮件让用户到 App 核对。
 *
 * 到点精度：等待按「剩余时间切片」实现（每段最多 30 秒），最后一段直接睡到目标时刻，
 * 进程重启后由 restoreAll 按 orderAt 重新计算等待，不会因为重启丢掉任务。
 */

import {
  createAutoOrderFailedTemplate,
  createAutoOrderTemplate,
  getOrderAdapter,
  placeAutoOrder,
  sendEmail,
  MAX_AUTO_ORDER_NUM,
  type AutoOrderConfig,
} from '@core'
import type { OrderBrief, TaskEvent, TaskKind, TaskSummary, Tone } from '@core/contract'
import { ErrorCode } from '../../utils/response'
import { resolveCurrentTaskAccount } from '../../utils/taskAccount'
import { ingressKeyOf } from '../../utils/networkAddresses'
import { TaskApiError, capEvents, makeEvent } from '../engine/types'
import type { TaskKindDefinition, TaskRecordBase, TaskRunContext } from '../engine/types'
import type { TimedOrderTaskState } from './state'
import { ensureAutoRenewFromOrder } from '../auto-renew'
import { assertOrderAddress, resolveOrderAccount, resolveOrderCredentials } from './collection-support'

const KIND: TaskKind = 'timed-order'
const VERSION = 2
const MAX_EVENTS = 50
const LIST_EVENT_LIMIT = 5

/** 计划时间至少要在这么久之后，留出前端提交与服务端落盘的时间 */
export const TIMED_ORDER_MIN_LEAD_MS = 5_000
/** 最多提前 30 天预约，避免长期挂着无意义的定时器 */
export const TIMED_ORDER_MAX_LEAD_MS = 30 * 24 * 60 * 60 * 1000
/**
 * 到点后的宽容窗口
 *
 * 进程重启、定时器抖动都可能让实际执行晚几秒，窗口内立即补执行；
 * 超过窗口则判定「错过」，只发通知不再下单（避免看到提醒时已经过时很久还去锁库存）。
 */
export const TIMED_ORDER_LATE_TOLERANCE_MS = 60_000
/** 重启恢复窗口：远大于执行窗口，只为让「错过」也能恢复出来发一封通知 */
const RESTORE_WINDOW_SECONDS = 24 * 60 * 60
/** 重新发起时若计划时间已过，顺延到多久之后 */
const RESTART_DELAY_MS = 5 * 60 * 1000
/** 等待切片上限：每 30 秒醒来一次，既能及时响应停止，也不会频繁落盘 */
const WAIT_SLICE_MS = 30_000

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    if (signal.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

/** 计划时间展示：今天/明天只写时分秒，其余带日期 */
const formatPlanTime = (ms: number): string =>
  new Date(ms).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

/** 剩余时长文案：天/小时/分钟/秒，只取两级 */
const formatRemaining = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total <= 0) return '不到 1 秒'
  if (total < 60) return `${total} 秒`

  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)

  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`
  if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
  return `${minutes} 分`
}

const readSkus = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return []
  return Array.from(
    new Set(raw.map(item => String(item ?? '').trim()).filter(Boolean))
  ).slice(0, 50)
}

const num = (value: unknown, fallback: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const phaseBadge = (state: TimedOrderTaskState): { text: string; tone: Tone } => {
  switch (state.phase) {
    case 'success':
      return { text: '已下单', tone: 'success' }
    case 'failed':
      return { text: '下单失败', tone: 'danger' }
    case 'ordering':
      return { text: '正在下单', tone: 'warning' }
    default:
      return { text: '等待执行', tone: 'info' }
  }
}

const toCoreConfig = (state: TimedOrderTaskState): AutoOrderConfig => ({
  enabled: true,
  num: state.config.num,
  payTool: state.config.payTool,
  ...(state.config.addressId ? { addressId: state.config.addressId } : {}),
  ...(state.config.skus?.length === 1 ? { sku: state.config.skus[0] } : {}),
})

export const timedOrderDefinition: TaskKindDefinition<TimedOrderTaskState> = {
  kind: KIND,
  label: '定时下单',
  version: VERSION,

  resolveAccount({ user, ingress }) {
    // 定时下单必须用「当前激活账号」的真实登录态：到点要建单，匿名凭证没有意义
    // 当前账号按入口区分，必须带上本次请求的入口。
    const resolved = resolveCurrentTaskAccount(
      user.username,
      undefined,
      ingressKeyOf(ingress?.publicIp)
    )
    if (!resolved.hasCredential) {
      throw new TaskApiError(
        ErrorCode.AUTH_REQUIRED,
        '定时下单需要一手登录态，请先在账号管理中选择带登录态的账号'
      )
    }
    return { accountId: resolved.accountId, secret: resolved.secret, hasCredential: true }
  },

  async create({ body, accountId }) {
    const product = body?.product
    if (!product?.productId) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '请指定要下单的商品')
    }

    const productNo = String(product.productNo ?? '').trim()
    if (!productNo) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        '该商品缺少货号（goods_no），无法下单，请从商品详情页重新进入'
      )
    }

    const orderAt = Number(body?.config?.orderAt)
    if (!Number.isFinite(orderAt) || orderAt <= 0) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '请选择计划执行时间')
    }

    const now = Date.now()
    if (orderAt - now < TIMED_ORDER_MIN_LEAD_MS) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        '计划时间太近，至少要选 5 秒之后（留出任务落盘与下单链路的时间）'
      )
    }
    if (orderAt - now > TIMED_ORDER_MAX_LEAD_MS) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '计划时间最多提前 30 天')
    }

    const count = num(body?.config?.num, 1)
    if (!Number.isFinite(count) || count < 1 || count > MAX_AUTO_ORDER_NUM) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        `购买件数需在 1~${MAX_AUTO_ORDER_NUM} 之间`
      )
    }

    // 下单账号：创建时就校验登录态与收货地址，避免到点才发现没地址
    const orderAccount = resolveOrderAccount(accountId)
    if (!orderAccount) {
      throw new TaskApiError(
        ErrorCode.AUTH_REQUIRED,
        '下单账号不可用（登录态缺失或账号已删除），请重新选择账号'
      )
    }
    await assertOrderAddress(orderAccount.adapterConfig)

    const skus = readSkus(body?.config?.skus)

    return {
      state: {
        product: {
          productId: String(product.productId),
          ...(product.productName ? { productName: String(product.productName) } : {}),
          ...(product.productImage ? { productImage: String(product.productImage) } : {}),
          productNo,
        },
        config: {
          orderAt,
          num: Math.floor(count),
          ...(skus.length ? { skus } : {}),
          ...(body?.config?.addressId
            ? { addressId: String(body.config.addressId) }
            : {}),
          payTool: body?.config?.payTool === '1' ? '1' : '4',
        },
        phase: 'waiting',
        attemptCount: 0,
        events: [],
      },
    }
  },

  run(record: TaskRecordBase<TimedOrderTaskState>, ctx: TaskRunContext) {
    const state = record.state
    const controller = new AbortController()

    const pushEvent = (event: TaskEvent) => {
      state.events = capEvents([event, ...state.events], MAX_EVENTS)
    }

    /** 落一次失败：写状态、事件、日志，并发邮件（失败通知不阻塞收尾） */
    const markFailed = async (message: string, stage?: string, uncertain?: boolean) => {
      state.phase = 'failed'
      state.lastError = message
      const email = await sendEmail({
        to: record.userEmail,
        subject: `⚠️ 定时下单失败：${state.product.productName || state.product.productId}`,
        html: createAutoOrderFailedTemplate({
          productName: state.product.productName || state.product.productId,
          message,
          ...(stage ? { stage } : {}),
          ...(uncertain ? { uncertain } : {}),
        }),
      }).catch(() => ({ success: false as const }))

      pushEvent(
        makeEvent('order.failed', {
          title: '定时下单失败',
          detail: message,
          tone: 'danger',
          emailSent: Boolean(email.success),
        })
      )
      ctx.save('now')
      ctx.log(`定时下单失败：${message}`, 'warn')
    }

    const promise = (async () => {
      const target = state.config.orderAt
      const now = Date.now()

      // 已经过点太久（进程停了很久才恢复）：只通知，不再去锁库存
      if (now > target + TIMED_ORDER_LATE_TOLERANCE_MS) {
        state.phase = 'failed'
        const lateBy = formatRemaining(now - target)
        state.lastError = `已错过计划时间（晚了 ${lateBy}）`
        const email = await sendEmail({
          to: record.userEmail,
          subject: `⚠️ 定时下单已错过：${state.product.productName || state.product.productId}`,
          html: createAutoOrderFailedTemplate({
            productName: state.product.productName || state.product.productId,
            message: `服务在计划时间未运行，已错过 ${formatPlanTime(target)} 的下单（晚 ${lateBy}），本次不会自动下单，请到一手 App 手动购买。`,
          }),
        }).catch(() => ({ success: false as const }))

        pushEvent(
          makeEvent('order.missed', {
            title: '已错过计划时间',
            detail: `计划 ${formatPlanTime(target)}，实际恢复时间晚 ${lateBy}，未下单`,
            tone: 'warning',
            emailSent: Boolean(email.success),
          })
        )
        ctx.save('now')
        ctx.log(`已错过计划时间：晚了 ${lateBy}`, 'warn')
        return
      }

      // 等待到点：按 30 秒切片，既能及时响应停止，也能定期刷新落盘的 updatedAt
      while (!controller.signal.aborted) {
        const left = target - Date.now()
        if (left <= 0) break
        await sleep(Math.min(left, WAIT_SLICE_MS), controller.signal)
        if (!controller.signal.aborted) ctx.save()
      }

      // 等待期间被用户停止：不下单，直接收尾（status 由 service.stop 落成 stopped）
      if (controller.signal.aborted) {
        ctx.log('任务在等待期间被停止，未执行下单')
        return
      }

      state.phase = 'ordering'
      state.attemptCount += 1
      ctx.save('now')

      const adapterConfig = resolveOrderCredentials(record.accountId) ?? record.secret
      if (!adapterConfig) {
        await markFailed('下单账号不可用（账号已删除或登录态失效）', 'address')
        return
      }

      const adapter = getOrderAdapter('yishou', adapterConfig)
      if (!adapter) {
        await markFailed('当前平台不支持自动下单', 'create')
        return
      }

      ctx.log(
        `到达计划时间，开始下单：${state.product.productName || state.product.productId} × ${state.config.num} 件`
      )

      let result
      try {
        result = await placeAutoOrder(adapter, {
          goodsId: state.product.productId,
          goodsNo: state.product.productNo ?? '',
          config: toCoreConfig(state),
          skus: state.config.skus ?? [],
        })
      } catch (error) {
        await markFailed(error instanceof Error ? error.message : String(error), 'create')
        return
      }

      if (!result.success) {
        await markFailed(
          result.message || '下单失败',
          result.stage,
          result.uncertain
        )
        return
      }

      const order: OrderBrief = {
        orderSn: result.orderSn ?? '-',
        ...(result.orderAmount !== undefined ? { amount: result.orderAmount } : {}),
        ...(result.num !== undefined ? { num: result.num } : {}),
        ...(result.skuLabel ? { skuLabel: result.skuLabel } : {}),
        ...(result.items?.length ? { items: result.items } : {}),
        ...(result.expireAt !== undefined ? { expireAt: result.expireAt } : {}),
        placedAt: Date.now(),
      }

      state.phase = 'success'
      state.order = order
      state.lastError = undefined

      // 与库存 / 价格自动下单保持一致：成功后给该账号补一个 12 小时续期任务，
      // 已有运行中的任务则把时长重置为 12 小时。钩子失败只记日志，不影响下单结果。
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

      const email = await sendEmail({
        to: record.userEmail,
        subject: `✅ 定时下单成功：${state.product.productName || state.product.productId}（订单 ${order.orderSn}）`,
        html: createAutoOrderTemplate({
          productName: state.product.productName || state.product.productId,
          productImage: state.product.productImage,
          orderSn: order.orderSn,
          orderAmount: order.amount,
          skuLabel: order.skuLabel,
          items: order.items,
          num: order.num ?? state.config.num,
          requestedNum: state.config.num,
          payTool: result.payTool,
          expireAt: order.expireAt,
        }),
      }).catch(() => ({ success: false as const }))

      pushEvent(
        makeEvent('order.created', {
          title: `定时下单成功：订单 ${order.orderSn}`,
          detail: [
            order.items?.length
              ? order.items.map(item => `${item.skuLabel} × ${item.num}`).join('、')
              : order.skuLabel,
            order.amount !== undefined ? `¥${order.amount.toFixed(2)}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          tone: 'success',
          orderSn: order.orderSn,
          ...(order.amount !== undefined ? { amount: order.amount } : {}),
          emailSent: Boolean(email.success),
        })
      )
      ctx.save('now')
      ctx.log(`定时下单成功：订单 ${order.orderSn}`)
    })()

    return { controller, promise }
  },

  project(record, options = {}) {
    const state = record.state
    const events = options.full ? state.events : state.events.slice(0, LIST_EVENT_LIMIT)
    const waiting = record.status === 'running' && state.phase === 'waiting'
    const left = state.config.orderAt - Date.now()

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
        { text: '定时下单', tone: 'info' },
        phaseBadge(state),
        ...(state.config.skus?.length
          ? [{ text: `限定 ${state.config.skus.length} 个规格`, tone: 'info' as Tone }]
          : []),
      ],
      stats: [
        { key: 'planAt', label: '计划执行', value: formatPlanTime(state.config.orderAt) },
        ...(waiting && left > 0
          ? [{ key: 'left', label: '后执行', value: formatRemaining(left) }]
          : []),
        { key: 'num', label: '件', value: state.config.num },
        ...(state.attemptCount > 0
          ? [{ key: 'attempts', label: '次尝试', value: state.attemptCount }]
          : []),
      ],
      config: {
        orderAt: state.config.orderAt,
        autoOrder: {
          enabled: true,
          num: state.config.num,
          payTool: state.config.payTool,
          ...(state.config.addressId ? { addressId: state.config.addressId } : {}),
          ...(state.config.skus?.length ? { skus: state.config.skus } : {}),
        },
      },
      events,
      order: state.order ?? null,
      notice:
        state.phase === 'failed'
          ? {
              type: 'order_failed',
              title: '定时下单失败',
              ...(state.lastError ? { detail: state.lastError } : {}),
              tone: 'danger',
            }
          : null,
      ...(state.lastError && state.phase === 'failed' ? { lastError: state.lastError } : {}),
    } satisfies TaskSummary
  },

  restart(record) {
    const state = record.state
    const now = Date.now()
    // 计划时间已过的任务不能原样重跑：顺延 5 分钟，用户可在新任务里重新排期（或停止删掉）
    const orderAt =
      state.config.orderAt > now + TIMED_ORDER_MIN_LEAD_MS
        ? state.config.orderAt
        : now + RESTART_DELAY_MS

    return {
      state: {
        product: state.product,
        config: { ...state.config, orderAt },
        phase: 'waiting',
        attemptCount: 0,
        events: [],
      },
    }
  },

  durationOf(record) {
    // 到点 + 恢复窗口：让「服务器停机后重启」也能把任务恢复出来发一封「错过」通知
    return (
      (record.state.config.orderAt - record.createdAt.getTime()) / 1000 + RESTORE_WINDOW_SECONDS
    )
  },

  restore(record) {
    const state = record.state

    // 已经有结果的任务不再续跑
    if (state.phase === 'success' || state.phase === 'failed') {
      record.status = 'completed'
      return false
    }

    // 下单中途进程退出：订单可能已经建出来了，不能盲目重下，交给人去核对
    if (state.phase === 'ordering') {
      state.phase = 'failed'
      state.lastError = '下单过程中服务重启，订单结果未知，请到一手 App「我的订单」核对'
      state.events = capEvents(
        [
          makeEvent('order.failed', {
            title: '下单过程中服务重启',
            detail: state.lastError,
            tone: 'warning',
          }),
          ...state.events,
        ],
        MAX_EVENTS
      )
      record.status = 'completed'
      return false
    }

    return true
  },

  uniqueness(record, all) {
    const orderAt = record.state.config.orderAt
    const duplicate = all.find(item => {
      if (item.userId !== record.userId || item.status !== 'running') return false
      if (item.kind !== KIND) return false
      const other = item.state as TimedOrderTaskState
      return (
        other.product?.productId === record.state.product.productId &&
        // 同一商品、同一分钟内只允许一个定时任务，避免到点重复下单
        Math.abs(other.config.orderAt - orderAt) < 60_000
      )
    })

    if (duplicate) {
      throw new TaskApiError(
        ErrorCode.DUPLICATE,
        '该商品在同一分钟内已有定时下单任务，请调整时间或先停止原任务'
      )
    }
  },

  canRestore(record, all) {
    const orderAt = record.state.config.orderAt
    return !all.some(item => {
      if (item.status !== 'running' || item.kind !== KIND) return false
      const other = item.state as TimedOrderTaskState
      return (
        other.product?.productId === record.state.product.productId &&
        Math.abs(other.config.orderAt - orderAt) < 60_000
      )
    })
  },
}
