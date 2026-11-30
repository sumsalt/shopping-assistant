/**
 * 定时下单任务定义测试
 *
 * 覆盖：入参校验、到点执行一次、失败落事件、等待中停止、错过时间、重启顺延、查重。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskRecordBase, TaskRunContext } from '../engine/types'
import type { TimedOrderTaskState } from './state'

const h = vi.hoisted(() => ({
  placeAutoOrder: vi.fn(),
  getOrderAdapter: vi.fn(),
  sendEmail: vi.fn(),
  resolveOrderAccount: vi.fn(),
  assertOrderAddress: vi.fn(),
  resolveOrderCredentials: vi.fn(),
  resolveCurrentTaskAccount: vi.fn(),
  ensureAutoRenewFromOrder: vi.fn(),
}))

vi.mock('@core', async importOriginal => {
  const actual = await importOriginal<typeof import('@core')>()
  return {
    ...actual,
    placeAutoOrder: h.placeAutoOrder,
    getOrderAdapter: h.getOrderAdapter,
    sendEmail: h.sendEmail,
  }
})

vi.mock('./collection-support', () => ({
  resolveOrderAccount: h.resolveOrderAccount,
  assertOrderAddress: h.assertOrderAddress,
  resolveOrderCredentials: h.resolveOrderCredentials,
}))

vi.mock('../auto-renew', () => ({
  ensureAutoRenewFromOrder: h.ensureAutoRenewFromOrder,
}))

vi.mock('../../utils/taskAccount', () => ({
  resolveCurrentTaskAccount: h.resolveCurrentTaskAccount,
  describeTaskAccount: () => undefined,
}))

const {
  timedOrderDefinition,
  TIMED_ORDER_LATE_TOLERANCE_MS,
  TIMED_ORDER_RETRY_INTERVAL_MS,
  TIMED_ORDER_MAX_ATTEMPTS,
} = await import('./timed-order')

const NOW = new Date('2026-11-28T12:00:00+08:00').getTime()

const makeCtx = (): TaskRunContext => ({
  save: () => {},
  resume: false,
  log: () => {},
})

const makeState = (
  overrides: Partial<TimedOrderTaskState['config']> = {}
): TimedOrderTaskState => ({
  product: {
    productId: 'G1',
    productName: '测试商品',
    productNo: 'NO1',
  },
  config: {
    orderAt: NOW + 10_000,
    num: 1,
    payTool: '4',
    ...overrides,
  },
  phase: 'waiting',
  attemptCount: 0,
  events: [],
})

const makeRecord = (state: TimedOrderTaskState): TaskRecordBase<TimedOrderTaskState> => ({
  id: 'timed_order_1',
  kind: 'timed-order',
  userId: 'u1',
  userEmail: 'a@b.c',
  status: 'running',
  createdAt: new Date(NOW),
  updatedAt: new Date(NOW),
  version: 2,
  state,
  accountId: 'acc1',
  secret: { uid: 'u', token: 't' },
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  h.placeAutoOrder.mockReset()
  h.getOrderAdapter.mockReset().mockReturnValue({})
  h.sendEmail.mockReset().mockResolvedValue({ success: true })
  h.resolveOrderAccount.mockReset().mockReturnValue({ accountId: 'acc1', adapterConfig: { uid: 'u' } })
  h.assertOrderAddress.mockReset().mockResolvedValue(undefined)
  h.resolveOrderCredentials.mockReset().mockReturnValue({ uid: 'u', token: 't' })
  h.resolveCurrentTaskAccount.mockReset().mockReturnValue({
    accountId: 'acc1',
    secret: { uid: 'u', token: 't' },
    hasCredential: true,
  })
  h.ensureAutoRenewFromOrder.mockReset().mockImplementation(async (guard: { autoRenewTriggered?: boolean }) => {
    guard.autoRenewTriggered = true
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('timedOrderDefinition.create', () => {
  const baseBody = {
    product: { productId: 'G1', productName: '测试商品', productNo: 'NO1' },
    config: { orderAt: NOW + 60_000, num: 2, payTool: '4' },
  }

  it('正常创建：落商品、计划时间、件数与等待态', async () => {
    const { state } = await timedOrderDefinition.create({
      body: baseBody,
      user: { username: 'u1', email: 'a@b.c' },
      accountId: 'acc1',
    })

    expect(state.product.productNo).toBe('NO1')
    expect(state.config.orderAt).toBe(NOW + 60_000)
    expect(state.config.num).toBe(2)
    expect(state.phase).toBe('waiting')
    expect(state.attemptCount).toBe(0)
  })

  it('缺少货号时拒绝：下单必须按 goods_no 加购', async () => {
    await expect(
      timedOrderDefinition.create({
        body: { ...baseBody, product: { productId: 'G1' } },
        user: { username: 'u1', email: 'a@b.c' },
        accountId: 'acc1',
      })
    ).rejects.toThrow(/货号/)
  })

  it('计划时间太近拒绝（至少 5 秒后）', async () => {
    await expect(
      timedOrderDefinition.create({
        body: { ...baseBody, config: { orderAt: NOW + 1_000 } },
        user: { username: 'u1', email: 'a@b.c' },
        accountId: 'acc1',
      })
    ).rejects.toThrow(/5 秒/)
  })

  it('计划时间超过 30 天拒绝', async () => {
    await expect(
      timedOrderDefinition.create({
        body: { ...baseBody, config: { orderAt: NOW + 31 * 24 * 60 * 60 * 1000 } },
        user: { username: 'u1', email: 'a@b.c' },
        accountId: 'acc1',
      })
    ).rejects.toThrow(/30 天/)
  })

  it('件数越界拒绝', async () => {
    await expect(
      timedOrderDefinition.create({
        body: { ...baseBody, config: { orderAt: NOW + 60_000, num: 0 } },
        user: { username: 'u1', email: 'a@b.c' },
        accountId: 'acc1',
      })
    ).rejects.toThrow(/购买件数/)
  })

  it('下单账号没有登录态拒绝', async () => {
    h.resolveOrderAccount.mockReturnValue(null)
    await expect(
      timedOrderDefinition.create({
        body: baseBody,
        user: { username: 'u1', email: 'a@b.c' },
        accountId: 'acc1',
      })
    ).rejects.toThrow(/登录态/)
  })

  it('创建时校验收货地址，避免到点才发现没有地址', async () => {
    await timedOrderDefinition.create({
      body: baseBody,
      user: { username: 'u1', email: 'a@b.c' },
      accountId: 'acc1',
    })
    expect(h.assertOrderAddress).toHaveBeenCalledTimes(1)
  })

  it('resolveAccount 在没有登录态时直接拒绝', () => {
    h.resolveCurrentTaskAccount.mockReturnValue({ accountId: '', hasCredential: false })
    expect(() =>
      timedOrderDefinition.resolveAccount({ body: {}, user: { username: 'u1', email: '' } })
    ).toThrow(/登录态/)
  })
})

describe('timedOrderDefinition.run', () => {
  it('到点执行一次下单，成功后落订单与事件', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: true,
      stage: 'done',
      orderSn: 'SN20261128001',
      orderAmount: 88.5,
      payTool: '4',
      skuLabel: '红色 M',
      num: 1,
      items: [{ sku: 'S1', skuLabel: '红色 M', num: 1 }],
    })

    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    // 到点前不应发起下单
    await vi.advanceTimersByTimeAsync(9_000)
    expect(h.placeAutoOrder).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_500)
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(1)
    expect(h.placeAutoOrder.mock.calls[0][1]).toMatchObject({
      goodsId: 'G1',
      goodsNo: 'NO1',
      config: { enabled: true, num: 1, payTool: '4' },
    })
    expect(record.state.phase).toBe('success')
    expect(record.state.attemptCount).toBe(1)
    expect(record.state.order?.orderSn).toBe('SN20261128001')
    expect(record.state.events[0].type).toBe('order.created')
    expect(record.state.events[0].emailSent).toBe(true)

    // 成功后补 12 小时续期任务（与库存 / 价格自动下单一致）
    expect(h.ensureAutoRenewFromOrder).toHaveBeenCalledTimes(1)
    expect(h.ensureAutoRenewFromOrder.mock.calls[0][0]).toMatchObject({
      accountId: 'acc1',
      userId: 'u1',
      userEmail: 'a@b.c',
      id: 'timed_order_1',
    })
    await Promise.resolve()
    expect(record.state.autoRenewTriggered).toBe(true)
  })

  it('不可重试的下单失败：立即结束，不重试', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: false,
      stage: 'create',
      message: '登录态失效',
      num: 1,
    })

    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    await vi.advanceTimersByTimeAsync(11_000)
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(1)
    expect(record.state.phase).toBe('failed')
    expect(record.state.lastError).toBe('登录态失效')
    expect(record.state.events[0].type).toBe('order.failed')
    expect(record.state.order).toBeUndefined()
    expect(h.ensureAutoRenewFromOrder).not.toHaveBeenCalled()
  })

  it('建单结果未知：不再重试，避免重复下单', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: false,
      stage: 'create',
      message: '建单请求中断，订单可能已生成',
      uncertain: true,
      cooldownMs: 180_000,
      num: 1,
    })

    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    await vi.advanceTimersByTimeAsync(11_000)
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(1)
    expect(record.state.phase).toBe('failed')
  })

  it('没货 / 下架：按 30 秒切片重试，成功后结束', async () => {
    h.placeAutoOrder
      .mockResolvedValueOnce({
        success: false,
        stage: 'confirm',
        message: '结算时该商品已下架，请返回进货车重新选择结算商品[E011]',
        retryable: true,
        num: 1,
      })
      .mockResolvedValueOnce({
        success: false,
        stage: 'confirm',
        message: '结算时该商品已无库存（可能刚被抢完）',
        retryable: true,
        num: 1,
      })
      .mockResolvedValueOnce({
        success: true,
        stage: 'done',
        orderSn: 'SN20261128009',
        orderAmount: 66,
        payTool: '4',
        skuLabel: '黑色 L',
        num: 1,
        items: [{ sku: 'S1', skuLabel: '黑色 L', num: 1 }],
      })

    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    await vi.advanceTimersByTimeAsync(11_000)
    // 第一次失败后等 1 分钟
    expect(h.placeAutoOrder).toHaveBeenCalledTimes(1)
    expect(record.state.phase).toBe('retrying')
    expect(record.state.nextRetryAt).toBe(NOW + 10_000 + TIMED_ORDER_RETRY_INTERVAL_MS)

    await vi.advanceTimersByTimeAsync(TIMED_ORDER_RETRY_INTERVAL_MS + 1_000)
    expect(h.placeAutoOrder).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(TIMED_ORDER_RETRY_INTERVAL_MS + 1_000)
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(3)
    expect(record.state.phase).toBe('success')
    expect(record.state.attemptCount).toBe(3)
    expect(record.state.order?.orderSn).toBe('SN20261128009')
    // 两次重试各留一条事件，最后一条是下单成功
    expect(record.state.events.filter(item => item.type === 'order.retrying')).toHaveLength(2)
    expect(record.state.events[0].type).toBe('order.created')
  })

  it('重试用尽：最多尝试 120 次后失败并写明次数', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: false,
      stage: 'confirm',
      message: '商品已下架',
      retryable: true,
      num: 1,
    })

    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    await vi.advanceTimersByTimeAsync(
      11_000 + TIMED_ORDER_RETRY_INTERVAL_MS * TIMED_ORDER_MAX_ATTEMPTS
    )
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(TIMED_ORDER_MAX_ATTEMPTS)
    expect(record.state.attemptCount).toBe(TIMED_ORDER_MAX_ATTEMPTS)
    expect(record.state.phase).toBe('failed')
    expect(record.state.lastError).toContain(`共尝试 ${TIMED_ORDER_MAX_ATTEMPTS} 次`)
    expect(h.sendEmail).toHaveBeenCalledTimes(1)
  })

  it('重试等待中被停止：不再下单', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: false,
      stage: 'confirm',
      message: '商品已下架',
      retryable: true,
      num: 1,
    })

    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    await vi.advanceTimersByTimeAsync(11_000)
    expect(record.state.phase).toBe('retrying')

    runner.controller.abort()
    await vi.advanceTimersByTimeAsync(TIMED_ORDER_RETRY_INTERVAL_MS * 3)
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(1)
  })

  it('等待期间被停止：不下单', async () => {
    const record = makeRecord(makeState())
    const runner = timedOrderDefinition.run(record, makeCtx())

    await vi.advanceTimersByTimeAsync(2_000)
    runner.controller.abort()
    await vi.advanceTimersByTimeAsync(20_000)
    await runner.promise

    expect(h.placeAutoOrder).not.toHaveBeenCalled()
  })

  it('已经过点太多：标记错过并发通知，不再下单', async () => {
    const record = makeRecord(
      makeState({ orderAt: NOW - TIMED_ORDER_LATE_TOLERANCE_MS - 60_000 })
    )
    const runner = timedOrderDefinition.run(record, makeCtx())
    await runner.promise

    expect(h.placeAutoOrder).not.toHaveBeenCalled()
    expect(record.state.phase).toBe('failed')
    expect(record.state.events[0].type).toBe('order.missed')
    expect(h.sendEmail).toHaveBeenCalledTimes(1)
  })

  it('刚过点几秒（重启后恢复）：立即补执行', async () => {
    h.placeAutoOrder.mockResolvedValue({
      success: true,
      stage: 'done',
      orderSn: 'SN2',
      orderAmount: 10,
      num: 1,
      skuLabel: '默认',
    })

    const record = makeRecord(makeState({ orderAt: NOW - 20_000 }))
    const runner = timedOrderDefinition.run(record, makeCtx())
    await runner.promise

    expect(h.placeAutoOrder).toHaveBeenCalledTimes(1)
    expect(record.state.phase).toBe('success')
  })

  it('下单账号凭证丢失时失败并通知', async () => {
    h.resolveOrderCredentials.mockReturnValue(null)
    const record = makeRecord(makeState())
    record.secret = undefined

    const runner = timedOrderDefinition.run(record, makeCtx())
    await vi.advanceTimersByTimeAsync(11_000)
    await runner.promise

    expect(h.placeAutoOrder).not.toHaveBeenCalled()
    expect(record.state.phase).toBe('failed')
    expect(record.state.lastError).toMatch(/账号不可用/)
  })
})

/** 可选钩子在这里集中断言，避免测试里每处都写非空 */
const durationOf = timedOrderDefinition.durationOf!
const restore = timedOrderDefinition.restore!

describe('timedOrderDefinition 重启与查重', () => {
  it('durationOf 包含恢复窗口，让停机重启后仍能恢复出来发通知', () => {
    const record = makeRecord(makeState())
    // 10 秒到点 + 24 小时恢复窗口
    expect(durationOf(record)).toBeGreaterThan(24 * 60 * 60)
  })

  it('restore：已完成的任务不再续跑', () => {
    const record = makeRecord({ ...makeState(), phase: 'success' })
    expect(restore(record, 3_600)).toBe(false)
    expect(record.status).toBe('completed')
  })

  it('restore：下单中途重启不重下，标为结果未知', () => {
    const record = makeRecord({ ...makeState(), phase: 'ordering' })
    expect(restore(record, 3_600)).toBe(false)
    expect(record.state.phase).toBe('failed')
    expect(record.state.lastError).toMatch(/结果未知/)
  })

  it('restore：等待中的任务继续等待', () => {
    const record = makeRecord(makeState())
    expect(restore(record, 3_600)).toBe(true)
  })

  it('restore：重试等待中的任务继续续跑，并补上缺失的下次重试时间', () => {
    const record = makeRecord({
      ...makeState({ orderAt: NOW - 60_000 }),
      phase: 'retrying',
      attemptCount: 3,
      lastError: '商品已下架',
    })
    expect(restore(record, 3_600)).toBe(true)
    expect(record.state.phase).toBe('retrying')
    expect(record.state.nextRetryAt).toBe(NOW)
  })

  it('restart：计划时间已过则顺延 5 分钟', () => {
    const record = makeRecord(makeState({ orderAt: NOW - 60_000 }))
    const { state } = timedOrderDefinition.restart(record)
    expect(state.config.orderAt).toBe(NOW + 5 * 60_000)
    expect(state.phase).toBe('waiting')
    expect(state.attemptCount).toBe(0)
    expect(state.events).toEqual([])
  })

  it('restart：计划时间还在未来则原样保留', () => {
    const record = makeRecord(makeState({ orderAt: NOW + 600_000 }))
    const { state } = timedOrderDefinition.restart(record)
    expect(state.config.orderAt).toBe(NOW + 600_000)
  })

  it('uniqueness：同商品同分钟内不允许重复任务', () => {
    const record = makeRecord(makeState())
    const other = makeRecord(makeState({ orderAt: NOW + 30_000 }))
    other.id = 'timed_order_2'

    expect(() => timedOrderDefinition.uniqueness!(record, [other])).toThrow(/同一分钟/)
  })

  it('uniqueness：不同商品或时间差超过 1 分钟允许并存', () => {
    const record = makeRecord(makeState())
    const otherProduct = makeRecord(makeState({ orderAt: NOW + 10_000 }))
    otherProduct.id = 'timed_order_2'
    otherProduct.state.product = { productId: 'G2', productNo: 'NO2' }

    const otherTime = makeRecord(makeState({ orderAt: NOW + 600_000 }))
    otherTime.id = 'timed_order_3'

    expect(() => timedOrderDefinition.uniqueness!(record, [otherProduct, otherTime])).not.toThrow()
  })
})

describe('timedOrderDefinition.project', () => {
  it('等待中展示计划时间与剩余时长', () => {
    const record = makeRecord(makeState())
    const summary = timedOrderDefinition.project(record)

    expect(summary.kind).toBe('timed-order')
    expect(summary.config.orderAt).toBe(NOW + 10_000)
    expect(summary.stats.some(item => item.key === 'left')).toBe(true)
    expect(summary.badges.some(item => item.text === '等待执行')).toBe(true)
    expect(summary.order).toBeNull()
  })

  it('失败态给 notice 与 lastError，方便列表直接看到原因', () => {
    const record = makeRecord({ ...makeState(), phase: 'failed', lastError: '库存不足' })
    const summary = timedOrderDefinition.project(record)

    expect(summary.notice?.type).toBe('order_failed')
    expect(summary.lastError).toBe('库存不足')
    expect(summary.stats.some(item => item.key === 'left')).toBe(false)
  })
})
