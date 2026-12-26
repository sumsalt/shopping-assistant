import { describe, expect, it, vi } from 'vitest'
import { priceDefinition } from './price'
import { stockDefinition } from './stock'
import { tabDefinition } from './tab'
import type { TaskRecordBase } from '../engine/types'
import type { TabTaskState } from './state'

/** 隔离外部依赖，uniqueness 是纯校验不依赖这些 */
vi.mock('../../utils/shopStore', () => ({ listBlacklistedSupplyIds: () => [] }))
vi.mock('../../utils/egressStore', () => ({ listEgressRoutes: () => [] }))

const rec = (
  product: { productId: string; productNo?: string },
  overrides: Partial<TaskRecordBase<any>> = {}
): TaskRecordBase<any> =>
  ({
    id: 't_' + Math.random(),
    kind: 'price',
    userId: 'u1',
    status: 'running',
    createdAt: new Date(1_700_000_000_000),
    updatedAt: new Date(1_700_000_000_000),
    version: 2,
    state: { product, config: {} },
    ...overrides,
  }) as TaskRecordBase<any>

describe('创建查重按货号(productNo)去重', () => {
  describe('价格监控', () => {
    it('同货号、不同 productId（重新上架）判定为重复，拒绝创建', () => {
      const existing = rec({ productId: 'OLD_ID', productNo: 'PN1' })
      const incoming = rec({ productId: 'NEW_ID', productNo: 'PN1' })
      expect(() => priceDefinition.uniqueness!(incoming, [existing])).toThrow()
    })

    it('不同货号放行，即使 productId 相同', () => {
      const existing = rec({ productId: 'SAME_ID', productNo: 'PN1' })
      const incoming = rec({ productId: 'SAME_ID', productNo: 'PN2' })
      expect(() => priceDefinition.uniqueness!(incoming, [existing])).not.toThrow()
    })

    it('无货号的老任务退回 productId 去重', () => {
      const existing = rec({ productId: 'ID1' }) // 老数据无 productNo
      const sameId = rec({ productId: 'ID1' })
      const diffId = rec({ productId: 'ID2' })
      expect(() => priceDefinition.uniqueness!(sameId, [existing])).toThrow()
      expect(() => priceDefinition.uniqueness!(diffId, [existing])).not.toThrow()
    })

    it('货号恰好等于另一商品 productId 时不误合并（命名空间隔离）', () => {
      // existing 无货号、id=PN1；incoming 货号=PN1。一个 id: 一个 no:，不应判重
      const existing = rec({ productId: 'PN1' })
      const incoming = rec({ productId: 'OTHER', productNo: 'PN1' })
      expect(() => priceDefinition.uniqueness!(incoming, [existing])).not.toThrow()
    })

    it('跨用户 / 非 running 的任务不参与查重', () => {
      const otherUser = rec({ productId: 'OLD', productNo: 'PN1' }, { userId: 'u2' })
      const stopped = rec({ productId: 'OLD', productNo: 'PN1' }, { status: 'stopped' })
      const incoming = rec({ productId: 'NEW', productNo: 'PN1' })
      expect(() => priceDefinition.uniqueness!(incoming, [otherUser, stopped])).not.toThrow()
    })
  })

  describe('到货监控', () => {
    it('同货号、不同 productId（重新上架）判定为重复，拒绝创建', () => {
      const existing = rec({ productId: 'OLD_ID', productNo: 'PN1' })
      const incoming = rec({ productId: 'NEW_ID', productNo: 'PN1' })
      expect(() => stockDefinition.uniqueness!(incoming, [existing])).toThrow()
    })

    it('不同货号放行', () => {
      const existing = rec({ productId: 'OLD_ID', productNo: 'PN1' })
      const incoming = rec({ productId: 'NEW_ID', productNo: 'PN2' })
      expect(() => stockDefinition.uniqueness!(incoming, [existing])).not.toThrow()
    })

    it('无货号的老任务退回 productId 去重', () => {
      const existing = rec({ productId: 'ID1' })
      expect(() => stockDefinition.uniqueness!(rec({ productId: 'ID1' }), [existing])).toThrow()
      expect(() => stockDefinition.uniqueness!(rec({ productId: 'ID2' }), [existing])).not.toThrow()
    })
  })
})

describe('按入口隔离查重（价格 / 到货）', () => {
  const recInEntry = (product: { productId: string; productNo?: string }, entryKey: string) =>
    rec(product, { state: { product, entryKey, config: {} } })

  it('价格监控：同入口同商品拒绝创建', () => {
    const existing = recInEntry({ productId: 'OLD', productNo: 'PN1' }, 'sh')
    const incoming = recInEntry({ productId: 'NEW', productNo: 'PN1' }, 'sh')
    expect(() => priceDefinition.uniqueness!(incoming, [existing])).toThrow(/当前入口/)
  })

  it('价格监控：不同入口允许创建同一商品', () => {
    const existing = recInEntry({ productId: 'OLD', productNo: 'PN1' }, 'sh')
    const incoming = recInEntry({ productId: 'NEW', productNo: 'PN1' }, 'nj-1')
    expect(() => priceDefinition.uniqueness!(incoming, [existing])).not.toThrow()
  })

  it('到货监控：同入口同商品拒绝，不同入口放行', () => {
    const existing = recInEntry({ productId: 'OLD', productNo: 'PN1' }, 'sh')
    expect(() =>
      stockDefinition.uniqueness!(recInEntry({ productId: 'NEW', productNo: 'PN1' }, 'sh'), [existing])
    ).toThrow(/当前入口/)
    expect(() =>
      stockDefinition.uniqueness!(recInEntry({ productId: 'NEW', productNo: 'PN1' }, 'nj-1'), [existing])
    ).not.toThrow()
  })

  it('老任务没有 entryKey 时按 collection.entryIp 回退入口', () => {
    const legacy = rec(
      { productId: 'OLD', productNo: 'PN1' },
      { state: { product: { productId: 'OLD', productNo: 'PN1' }, config: {}, collection: { entryIp: '1.13.23.184' } } }
    )
    expect(() => priceDefinition.uniqueness!(recInEntry({ productId: 'NEW', productNo: 'PN1' }, '1.13.23.184'), [legacy])).toThrow()
    expect(() => priceDefinition.uniqueness!(recInEntry({ productId: 'NEW', productNo: 'PN1' }, 'sh'), [legacy])).not.toThrow()
  })

  it('创建前查重区分同入口与其他入口', () => {
    const existing = recInEntry({ productId: 'OLD', productNo: 'PN1' }, 'sh')
    const other = recInEntry({ productId: 'OLD2', productNo: 'PN1' }, 'nj-1')
    const incoming = recInEntry({ productId: 'NEW', productNo: 'PN1' }, 'sh')
    const result = priceDefinition.findDuplicates!({
      product: { productId: 'NEW', productNo: 'PN1' },
      userId: 'u1',
      entryKey: 'sh',
      all: [existing, other],
    })
    expect(result.sameEntry).toHaveLength(1)
    expect(result.sameEntry[0].id).toBe(existing.id)
    expect(result.otherEntry).toHaveLength(1)
    expect(result.otherEntry[0].id).toBe(other.id)
    expect(result.otherEntry[0].entryLabel).toBe('nj-1')
    expect(result.currentEntry.key).toBe('sh')
  })
})

describe('Tab / 优惠券监控查重', () => {
  const tabRec = (
    params: { source?: 'tab' | 'coupon'; id?: string; couponId?: string },
    overrides: Partial<TaskRecordBase<any>> = {}
  ): TaskRecordBase<TabTaskState> =>
    ({
      id: 'tab_' + Math.random(),
      kind: 'tab',
      userId: 'u1',
      status: 'running',
      createdAt: new Date(1_700_000_000_000),
      updatedAt: new Date(1_700_000_000_000),
      version: 2,
      state: {
        tab: { id: params.id ?? '', name: '监控' },
        config: {
          source: params.source ?? 'tab',
          ...(params.couponId ? { couponId: params.couponId } : {}),
          interval: 60,
          duration: 3600,
        },
      },
      ...overrides,
    }) as unknown as TaskRecordBase<TabTaskState>

  it('同一 Tab ID 已有运行中任务时拒绝创建', () => {
    const existing = tabRec({ source: 'tab', id: '207324' })
    expect(() => tabDefinition.uniqueness!(tabRec({ source: 'tab', id: '207324' }), [existing])).toThrow(
      /Tab 207324 已有监控任务在运行/
    )
  })

  it('不同 Tab ID 放行', () => {
    const existing = tabRec({ source: 'tab', id: '207324' })
    expect(() => tabDefinition.uniqueness!(tabRec({ source: 'tab', id: '207325' }), [existing])).not.toThrow()
  })

  it('同一优惠券 ID 已有运行中任务时拒绝创建', () => {
    const existing = tabRec({ source: 'coupon', id: '294392', couponId: '294392' })
    expect(() =>
      tabDefinition.uniqueness!(tabRec({ source: 'coupon', id: '294392', couponId: '294392' }), [existing])
    ).toThrow(/优惠券 294392 已有监控任务在运行/)
  })

  it('Tab 与优惠券即使 ID 相同也互不冲突（命名空间隔离）', () => {
    const existing = tabRec({ source: 'tab', id: '207324' })
    expect(() =>
      tabDefinition.uniqueness!(tabRec({ source: 'coupon', id: '207324', couponId: '207324' }), [existing])
    ).not.toThrow()
    const coupon = tabRec({ source: 'coupon', id: '207324', couponId: '207324' })
    expect(() => tabDefinition.uniqueness!(tabRec({ source: 'tab', id: '207324' }), [coupon])).not.toThrow()
  })

  it('跨用户 / 非 running 的任务不参与查重', () => {
    const otherUser = tabRec({ source: 'tab', id: '207324' }, { userId: 'u2' })
    const stopped = tabRec({ source: 'tab', id: '207324' }, { status: 'stopped' })
    const completed = tabRec({ source: 'tab', id: '207324' }, { status: 'completed' })
    expect(() =>
      tabDefinition.uniqueness!(tabRec({ source: 'tab', id: '207324' }), [otherUser, stopped, completed])
    ).not.toThrow()
  })

  it('优惠券老任务缺 couponId 时按 tab.id 查重', () => {
    const legacy = tabRec({ source: 'coupon', id: '294392' })
    expect(() =>
      tabDefinition.uniqueness!(tabRec({ source: 'coupon', id: '294392', couponId: '294392' }), [legacy])
    ).toThrow(/优惠券 294392/)
  })

  it('重发即替换：开启 removeOriginalOnRestart', () => {
    expect(tabDefinition.removeOriginalOnRestart).toBe(true)
  })
})
