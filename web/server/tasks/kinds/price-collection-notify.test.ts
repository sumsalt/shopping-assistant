import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskRecordBase, TaskRunContext } from '../engine/types'
import type { PriceTaskState } from './state'

/**
 * 收藏夹通道的价格涨跌通知回归测试。
 *
 * 历史缺陷：收藏夹通道只做「到点自动下单」，涨跌变化邮件与前端事件从未触发。
 * 这里直接驱动 run() 捕获订阅 handler，逐轮灌入商品快照验证通知链路。
 */
const { emails, subscribeHandlers, sentLogs } = vi.hoisted(() => ({
  emails: [] as Array<{ to: string; subject: string; html: string }>,
  subscribeHandlers: new Map<string, (item: any) => Promise<void>>(),
  sentLogs: [] as string[],
}))

vi.mock('@core', async importOriginal => {
  const actual = await importOriginal<typeof import('@core')>()
  return {
    ...actual,
    sendEmail: async (payload: { to: string; subject: string; html: string }) => {
      emails.push(payload)
      return { success: true }
    },
  }
})

vi.mock('./collection-support', () => ({
  subscribeCollection: (no: string, _subscriberId: string, handler: (item: any) => Promise<void>) => {
    subscribeHandlers.set(no, handler)
  },
  unsubscribeCollection: () => {},
  resolveOrderCredentials: () => null,
  resolveOrderAccount: () => null,
  assertOrderAddress: async () => {},
}))

const { priceDefinition } = await import('./price')

const makeState = (overrides: Partial<PriceTaskState> = {}): PriceTaskState => ({
  product: { productId: 'G1', productName: '测试商品', productNo: 'PN1' },
  config: {
    interval: 60,
    notifyOn: 'any',
    minPriceDelta: 0.01,
    channel: 'collection',
  },
  checkCount: 0,
  detectedCount: 0,
  snapshot: { productId: 'G1', productName: '测试商品', shopPrice: 100, checkedAt: 1 },
  events: [],
  ...overrides,
})

const makeRecord = (state: PriceTaskState): TaskRecordBase<PriceTaskState> =>
  ({
    id: 't1',
    kind: 'price',
    userId: 'u1',
    userEmail: 'a@b.c',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    state,
  }) as TaskRecordBase<PriceTaskState>

const makeCtx = (): TaskRunContext => ({
  save: () => {},
  resume: false,
  log: message => sentLogs.push(message),
})

const makeItem = (price: number, overrides: Record<string, unknown> = {}): any => ({
  platform: 'yishou',
  productId: 'G1',
  productName: '测试商品',
  brandName: '',
  productNo: 'PN1',
  inStock: true,
  price,
  productUrl: 'https://example.com/g1',
  productImage: 'https://example.com/g1.jpg',
  marketName: '',
  salesOf7: 0,
  ...overrides,
})

/** 启动一次 collection runner，返回该轮的 handler */
const startRunner = (state: PriceTaskState) => {
  const record = makeRecord(state)
  priceDefinition.run(record, makeCtx())
  const handler = subscribeHandlers.get('PN1')
  if (!handler) throw new Error('未捕获到收藏夹订阅 handler')
  return { record, handler }
}

beforeEach(() => {
  emails.length = 0
  sentLogs.length = 0
  subscribeHandlers.clear()
})

describe('收藏夹通道价格涨跌通知', () => {
  it('涨价：发邮件 + 生成 price.changed 事件 + detectedCount 累加', async () => {
    const state = makeState()
    const { record, handler } = startRunner(state)

    await handler(makeItem(110))

    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toContain('涨价 10.00%')
    expect(state.detectedCount).toBe(1)
    const event = state.events.find(e => e.type === 'price.changed')
    expect(event).toMatchObject({ direction: 'up', previousPrice: 100, currentPrice: 110 })
  })

  it('降价：发邮件且 direction=down', async () => {
    const state = makeState()
    const { handler } = startRunner(state)

    await handler(makeItem(90))

    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toContain('降价 10.00%')
  })

  it('notifyOn=drop：涨价不发，降价发', async () => {
    const state = makeState({ config: { ...makeState().config, notifyOn: 'drop' } })
    const { handler } = startRunner(state)

    await handler(makeItem(120))
    expect(emails).toHaveLength(0)

    await handler(makeItem(110))
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toContain('降价')
  })

  it('notifyOn=rise：降价不发，涨价发', async () => {
    const state = makeState({ config: { ...makeState().config, notifyOn: 'rise' } })
    const { handler } = startRunner(state)

    await handler(makeItem(90))
    expect(emails).toHaveLength(0)

    await handler(makeItem(105))
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toContain('涨价')
  })

  it('变动小于 minPriceDelta：不通知', async () => {
    const state = makeState({ config: { ...makeState().config, minPriceDelta: 1 } })
    const { handler } = startRunner(state)

    await handler(makeItem(100.5))

    expect(emails).toHaveLength(0)
    expect(state.detectedCount).toBe(0)
  })

  it('连续轮次：每轮以上一轮价格为基线，不重复比初始价', async () => {
    const state = makeState()
    const { handler } = startRunner(state)

    // 推进时间戳：事件去重按「同类型 + 同秒」合并，真实场景每轮至少间隔数秒
    const nowSpy = vi.spyOn(Date, 'now')
    let t = 1_700_000_000_000
    nowSpy.mockImplementation(() => t)
    try {
      t += 1000
      await handler(makeItem(110)) // 100 → 110，涨价
      t += 1000
      await handler(makeItem(120)) // 110 → 120，再涨价
      t += 1000
      await handler(makeItem(120)) // 无变化
    } finally {
      nowSpy.mockRestore()
    }

    expect(emails).toHaveLength(2)
    const events = state.events.filter(e => e.type === 'price.changed')
    expect(events).toHaveLength(2)
    // 事件按新到旧排列
    expect(events[0]).toMatchObject({ previousPrice: 110, currentPrice: 120 })
    expect(events[1]).toMatchObject({ previousPrice: 100, currentPrice: 110 })
    expect(state.detectedCount).toBe(2)
  })

  it('首轮无基线快照时不通知', async () => {
    const state = makeState({ snapshot: undefined })
    const { handler } = startRunner(state)

    await handler(makeItem(110))

    expect(emails).toHaveLength(0)
    expect(state.detectedCount).toBe(0)
    expect(state.snapshot?.shopPrice).toBe(110)
  })
})
