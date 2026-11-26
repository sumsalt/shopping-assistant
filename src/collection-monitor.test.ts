/**
 * 共享收藏夹监控引擎测试
 *
 * 重点验证：
 * - 单循环按 pageSize=20 全量翻页，直到某页不足一页
 * - 商品按 goods_no 分发给对应订阅者
 * - 未订阅商品当脏数据清理（默认 removeProductFromCollection）
 * - stop 后循环终止
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  checkCollectionStock: vi.fn(),
  removeProductFromCollection: vi.fn(),
}))

vi.mock('./stock-check', () => ({
  checkCollectionStock: mocks.checkCollectionStock,
  removeProductFromCollection: mocks.removeProductFromCollection,
}))

import { CollectionMonitorEngine } from './collection-monitor'
import type { CollectionStockResult } from './types'

const item = (no: string, overrides: Partial<CollectionStockResult> = {}): CollectionStockResult => ({
  platform: 'yishou',
  productId: `gid_${no}`,
  productName: `商品 ${no}`,
  brandName: '品牌',
  productNo: no,
  inStock: true,
  price: 100,
  productUrl: '',
  productImage: '',
  marketName: '市场',
  salesOf7: 0,
  message: '',
  collectId: `cid_${no}`,
  ...overrides,
})

const account = {
  platform: 'yishou' as const,
  adapterConfig: { uid: 'u1', token: 't1' },
  accountKey: 'u1',
}

/** 让出一个宏任务（mock 里用，避免不 sleep 的循环把微任务打满） */
const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 1))

/** 等待若干轮，让 async 循环推进 */
const tick = async (rounds = 8) => {
  for (let i = 0; i < rounds; i++) await yieldTurn()
}

const pageResult = (items: CollectionStockResult[]) => ({
  inStockItems: items,
  outOfStockItems: [],
  total: items.length,
  inStockCount: items.length,
  outOfStockCount: 0,
})

beforeEach(() => {
  mocks.checkCollectionStock.mockReset()
  mocks.removeProductFromCollection.mockReset()
})

describe('CollectionMonitorEngine', () => {
  it('订阅 / 注销 / has / size', () => {
    const engine = new CollectionMonitorEngine()
    const handler = vi.fn()
    engine.subscribe('no1', 'task1', handler)
    expect(engine.has('no1')).toBe(true)
    expect(engine.size).toBe(1)
    engine.unsubscribe('no1', 'task1')
    expect(engine.has('no1')).toBe(false)
    expect(engine.size).toBe(0)
  })

  it('同一货号可被多个任务订阅：互不覆盖，分别注销', () => {
    const engine = new CollectionMonitorEngine()
    const h1 = vi.fn()
    const h2 = vi.fn()
    // 到货任务 taskStock 与价格任务 taskPrice 盯同一货号
    engine.subscribe('shared', 'taskStock', h1)
    engine.subscribe('shared', 'taskPrice', h2)
    expect(engine.has('shared')).toBe(true)
    expect(engine.size).toBe(2)

    // 注销其中一个，另一个仍在
    engine.unsubscribe('shared', 'taskStock')
    expect(engine.has('shared')).toBe(true)
    expect(engine.size).toBe(1)

    engine.unsubscribe('shared', 'taskPrice')
    expect(engine.has('shared')).toBe(false)
    expect(engine.size).toBe(0)
  })

  it('同一货号多个订阅：扫描时逐个回调，单个 handler 抛错不影响其他订阅者', async () => {
    const engine = new CollectionMonitorEngine()
    const h1 = vi.fn().mockRejectedValue(new Error('下单失败'))
    const h2 = vi.fn()
    const log = vi.fn()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 2) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('shared')])
    })

    engine.subscribe('shared', 'taskStock', h1)
    engine.subscribe('shared', 'taskPrice', h2)
    engine.start(account, { log })
    await tick()

    // 两个订阅者都被回调（即使其中一个抛错）
    expect(h1).toHaveBeenCalled()
    expect(h2).toHaveBeenCalled()
    expect(h2.mock.calls.length).toBe(h1.mock.calls.length)
    expect(log.mock.calls.some(([msg, level]) => level === 'error' && String(msg).includes('分发商品'))).toBe(true)
  })

  it('没有 uid 时拒绝启动', () => {
    const engine = new CollectionMonitorEngine()
    expect(() => engine.start({ ...account, accountKey: '' })).toThrow(/登录态/)
    expect(engine.isRunning).toBe(false)
  })

  it('全量翻页：第一页满 20 继续翻第二页，第二页不足 20 后本轮结束', async () => {
    const engine = new CollectionMonitorEngine()
    const firstPage = Array.from({ length: 20 }, (_, i) => item(`p1_${i}`))
    const secondPage = [item('p2_0')]

    mocks.checkCollectionStock.mockImplementation(async ({ page }: { page: number }) => {
      await yieldTurn()
      // 进入下一轮（第三次调用）就停，避免无限空转
      if (mocks.checkCollectionStock.mock.calls.length > 2) engine.stop()
      return page === 1 ? pageResult(firstPage) : pageResult(secondPage)
    })

    engine.subscribe('p1_0', 'task_p1_0', vi.fn())
    engine.start(account)
    await tick()

    expect(mocks.checkCollectionStock.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(mocks.checkCollectionStock.mock.calls[0][0]).toMatchObject({ page: 1, pageSize: 20 })
    expect(mocks.checkCollectionStock.mock.calls[1][0]).toMatchObject({ page: 2, pageSize: 20 })
    engine.stop()
  })

  it('商品分发给对应订阅者，未订阅的商品连续两轮后才当脏数据取消收藏', async () => {
    const engine = new CollectionMonitorEngine()
    const handler = vi.fn()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      // 前两轮返回同一页：第一轮只记未命中，第二轮才真正清理；第三轮停掉
      if (calls > 2) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('subscribed'), item('dirty')])
    })

    engine.subscribe('subscribed', 'task_subscribed', handler)
    engine.start(account)
    await tick()

    expect(handler).toHaveBeenCalledTimes(2)
    expect(handler.mock.calls[0][0]).toMatchObject({ productNo: 'subscribed' })
    expect(mocks.removeProductFromCollection).toHaveBeenCalledTimes(1)
    expect(mocks.removeProductFromCollection.mock.calls[0][0]).toMatchObject({
      productNo: 'dirty',
      collectId: 'cid_dirty',
    })
  })

  it('单轮未订阅不清洗（避免服务恢复期误删）', async () => {
    const engine = new CollectionMonitorEngine()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 1) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('dirty')])
    })

    engine.start(account)
    await tick()

    expect(mocks.removeProductFromCollection).not.toHaveBeenCalled()
  })

  it('占位的商品连续多轮也不清理（创建任务 → 订阅之间的窗口保护）', async () => {
    const engine = new CollectionMonitorEngine()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 3) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('reserved')])
    })

    engine.reserve('reserved')
    engine.start(account)
    await tick()

    expect(mocks.removeProductFromCollection).not.toHaveBeenCalled()
  })

  it('自定义 onDirty 时不再走默认取消收藏', async () => {
    const engine = new CollectionMonitorEngine()
    const onDirty = vi.fn()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 2) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('dirty')])
    })

    engine.start(account, { onDirty })
    await tick()

    expect(onDirty).toHaveBeenCalledTimes(1)
    expect(mocks.removeProductFromCollection).not.toHaveBeenCalled()
  })

  it('有订阅但收藏夹里没有的商品：连续两轮缺失后才触发 onMissing 补收藏', async () => {
    const engine = new CollectionMonitorEngine()
    const onMissing = vi.fn()
    let calls = 0

    // 收藏夹始终为空；订阅的商品持续缺失
    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 3) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([])
    })

    engine.subscribe('missing', 'task_missing', vi.fn())
    engine.start(account, { onMissing })
    await tick()

    // 连续两轮缺失才补一次（第三轮起缺失计数已被清零后重新累计，且我们在第三轮停）
    expect(onMissing).toHaveBeenCalledTimes(1)
    expect(onMissing).toHaveBeenCalledWith('missing')
  })

  it('单轮漏扫不补收藏：只缺失一轮就恢复出现，不触发 onMissing', async () => {
    const engine = new CollectionMonitorEngine()
    const onMissing = vi.fn()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 2) {
        engine.stop()
        return pageResult([])
      }
      // 第一轮空（漏扫），第二轮商品重新出现
      return calls === 1 ? pageResult([]) : pageResult([item('flaky')])
    })

    engine.subscribe('flaky', 'task_flaky', vi.fn())
    engine.start(account, { onMissing })
    await tick()

    expect(onMissing).not.toHaveBeenCalled()
  })

  it('扫到的订阅商品不触发 onMissing', async () => {
    const engine = new CollectionMonitorEngine()
    const onMissing = vi.fn()
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 2) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('present')])
    })

    engine.subscribe('present', 'task_present', vi.fn())
    engine.start(account, { onMissing })
    await tick()

    expect(onMissing).not.toHaveBeenCalled()
  })

  it('onMissing 抛错被吞掉，不影响循环继续', async () => {
    const engine = new CollectionMonitorEngine()
    const log = vi.fn()
    const onMissing = vi.fn().mockRejectedValue(new Error('风控'))
    let calls = 0

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      if (calls > 3) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([])
    })

    engine.subscribe('failadd', 'task_failadd', vi.fn())
    engine.start(account, { onMissing, log, errorRetryDelayMs: 0 })
    await tick()

    expect(onMissing).toHaveBeenCalled()
    expect(log.mock.calls.some(([msg, level]) => level === 'warn' && String(msg).includes('补收藏'))).toBe(true)
  })

  it('单轮扫描异常后继续下一轮，不终止整个循环（超时/502 自愈）', async () => {
    const engine = new CollectionMonitorEngine()
    const onError = vi.fn()
    const log = vi.fn()
    let calls = 0
    let firstThrown = false

    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      calls += 1
      // 第一次抛 502，之后恢复正常；达到次数后停循环
      if (!firstThrown) {
        firstThrown = true
        throw new Error('HTTP 502 Bad Gateway')
      }
      if (calls >= 4) {
        engine.stop()
        return pageResult([])
      }
      return pageResult([item('heal')])
    })

    engine.subscribe('heal', 'task_heal', vi.fn())
    engine.start(account, { onError, log, errorRetryDelayMs: 0 })
    await tick(20)

    // 异常被记录，但循环没有退出：后续轮次照常执行
    expect(onError).toHaveBeenCalled()
    expect(log.mock.calls.some(([msg, level]) => level === 'error' && String(msg).includes('单轮扫描失败'))).toBe(
      true
    )
    expect(calls).toBeGreaterThanOrEqual(3)
    engine.stop()
  })

  it('forgetProduct 清掉 collectId 缓存，避免下一次 ensure 假命中', async () => {
    const engine = new CollectionMonitorEngine()
    mocks.checkCollectionStock.mockImplementation(async () => {
      await yieldTurn()
      if (mocks.checkCollectionStock.mock.calls.length > 2) engine.stop()
      return pageResult([item('forgot')])
    })

    engine.subscribe('forgot', 'task_forgot', vi.fn())
    engine.start(account)
    await tick()

    // 扫描到后引擎记住了 collectId
    expect(engine.getCollectId('forgot')).toBe('cid_forgot')
    engine.forgetProduct('forgot')
    expect(engine.getCollectId('forgot')).toBeUndefined()
    engine.stop()
  })
})
