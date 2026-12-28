/**
 * Tab 商品列表监控任务定义
 *
 * 循环继续复用核心库 createCancellableTabMonitor；这里只负责：
 * 输入校验、已见集合落盘、统一事件与视图。
 */

import {
  createCancellableTabMonitor,
  normalizeTabFullScanEvery,
  DEFAULT_TAB_INTERVAL_SECONDS,
  DEFAULT_TAB_FULL_SCAN_EVERY,
  THREE_OFF_TEMPLATE_ID,
  defaultTabIntervalFor,
  tabDedupeKey,
  getBatchOrderAdapter,
  placeBatchAutoOrder,
  sendEmail,
  MAX_TAB_SEEN_PRODUCTS,
  type CollectionStockResult,
  type TabMonitorConfig,
  type TabMonitorTask,
  type TabSeenProduct,
} from '@core'
import {
  normalizeSpecialSort,
  normalizeTabSort,
  type TaskKind,
  type TaskSummary,
  type Tone,
} from '@core/contract'
import { ErrorCode } from '../../utils/response'
import { listBlacklistedSupplyIds } from '../../utils/shopStore'
import { resolveAdapterConfigForUser } from '../../utils/adapterConfig'
import { ingressKeyOf } from '../../utils/networkAddresses'
import { resolveCurrentTaskAccount } from '../../utils/taskAccount'
import { TaskApiError, makeEvent } from '../engine/types'
import type { TaskKindDefinition, TaskRecordBase, TaskRunContext } from '../engine/types'
import { filterVisibleSeen } from './tab-seen'
import type { TabTaskState } from './state'
import { num, pushEvent } from './shared'
import {
  AUTO_ORDER_DISCOUNT_MAX,
  buildDiscountAutoOrderEmail,
  parseAutoOrderDiscount,
  pickDiscountAutoOrderItems,
} from './tab-auto-order'

const KIND: TaskKind = 'tab'
const VERSION = 2
const LIST_EVENT_LIMIT = 5

/**
 * 每页条数归一：下限 40
 *
 * 存量任务落盘的是旧默认 20，表单也不暴露该字段，没有「用户特意选 20」的语义，
 * 所以启动时统一抬到 40；显式传更大的值（如收藏夹那种 50）保持原样。
 */
export const normalizePageSize = (value: unknown): number => Math.max(40, num(value, 40))

/**
 * 检测间隔归一：最低 1 秒，未配置按 fallback（默认 60 秒，3 折模板 30 秒）
 *
 * Tab 监控常规轮次只抓首页，核心循环内部有请求闸门兜底。
 * 存量任务的 interval 可能为 0 / 负数，统一抬到 1，避免启动时校验失败。
 */
export const normalizeInterval = (
  value: unknown,
  fallback: number = DEFAULT_TAB_INTERVAL_SECONDS
): number => {
  // 空串在 Number('') 里是 0，会被误抬成 1 秒；未填就是默认值
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback
  }
  return Math.max(1, Math.round(num(value, fallback)))
}

/**
 * 规范化每日重建时刻列表：只接受 "HH:mm"（0-23:00-59），去重、排序、最多 10 个。
 * 非法项丢弃；全部非法时返回 undefined（交给 core 用默认值）。
 */
const normalizeResetTimes = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const valid = value
    .map(item => {
      const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(item ?? '').trim())
      if (!match) return null
      const hour = Math.min(23, Number(match[1]))
      return `${String(hour).padStart(2, '0')}:${match[2]}`
    })
    .filter((item): item is string => item !== null)
  const unique = Array.from(new Set(valid)).sort()
  return unique.length > 0 ? unique.slice(0, 10) : undefined
}

/**
 * 默认检测间隔：专题监控固定 60 秒；Tab / 优惠券按活动模板判断，
 * 早期调用没传模板 ID 时按 Tab 名称前缀「3折」回退
 */
const defaultIntervalFor = (
  source: 'tab' | 'coupon' | 'special',
  templateId: unknown,
  tabName: unknown
): number => {
  if (source === 'special') return DEFAULT_TAB_INTERVAL_SECONDS
  const id =
    String(templateId ?? '').trim() ||
    (String(tabName ?? '').trim().startsWith('3折') ? THREE_OFF_TEMPLATE_ID : '')
  return defaultTabIntervalFor(id)
}

/** 已落盘任务按来源、模板 ID 或名称前缀判定默认检测间隔 */
const defaultIntervalOfTask = (state: TabTaskState): number =>
  defaultIntervalFor(state.config.source ?? 'tab', state.config.templateId, state.tab.name)

export const tabDefinition: TaskKindDefinition<TabTaskState> = {
  kind: KIND,
  label: 'Tab 监控',
  version: VERSION,

  resolveAccount({ user, ingress }) {
    // 跟随当前激活账号：有凭证就带，匿名模式则快照匿名配置。
    // 当前账号按入口区分，必须带上本次请求的入口。
    const resolved = resolveAdapterConfigForUser(user.username, ingressKeyOf(ingress?.publicIp))
    return { accountId: resolved.account?.id ?? '', secret: resolved.config, hasCredential: resolved.hasCredential }
  },

  create({ body, user, secret }) {
    const rawSource = String(body?.config?.source ?? '').trim()
    const source: 'tab' | 'coupon' | 'special' =
      rawSource === 'coupon' ? 'coupon' : rawSource === 'special' ? 'special' : 'tab'
    const dailyResetTimes = normalizeResetTimes(body?.config?.dailyResetTimes)
    const couponId =
      source === 'coupon' ? String(body?.config?.couponId ?? body?.couponId ?? '').trim() : ''
    const specialId =
      source === 'special'
        ? String(body?.config?.specialId ?? body?.specialId ?? body?.tabId ?? '').trim()
        : ''

    if (source === 'coupon') {
      if (!couponId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '优惠券 ID 不能为空')
    } else if (source === 'special') {
      if (!specialId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '专题 ID 不能为空')
    } else if (!body?.tabId) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, 'Tab ID 不能为空')
    }
    if (!body?.tabName) throw new TaskApiError(ErrorCode.INVALID_PARAMS, 'Tab 名称不能为空')

    // 折扣自动下单：创建时默认开启，默认 1.1 折；显式 enabled=false 可关闭
    const rawAutoOrder = body?.config?.autoOrder
    const autoOrderEnabled =
      rawAutoOrder === undefined || rawAutoOrder === null
        ? true
        : typeof rawAutoOrder === 'object'
          ? rawAutoOrder.enabled !== false
          : Boolean(rawAutoOrder)
    const autoOrderDiscount = parseAutoOrderDiscount(
      rawAutoOrder && typeof rawAutoOrder === 'object' ? rawAutoOrder.maxDiscount : undefined
    )
    if (autoOrderDiscount === null) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        `折扣自动下单阈值需为 0~${AUTO_ORDER_DISCOUNT_MAX} 折之间的数字`
      )
    }
    if (autoOrderEnabled && !(secret?.uid && secret?.token)) {
      throw new TaskApiError(
        ErrorCode.AUTH_REQUIRED,
        '折扣自动下单需要一手登录态，请先切换到带登录态的账号，或关闭「折扣自动下单」'
      )
    }

    const templateId = String(body?.config?.templateId ?? body?.templateId ?? '').trim()
    const defaultInterval = defaultIntervalFor(source, templateId, body?.tabName)

    void user

    return {
      state: {
        // coupon / special 模式下 tab.id 复用券 ID / 专题 ID 作标识，保留 tab.name 作为显示名
        tab: {
          id: source === 'coupon' ? couponId : source === 'special' ? specialId : String(body.tabId),
          name: String(body.tabName),
        },
        config: {
          source,
          ...(source === 'coupon' ? { couponId } : {}),
          ...(source === 'special' ? { specialId } : {}),
          ...(templateId ? { templateId } : {}),
          interval: normalizeInterval(body?.config?.interval, defaultInterval),
          duration: num(body?.config?.duration, 7 * 24 * 60 * 60),
          ...(body?.config?.page !== undefined ? { page: num(body.config.page, 1) } : {}),
          ...(body?.config?.pageSize !== undefined ? { pageSize: normalizePageSize(body.config.pageSize) } : {}),
          fullScanEvery: normalizeTabFullScanEvery(body?.config?.fullScanEvery),
          ...(source === 'special'
            ? { sort: normalizeSpecialSort(body?.config?.sort) }
            : body?.config?.sort !== undefined
              ? { sort: normalizeTabSort(body.config.sort) }
              : {}),
          ...(body?.config?.minPrice !== undefined ? { minPrice: num(body.config.minPrice, 0) } : {}),
          ...(body?.config?.maxPrice !== undefined ? { maxPrice: num(body.config.maxPrice, 0) } : {}),
          ...(body?.config?.minChangeCount !== undefined
            ? { minChangeCount: num(body.config.minChangeCount, 2) }
            : {}),
          ...(dailyResetTimes ? { dailyResetTimes } : {}),
          ...(body?.config?.dailyResetEnabled !== undefined
            ? { dailyResetEnabled: Boolean(body.config.dailyResetEnabled) }
            : {}),
          ...(Array.isArray(body?.config?.dailyResetHours) && body.config.dailyResetHours.length > 0
            ? {
                dailyResetHours: body.config.dailyResetHours
                  .map((hour: unknown) => Math.min(23, Math.max(0, Math.floor(num(hour, 0))))),
              }
            : {}),
          ...(typeof body?.config?.dailyResetHour === 'number'
            ? { dailyResetHour: Math.min(23, Math.max(0, Math.floor(body.config.dailyResetHour))) }
            : {}),
          autoOrder: { enabled: autoOrderEnabled, maxDiscount: autoOrderDiscount },
        },
        checkCount: 0,
        detectedCount: 0,
        currentTotal: 0,
        seenProductIds: [],
        seenProducts: [],
        orderedProductKeys: [],
        events: [],
      },
    }
  },

  /**
   * 手动触发一次全量抓取
   *
   * 只写 pending 标记，实际抓取由运行中的循环在执行前消费（见 run 里的
   * consumeFullScanRequest）。覆盖上一次的结果，避免按钮读到旧状态。
   */
  requestFullScan(record) {
    record.state.manualScan = { status: 'pending', requestedAt: Date.now() }
  },

  run(record: TaskRecordBase<TabTaskState>, ctx: TaskRunContext) {
    const state = record.state
    const task: TabMonitorTask = {
      recipient: record.userEmail,
      tabName: state.tab.name,
    }

    // 新建 / 重启从零开始；续跑保留重启前的统计
    if (!ctx.resume) {
      state.checkCount = 0
      state.detectedCount = 0
      state.currentTotal = 0
      state.lastDetectedAt = undefined
      state.events = []
    }

    // 每页条数统一提升到 40：存量任务落盘的是旧默认 20，启动时归一并写回，
    // 保证落盘一致、重新发起也沿用（见 normalizePageSize）
    const pageSize = normalizePageSize(state.config.pageSize)
    if (state.config.pageSize !== pageSize) {
      state.config.pageSize = pageSize
    }

    // 检测间隔默认值按模板区分：3 折模板 30 秒，其他 Tab 与优惠券 60 秒
    const defaultInterval = defaultIntervalOfTask(state)

    // 老任务迁移：旧策略是「每轮扫多页 + 有新品触发全量」，
    // 统一切到新节奏：按模板默认间隔抓首页，每 30 次首页全量一次
    if (state.config.fullScanEvery === undefined) {
      state.config.interval = defaultInterval
      delete (state.config as { scanPages?: number }).scanPages
    }

    // 检测间隔同样归一：老任务可能落盘 0 / 负数，抬到 1 秒再交给核心循环；未配置按模板默认
    const interval = normalizeInterval(state.config.interval, defaultInterval)
    if (state.config.interval !== interval) {
      state.config.interval = interval
    }

    // 老版本默认 20 次，统一迁移到新默认 30 次；其他显式值保留
    if (state.config.fullScanEvery === undefined || state.config.fullScanEvery === 20) {
      state.config.fullScanEvery = DEFAULT_TAB_FULL_SCAN_EVERY
    }

    const fullScanEvery = normalizeTabFullScanEvery(state.config.fullScanEvery)
    if (state.config.fullScanEvery !== fullScanEvery) {
      state.config.fullScanEvery = fullScanEvery
    }

    // 已移除「逐轮对比」模式：老任务落盘的 mode 字段直接清掉，统一按累计新商品运行
    if ('mode' in state.config) {
      delete (state.config as { mode?: unknown }).mode
    }

    // 折扣自动下单：每翻一页，筛选折扣 ≤ 阈值且任务内没买过的商品合并成一单
    const autoOrderPolicy = state.config.autoOrder
    const autoOrderAdapter =
      autoOrderPolicy?.enabled && record.secret
        ? getBatchOrderAdapter('yishou', record.secret)
        : null

    const handlePageAutoOrder = async (items: CollectionStockResult[]): Promise<void> => {
      if (!autoOrderPolicy?.enabled || !autoOrderAdapter || state.autoOrderBlocked) return

      const orderedKeys = new Set(state.orderedProductKeys ?? [])
      const candidates = pickDiscountAutoOrderItems(items, {
        maxDiscount: autoOrderPolicy.maxDiscount,
        orderedKeys,
      })
      if (candidates.length === 0) return

      try {
        const result = await placeBatchAutoOrder(autoOrderAdapter, {
          goods: candidates.map(item => ({
            goodsId: item.productId,
            goodsNo: item.productNo || '',
          })),
        })

        if (result.success) {
          // 结算时被静默忽略（无货）的商品不记已下单，后续轮次还可再试；
          // 适配器没返回已结算商品时保底按本批全部商品记录，避免重复下单
          const orderedIds = new Set((result.orderedGoods ?? []).map(item => item.goodsId))
          const newlyOrdered =
            orderedIds.size > 0
              ? candidates.filter(item => orderedIds.has(item.productId))
              : candidates

          if (newlyOrdered.length > 0) {
            const keys = new Set(state.orderedProductKeys ?? [])
            for (const item of newlyOrdered) keys.add(tabDedupeKey(item))
            state.orderedProductKeys = [...keys]
          }

          const orderSn = result.orderSn || ''
          pushEvent(
            state,
            makeEvent('order.created', {
              title: `折扣自动下单成功（≤${autoOrderPolicy.maxDiscount}折，${newlyOrdered.length} 个商品）`,
              detail: `订单 ${orderSn}${
                result.orderAmount !== undefined
                  ? ` · 金额 ¥${Number(result.orderAmount).toFixed(2)}`
                  : ''
              }`,
              tone: 'success',
              orderSn,
              ...(result.orderAmount !== undefined ? { amount: result.orderAmount } : {}),
              items: newlyOrdered.slice(0, 20).map(item => ({
                productId: item.productId,
                productName: item.productName,
                price: item.price,
                ...(item.productNo ? { productNo: item.productNo } : {}),
              })),
            }),
            { dedupe: false }
          )

          const orderedById = new Map(
            (result.orderedGoods ?? []).map(item => [item.goodsId, item])
          )
          await sendEmail({
            to: record.userEmail,
            subject: `✅ 折扣自动下单成功：${state.tab.name}（订单 ${orderSn}）`,
            html: buildDiscountAutoOrderEmail({
              tabName: state.tab.name,
              maxDiscount: autoOrderPolicy.maxDiscount,
              orderSn,
              orderAmount: result.orderAmount,
              expireAt: result.expireAt,
              goods: newlyOrdered.map(item => ({
                productName: item.productName,
                ...(item.productNo ? { productNo: item.productNo } : {}),
                num: orderedById.get(item.productId)?.num ?? 0,
                price: item.price,
              })),
            }),
          }).catch(() => undefined)

          ctx.save('now')
          return
        }

        // 不可重试（登录失效 / 建单结果未知 / 5xx 锁单）熔断本任务的自动下单，
        // 避免结果不确定时重复建单；可重试（无货 / 被抢完 / 优惠变动）下一轮再试
        if (!result.retryable) {
          state.autoOrderBlocked = result.message || '自动下单失败'
        }
        pushEvent(
          state,
          makeEvent('order.failed', {
            title: result.retryable ? '折扣自动下单暂时失败' : '折扣自动下单已停止',
            detail: result.message || '未知原因',
            tone: result.uncertain ? 'danger' : 'warning',
          })
        )
        ctx.save('now')
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error('[Tab监控] 折扣自动下单异常:', error)
        pushEvent(
          state,
          makeEvent('order.failed', {
            title: '折扣自动下单异常',
            detail: message,
            tone: 'danger',
          })
        )
        ctx.save('now')
      }
    }

    const config: TabMonitorConfig = {
      ...state.config,
      tabId: state.tab.id,
      taskId: record.id,
      // 跟随创建时的账号凭证；老任务没有 secret，回退到 {} 即匿名模式
      adapterConfig: record.secret ?? {},
      ...(ctx.durationSeconds !== undefined ? { duration: ctx.durationSeconds } : {}),
      initialCheckCount: state.checkCount,
      initialDetectedCount: state.detectedCount,
      // 每轮实时读取黑名单：运行中拉黑也能立刻生效
      getBlacklistedSuppliers: () => listBlacklistedSupplyIds(record.userId),
      ...(autoOrderPolicy?.enabled && autoOrderAdapter
        ? { onPageScanned: handlePageAutoOrder }
        : {}),
      ...(ctx.resume
        ? {
            fullInitialScan: false,
            initialSeenProducts: state.seenProducts ?? [],
            initialSeenProductIds: state.seenProductIds ?? [],
          }
        : { fullInitialScan: true }),
      // 卡片上的「全量抓取」按钮只往 state 里写 pending，这里消费它：
      // 读取即清零（改 running），核心循环收到 true 后立刻抓全部页重建一次基线
      consumeFullScanRequest: () => {
        const scan = state.manualScan
        if (!scan || scan.status !== 'pending') return false
        state.manualScan = { ...scan, status: 'running', startedAt: Date.now() }
        ctx.save('now')
        return true
      },
    }

    const runner = createCancellableTabMonitor(
      task,
      config,
      progress => {
        state.checkCount = progress.checkCount
        state.detectedCount = progress.detectedCount
        state.currentTotal = progress.currentTotal

        // 已见集合平时只增不减；每日重建时 resetSeen=true 必须整体替换
        if (progress.resetSeen || progress.newlySeenProducts?.length) {
          const seen = progress.resetSeen ? new Set<string>() : new Set(state.seenProductIds ?? [])
          const products = progress.resetSeen ? [] : [...(state.seenProducts ?? [])]

          for (const item of progress.newlySeenProducts ?? []) {
            seen.add(item.productId)
            if (products.length < MAX_TAB_SEEN_PRODUCTS) products.push(item as TabSeenProduct)
          }

          state.seenProductIds = [...seen]
          state.seenProducts = products
        }

        // 全量对账的在售状态增量：按去重键找到已见记录更新 inStock，供前端无货标记。
        // 与上面的新增/重建分开处理——对账轮次可能没有任何新商品。
        if (progress.stockUpdates?.length) {
          const inStockByKey = new Map(progress.stockUpdates.map(item => [item.key, item.inStock]))
          // 这里用数组副本再整体写回，避免原地改到 state 里被 ctx.save() 前的共享引用
          const products = (state.seenProducts ?? []).map(item => {
            const key = tabDedupeKey(item)
            const next = inStockByKey.get(key)
            return next === undefined || item.inStock === next ? item : { ...item, inStock: next }
          })
          state.seenProducts = products
        }

        // 手动全量抓取的收尾：running → done / failed，卡片据此提示结果
        if (progress.manualScan) {
          const finishedAt = Date.now()
          const previous = state.manualScan
          const requestedAt = previous?.requestedAt ?? finishedAt
          const startedAt = previous?.startedAt ?? finishedAt

          state.manualScan = progress.manualScan.error
            ? {
                status: 'failed',
                requestedAt,
                startedAt,
                finishedAt,
                error: progress.manualScan.error,
              }
            : {
                status: 'done',
                requestedAt,
                startedAt,
                finishedAt,
                scanned: progress.manualScan.scanned,
                added: progress.manualScan.added,
              }
        }

        ctx.save()
      },
      result => {
        if (result.detected && result.changeInfo) {
          state.lastDetectedAt = Date.now()
          const info = result.changeInfo
          const newProducts = info.newProducts ?? []
          const titles = newProducts
            .slice(0, 5)
            .map(item => item.productNameWithoutBrand || item.productName)
            .filter(Boolean)

          pushEvent(
            state,
            makeEvent('tab.new_items', {
              title: `发现 ${newProducts.length} 个新商品`,
              ...(titles.length ? { detail: titles.join('、') } : {}),
              tone: 'success',
              emailSent: Boolean(result.emailSent),
              count: newProducts.length,
              items: newProducts.slice(0, 10).map(item => ({
                productId: item.productId,
                productName: item.productNameWithoutBrand || item.productName,
                price: item.price,
                ...(item.productNo ? { productNo: item.productNo } : {}),
              })),
            })
          )
        }
        ctx.save()
      }
    )

    // 循环结束时（停止 / 到期 / 异常）把没来得及执行的请求收尾：
    // 否则前端按钮会一直停在「抓取中」，等到轮询超时才提示
    return {
      controller: runner.controller,
      promise: runner.promise.finally(() => {
        const scan = state.manualScan
        if (scan && (scan.status === 'pending' || scan.status === 'running')) {
          state.manualScan = {
            ...scan,
            status: 'failed',
            finishedAt: Date.now(),
            error: '任务已结束，本次全量抓取未完成',
          }
          ctx.save('now')
        }
      }),
    }
  },

  project(record, options = {}) {
    const state = record.state
    const seenProducts = state.seenProducts ?? []
    // 与「累计商品」弹窗同一口径：先记录后拉黑的商品不再计数
    const seenCount =
      seenProducts.length > 0
        ? filterVisibleSeen(seenProducts, listBlacklistedSupplyIds(record.userId)).length
        : (state.seenProductIds?.length ?? 0)
    const events = options.full ? state.events : state.events.slice(0, LIST_EVENT_LIMIT)

    return {
      id: record.id,
      kind: KIND,
      status: record.status,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
      target: {
        type: 'tab',
        id: state.tab.id,
        name: state.tab.name,
        subtitle:
          state.config.source === 'coupon'
            ? `优惠券 ID：${state.config.couponId ?? state.tab.id}`
            : state.config.source === 'special'
              ? `专题 ID：${state.config.specialId ?? state.tab.id}`
              : `Tab ID：${state.tab.id}`,
      },
      badges: [
        ...(state.config.source === 'coupon'
          ? [{ text: '优惠券', tone: 'warning' as Tone }]
          : state.config.source === 'special'
            ? [{ text: '专题', tone: 'info' as Tone }]
            : []),
        { text: '累计新商品', tone: 'success' as Tone },
        ...(state.config.autoOrder?.enabled
          ? [{ text: `≤${state.config.autoOrder.maxDiscount}折自动下单`, tone: 'warning' as Tone }]
          : []),
      ],
      stats: [
        { key: 'checks', label: '次检测', value: state.checkCount },
        { key: 'detected', label: '次提醒', value: state.detectedCount },
        { key: 'total', label: '本轮抓取', value: state.currentTotal },
        { key: 'seen', label: '已记录商品', value: seenCount },
      ],
      config: {
        interval: state.config.interval,
        duration: state.config.duration,
        fullScanEvery: state.config.fullScanEvery,
        ...(state.config.source === 'coupon' && state.config.couponId
          ? { couponId: state.config.couponId }
          : {}),
        ...(state.config.source === 'special' && state.config.specialId
          ? { specialId: state.config.specialId }
          : {}),
      },
      events,
      order: null,
      notice: state.autoOrderBlocked
        ? {
            type: 'order_failed' as const,
            title: '折扣自动下单已停止',
            detail: state.autoOrderBlocked,
            tone: 'danger' as Tone,
          }
        : null,
      ...(state.manualScan ? { scan: { ...state.manualScan } } : {}),
      ...(state.lastError ? { lastError: state.lastError } : {}),
    } satisfies TaskSummary
  },

  restart(record) {
    const state = record.state
    return {
      state: {
        tab: state.tab,
        config: state.config,
        checkCount: 0,
        detectedCount: 0,
        currentTotal: 0,
        seenProductIds: [],
        seenProducts: [],
        events: [],
      },
    }
  },

  // 重发时切到当前激活账号（Tab 无通道概念，直接快照账号 ID + 凭证）
  resolveRestartAccount({ record, user, ingress }) {
    const resolved = resolveCurrentTaskAccount(user.username, undefined, ingressKeyOf(ingress?.publicIp))
    if (record.state.config.autoOrder?.enabled && !resolved.hasCredential) {
      throw new TaskApiError(
        ErrorCode.AUTH_REQUIRED,
        '折扣自动下单需要一手登录态，请先切换到带登录态的账号'
      )
    }
    return resolved
  },

  durationOf(record) {
    return record.state.config.duration
  },

  // 重发即替换：先移除旧任务再创建，避免同一 Tab / 券留下两个运行中监控
  removeOriginalOnRestart: true,

  uniqueness(record, all) {
    // 优惠券与 Tab 是两个命名空间：同一串 ID 可能既是券 ID 又是 Tab ID，需带来源前缀；
    // 老任务没有 source 字段时按 tab 处理（couponId 缺失也回退到 tab.id）。
    const keyOf = (state: TabTaskState): string =>
      state.config.source === 'coupon'
        ? `coupon:${String(state.config.couponId ?? state.tab.id).trim()}`
        : state.config.source === 'special'
          ? `special:${String(state.config.specialId ?? state.tab.id).trim()}`
          : `tab:${String(state.tab.id).trim()}`

    const key = keyOf(record.state)
    const duplicate = all.find(
      item =>
        item.userId === record.userId &&
        item.status === 'running' &&
        keyOf(item.state as TabTaskState) === key
    )
    if (!duplicate) return

    const state = record.state
    const label =
      state.config.source === 'coupon'
        ? `优惠券 ${String(state.config.couponId ?? state.tab.id).trim()}`
        : state.config.source === 'special'
          ? `专题 ${String(state.config.specialId ?? state.tab.id).trim()}`
          : `Tab ${String(state.tab.id).trim()}`
    throw new TaskApiError(ErrorCode.DUPLICATE, `${label} 已有监控任务在运行，请先删除后再发起`)
  },

  restore(record) {
    // 3 折模板默认间隔由 60 秒调整为 30 秒：未记录 templateId 的存量任务
    // 仍为旧默认 60 秒时迁移；带 templateId 的任务显式配置保留
    const defaultInterval = defaultIntervalOfTask(record.state)
    if (
      !record.state.config.templateId &&
      record.state.config.interval === DEFAULT_TAB_INTERVAL_SECONDS &&
      defaultInterval !== DEFAULT_TAB_INTERVAL_SECONDS
    ) {
      record.state.config.interval = defaultInterval
    }
    // 已移除的「逐轮对比」模式字段直接清掉
    if ('mode' in record.state.config) {
      delete (record.state.config as { mode?: unknown }).mode
    }
    // 老任务只存了 ID：补出详情，保证「查看累计商品」有内容
    if (!record.state.seenProducts?.length && record.state.seenProductIds?.length) {
      const firstSeenAt = record.createdAt.toISOString()
      record.state.seenProducts = record.state.seenProductIds.map(productId => ({
        productId,
        productName: '',
        price: 0,
        firstSeenAt,
      }))
    }
    return true
  },

  onError(record, error) {
    record.state.lastError = error instanceof Error ? error.message : String(error)
  },
}
