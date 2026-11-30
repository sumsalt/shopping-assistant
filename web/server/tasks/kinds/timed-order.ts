/**
 * 定时下单任务定义
 *
 * 用户在商品详情页指定一个时间点，到点自动走一遍下单链路（加购 → 结算 → 建单）。
 * 到点后「没货 / 刚被抢完 / 商品下架」这类暂时买不到的情况每 30 秒重试，最多 120 次；
 * 登录态失效、参数错误、建单结果未知等不可重试的失败立即结束并发邮件。
 *
 * 到点精度：等待按「剩余时间切片」实现（每段最多 30 秒），最后一段直接睡到目标时刻，
 * 进程重启后由 restoreAll 按 orderAt / nextRetryAt 重新计算等待，不会因为重启丢掉任务。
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
/** 等待切片上限：每 30 秒醒来一次，既能及时响应停止，也不会频繁落盘 */
const WAIT_SLICE_MS = 30_000
/**
 * 到点后重试的间隔与次数
 *
 * 抢购场景里「加购时有货、结算时刚好下架 / 被抢完」很常见，只试一次机会太小：
 * 到点后按等待切片（30 秒）重试一次，最多 120 次（约 1 小时窗口）。只对可重试错误生效——
 * 登录态失效、参数错误、建单结果未知不会重试。
 */
export const TIMED_ORDER_RETRY_INTERVAL_MS = WAIT_SLICE_MS
export const TIMED_ORDER_MAX_ATTEMPTS = 120
/** 单次等待上限：一手建单失败会锁单 3-5 分钟，冷却没结束前重试没有意义 */
const MAX_RETRY_GAP_MS = 5 * 60_000
/** 重试总窗口：正常节奏下 30 秒 × 120 次 = 1 小时，用于判断「停机太久，已经不值得再抢」 */
const RETRY_WINDOW_MS = TIMED_ORDER_RETRY_INTERVAL_MS * TIMED_ORDER_MAX_ATTEMPTS
/** 重启恢复窗口：远大于执行窗口，只为让「错过」也能恢复出来发一封通知 */
const RESTORE_WINDOW_SECONDS = 24 * 60 * 60
/** 重新发起时若计划时间已过，顺延到多久之后 */
const RESTART_DELAY_MS = 5 * 60 * 1000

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
    case 'retrying':
      return { text: '重试中', tone: 'warning' }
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
    const markFailed = async (
      message: string,
      stage?: string,
      uncertain?: boolean,
      attempts = state.attemptCount
    ) => {
      // 重试过的任务把次数写进文案，用户能一眼看出「不是没试，是真的买不到」
      const detail = attempts > 1 ? `${message}（共尝试 ${attempts} 次）` : message
      state.phase = 'failed'
      state.nextRetryAt = undefined
      state.lastError = detail
      const email = await sendEmail({
        to: record.userEmail,
        subject: `⚠️ 定时下单失败：${state.product.productName || state.product.productId}`,
        html: createAutoOrderFailedTemplate({
          productName: state.product.productName || state.product.productId,
          message: detail,
          ...(stage ? { stage } : {}),
          ...(uncertain ? { uncertain } : {}),
        }),
      }).catch(() => ({ success: false as const }))

      pushEvent(
        makeEvent('order.failed', {
          title: '定时下单失败',
          detail,
          tone: 'danger',
          emailSent: Boolean(email.success),
        })
      )
      ctx.save('now')
      ctx.log(`定时下单失败：${detail}`, 'warn')
    }

    /** 睡到指定时刻：按 30 秒切片，既能及时响应停止，也能定期刷新落盘的 updatedAt */
    const waitUntil = async (target: number) => {
      while (!controller.signal.aborted) {
        const left = target - Date.now()
        if (left <= 0) return
        await sleep(Math.min(left, WAIT_SLICE_MS), controller.signal)
        if (!controller.signal.aborted) ctx.save()
      }
    }

    const promise = (async () => {
      const target = state.config.orderAt
      const now = Date.now()
      // 中断在「重试等待」里的任务：从 nextRetryAt 继续；否则按计划时间等待
      const resumingRetry =
        state.phase === 'retrying' && Number.isFinite(state.nextRetryAt) && state.attemptCount > 0

      // 重试中的任务给一个完整重试窗口，避免重启后把还在重试的任务误判成错过
      const lateLimit = resumingRetry
        ? target + RETRY_WINDOW_MS + TIMED_ORDER_LATE_TOLERANCE_MS
        : target + TIMED_ORDER_LATE_TOLERANCE_MS

      // 已经过点太久（进程停了很久才恢复）：只通知，不再去锁库存
      if (now > lateLimit) {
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

      // 等到计划时刻；重启恢复的重试任务则等到下一次重试时刻
      await waitUntil(resumingRetry ? (state.nextRetryAt as number) : target)

      // 等待期间被用户停止：不下单，直接收尾（status 由 service.stop 落成 stopped）
      if (controller.signal.aborted) {
        ctx.log('任务在等待期间被停止，未执行下单')
        return
      }

      if (state.attemptCount >= TIMED_ORDER_MAX_ATTEMPTS) {
        await markFailed(
          `已达到最大尝试次数（${TIMED_ORDER_MAX_ATTEMPTS} 次）仍未下单成功`,
          'create'
        )
        return
      }

      // 到点后按 30 秒切片重试：只有「没货 / 被抢完 / 商品下架」这类可重试错误才继续，
      // 登录态失效、参数错误、建单结果未知一律立即结束。
      for (let attempt = state.attemptCount + 1; attempt <= TIMED_ORDER_MAX_ATTEMPTS; attempt += 1) {
        if (controller.signal.aborted) {
          ctx.log('任务在下单期间被停止，未继续尝试')
          return
        }

        state.phase = 'ordering'
        state.attemptCount = attempt
        state.nextRetryAt = undefined
        ctx.save('now')

        const adapterConfig = resolveOrderCredentials(record.accountId) ?? record.secret
        if (!adapterConfig) {
          await markFailed('下单账号不可用（账号已删除或登录态失效）', 'address', false, attempt)
          return
        }

        const adapter = getOrderAdapter('yishou', adapterConfig)
        if (!adapter) {
          await markFailed('当前平台不支持自动下单', 'create', false, attempt)
          return
        }

        const productName = state.product.productName || state.product.productId
        ctx.log(
          attempt === 1
            ? `到达计划时间，开始下单：${productName} × ${state.config.num} 件`
            : `第 ${attempt}/${TIMED_ORDER_MAX_ATTEMPTS} 次尝试下单：${productName} × ${state.config.num} 件`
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
          await markFailed(error instanceof Error ? error.message : String(error), 'create', false, attempt)
          return
        }

        if (!result.success) {
          // 结果未知（建单超时 / 5xx）：订单可能已生成，绝不重下
          // 不可重试（登录态失效 / 参数错误 / 购物车残留以外的硬错误）：重试也没用
          if (result.uncertain || !result.retryable) {
            await markFailed(result.message || '下单失败', result.stage, result.uncertain, attempt)
            return
          }

          if (attempt >= TIMED_ORDER_MAX_ATTEMPTS) {
            await markFailed(
              `${result.message || '下单失败'}（已连续尝试 ${attempt} 次，仍未成功）`,
              result.stage,
              false,
              attempt
            )
            return
          }

          // 等下一个切片再试；建单锁单的冷却更长时按冷却等，避免无意义的请求
          const gap = Math.min(
            Math.max(TIMED_ORDER_RETRY_INTERVAL_MS, result.cooldownMs ?? 0),
            MAX_RETRY_GAP_MS
          )
          state.phase = 'retrying'
          state.nextRetryAt = Date.now() + gap
          state.lastError = result.message || '下单失败'
          pushEvent(
            makeEvent('order.retrying', {
              title: `第 ${attempt} 次未成功，${formatRemaining(gap)}后重试（最多 ${TIMED_ORDER_MAX_ATTEMPTS} 次）`,
              detail: result.message || '下单失败',
              tone: 'warning',
            })
          )
          ctx.save('now')
          ctx.log(
            `第 ${attempt}/${TIMED_ORDER_MAX_ATTEMPTS} 次下单未成功：${result.message || '下单失败'}，${formatRemaining(gap)}后重试`,
            'warn'
          )

          await waitUntil(state.nextRetryAt)
          if (controller.signal.aborted) {
            ctx.log('任务在重试等待期间被停止，未继续下单')
            return
          }
          continue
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
        state.nextRetryAt = undefined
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
          subject: `✅ 定时下单成功：${productName}（订单 ${order.orderSn}）`,
          html: createAutoOrderTemplate({
            productName,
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
            title:
              attempt > 1
                ? `定时下单成功：订单 ${order.orderSn}（第 ${attempt} 次尝试）`
                : `定时下单成功：订单 ${order.orderSn}`,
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
        ctx.log(`定时下单成功：订单 ${order.orderSn}（第 ${attempt} 次尝试）`)
        return
      }
    })()

    return { controller, promise }
  },

  project(record, options = {}) {
    const state = record.state
    const events = options.full ? state.events : state.events.slice(0, LIST_EVENT_LIMIT)
    const waiting = record.status === 'running' && state.phase === 'waiting'
    const retrying = record.status === 'running' && state.phase === 'retrying'
    const left = state.config.orderAt - Date.now()
    const retryLeft = (state.nextRetryAt ?? 0) - Date.now()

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
        ...(retrying && state.nextRetryAt
          ? [{ key: 'nextRetry', label: '后重试', value: formatRemaining(retryLeft) }]
          : []),
        { key: 'num', label: '件', value: state.config.num },
        ...(state.attemptCount > 0
          ? [
              {
                key: 'attempts',
                label: '次尝试',
                // 只有真的重试过才显示上限，避免「试一次就因登录态失败」也写成 1/30
                value:
                  state.attemptCount > 1
                    ? `${state.attemptCount}/${TIMED_ORDER_MAX_ATTEMPTS}`
                    : state.attemptCount,
              },
            ]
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
        nextRetryAt: undefined,
        lastError: undefined,
        events: [],
      },
    }
  },

  durationOf(record) {
    // 到点 + 重试窗口 + 恢复窗口：既能让「没货重试」的任务在重启后继续跑，
    // 也能让停机错过的任务恢复出来发一封通知
    return (
      (record.state.config.orderAt - record.createdAt.getTime()) / 1000 +
      RETRY_WINDOW_MS / 1000 +
      RESTORE_WINDOW_SECONDS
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

    // 重试等待中进程退出：没有在建单，继续按 nextRetryAt 重试即可
    if (state.phase === 'retrying') {
      if (!Number.isFinite(state.nextRetryAt)) {
        state.nextRetryAt = Date.now()
      }
      return true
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
