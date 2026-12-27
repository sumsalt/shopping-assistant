/**
 * 锁定：Tab 任务把核心引擎的「全量对账在售状态增量」写回 state.seenProducts，
 * 供前端无货标记使用；按去重键（货号优先）匹配，不影响其它记录。
 */
import { describe, expect, it, vi } from 'vitest'
import type { TaskRecordBase } from '../engine/types'
import type { TabTaskState } from './state'

const progressPayload = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }))

vi.mock('@core', async () => {
  const actual = await vi.importActual<typeof import('@core')>('@core')
  return {
    ...actual,
    createCancellableTabMonitor: (
      _task: unknown,
      _config: unknown,
      onProgress: (p: Record<string, unknown>) => void
    ) => {
      if (progressPayload.value) onProgress(progressPayload.value)
      return { controller: new AbortController(), promise: Promise.resolve() }
    },
  }
})

const { tabDefinition } = await import('./tab')

const makeRecord = (): TaskRecordBase<TabTaskState> =>
  ({
    id: 'tab_test',
    kind: 'tab',
    userId: 'u1',
    userEmail: 'a@b.c',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    secret: {},
    state: {
      tab: { id: '91343', name: '测试' },
      config: { source: 'tab', interval: 60, duration: 604800 },
      checkCount: 0,
      detectedCount: 0,
      currentTotal: 0,
      seenProductIds: ['a', 'b', 'c'],
      seenProducts: [
        { productId: 'a', productNo: 'A1', productName: 'A', price: 10, inStock: true, firstSeenAt: '' },
        { productId: 'b', productNo: 'B1', productName: 'B', price: 10, inStock: true, firstSeenAt: '' },
        { productId: 'c', productName: 'C', price: 10, inStock: false, firstSeenAt: '' },
      ],
      events: [],
    },
  }) as TaskRecordBase<TabTaskState>

const makeCtx = () => ({ durationSeconds: 3600, save: vi.fn(), resume: () => {}, log: () => {} }) as any

describe('Tab 全量对账落盘', () => {
  it('按去重键更新 inStock：货号商品标无货、无货号商品恢复有货，其余不变', () => {
    progressPayload.value = {
      checkCount: 1,
      detectedCount: 0,
      currentTotal: 2,
      seenTotal: 3,
      stockUpdates: [
        { key: 'no:B1', inStock: false },
        { key: 'id:c', inStock: true },
      ],
    }
    const record = makeRecord()
    const ctx = makeCtx()

    tabDefinition.run(record, ctx)

    const byId = new Map(record.state.seenProducts!.map(item => [item.productId, item]))
    expect(byId.get('a')?.inStock).toBe(true) // 无更新，保持
    expect(byId.get('b')?.inStock).toBe(false) // no:B1 标无货
    expect(byId.get('c')?.inStock).toBe(true) // id:c 恢复有货
    expect(ctx.save).toHaveBeenCalled()
    // 老任务（没有 fullScanEvery）启动时迁移到新节奏：5 秒首页 + 每 300 次全量
    expect(record.state.config.interval).toBe(5)
    expect(record.state.config.fullScanEvery).toBe(300)
  })

  it('3 折模板下的老任务（名称带 3折 前缀）迁移为每 30 次全量', () => {
    const record = makeRecord()
    record.state.tab.name = '3折-19元封顶'
    record.state.config.fullScanEvery = 20
    tabDefinition.run(record, makeCtx())
    expect(record.state.config.fullScanEvery).toBe(30)
  })

  it('旧版默认 20 次迁移到 300 次，显式配置的其他值保留', () => {
    const legacyDefault = makeRecord()
    legacyDefault.state.config.fullScanEvery = 20
    tabDefinition.run(legacyDefault, makeCtx())
    expect(legacyDefault.state.config.fullScanEvery).toBe(300)

    const custom = makeRecord()
    custom.state.config.fullScanEvery = 50
    tabDefinition.run(custom, makeCtx())
    expect(custom.state.config.fullScanEvery).toBe(50)
  })

  it('无 stockUpdates 时不改动 seenProducts', () => {
    progressPayload.value = { checkCount: 1, detectedCount: 0, currentTotal: 2, seenTotal: 3 }
    const record = makeRecord()
    const before = JSON.stringify(record.state.seenProducts)

    tabDefinition.run(record, makeCtx())

    expect(JSON.stringify(record.state.seenProducts)).toBe(before)
  })
})
