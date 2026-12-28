import { beforeEach, describe, expect, it, vi } from 'vitest'
import { priceDefinition } from './price'
import { stockDefinition } from './stock'
import { tabDefinition } from './tab'
import type { TaskRecordBase } from '../engine/types'
import type { TabTaskState } from './state'

/** 隔离外部依赖：查重只读账号与出口线路的出口 IP */
const egressState = vi.hoisted(() => ({
  accounts: {} as Record<string, any>,
  routes: {} as Record<string, any>,
}))

vi.mock('../../utils/shopStore', () => ({ listBlacklistedSupplyIds: () => [] }))
vi.mock('../../utils/accountStore', () => ({
  getAccount: (id: string) => egressState.accounts[id] ?? null,
  getActiveAccount: () => null,
}))
vi.mock('../../utils/egressStore', () => ({
  listEgressRoutes: () => [],
  getEgressRoute: (key: string) => egressState.routes[key] ?? null,
}))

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

describe('按出口 IP 隔离查重（价格 / 到货）', () => {
  beforeEach(() => {
    egressState.accounts = {
      'acc-sh': { id: 'acc-sh', egressKey: 'sh' },
      'acc-sh2': { id: 'acc-sh2', egressKey: 'sh' },
      'acc-nj': { id: 'acc-nj', egressKey: 'nj-1' },
      'acc-local': { id: 'acc-local', localAddress: '10.0.0.6' },
      'acc-default': { id: 'acc-default' },
    }
    egressState.routes = {
      sh: { key: 'sh', name: '上海', expectedIp: '43.143.118.204', enabled: true },
      'nj-1': { key: 'nj-1', name: '南京', expectedIp: '1.13.23.184', enabled: true },
    }
  })

  const recOf = (product: { productId: string; productNo?: string }, accountId?: string) =>
    rec(product, accountId ? ({ accountId } as Partial<TaskRecordBase<any>>) : {})

  it('价格监控：同出口 IP 同商品拒绝创建', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-sh')
    const incoming = recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-sh')
    expect(() => priceDefinition.uniqueness!(incoming, [existing])).toThrow(/当前出口（43\.143\.118\.204）/)
  })

  it('价格监控：不同账号绑定同一出口线路也视为同出口，拒绝创建', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-sh')
    const incoming = recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-sh2')
    expect(() => priceDefinition.uniqueness!(incoming, [existing])).toThrow(/当前出口/)
  })

  it('价格监控：不同出口 IP 允许创建同一商品', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-sh')
    const incoming = recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-nj')
    expect(() => priceDefinition.uniqueness!(incoming, [existing])).not.toThrow()
  })

  it('价格监控：未绑定出口的账号统一按默认出口查重', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-default')
    const incoming = recOf({ productId: 'NEW', productNo: 'PN1' })
    expect(() => priceDefinition.uniqueness!(incoming, [existing])).toThrow(/默认出口/)
  })

  it('价格监控：绑定网卡的账号按网卡地址区分出口', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-local')
    expect(() =>
      priceDefinition.uniqueness!(recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-local'), [existing])
    ).toThrow(/10\.0\.0\.6/)
    expect(() =>
      priceDefinition.uniqueness!(recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-default'), [existing])
    ).not.toThrow()
  })

  it('到货监控：同出口同商品拒绝，不同出口放行', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-sh')
    expect(() =>
      stockDefinition.uniqueness!(recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-sh'), [existing])
    ).toThrow(/当前出口/)
    expect(() =>
      stockDefinition.uniqueness!(recOf({ productId: 'NEW', productNo: 'PN1' }, 'acc-nj'), [existing])
    ).not.toThrow()
  })

  it('创建前查重区分同出口与其他出口', () => {
    const existing = recOf({ productId: 'OLD', productNo: 'PN1' }, 'acc-sh')
    const other = recOf({ productId: 'OLD2', productNo: 'PN1' }, 'acc-nj')
    const result = priceDefinition.findDuplicates!({
      product: { productId: 'NEW', productNo: 'PN1' },
      userId: 'u1',
      egressIp: '43.143.118.204',
      all: [existing, other],
    })
    expect(result.currentEgressIp).toBe('43.143.118.204')
    expect(result.currentEgressLabel).toBe('43.143.118.204')
    expect(result.sameEgress).toHaveLength(1)
    expect(result.sameEgress[0].id).toBe(existing.id)
    expect(result.otherEgress).toHaveLength(1)
    expect(result.otherEgress[0].id).toBe(other.id)
    expect(result.otherEgress[0].egressLabel).toBe('1.13.23.184')
  })
})

describe('Tab / 优惠券 / 专题监控查重', () => {
  const tabRec = (
    params: { source?: 'tab' | 'coupon' | 'special'; id?: string; couponId?: string; specialId?: string },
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
          ...(params.specialId ? { specialId: params.specialId } : {}),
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

  it('同一专题 ID 已有运行中任务时拒绝创建', () => {
    const existing = tabRec({ source: 'special', id: '622089', specialId: '622089' })
    expect(() =>
      tabDefinition.uniqueness!(tabRec({ source: 'special', id: '622089', specialId: '622089' }), [
        existing,
      ])
    ).toThrow(/专题 622089 已有监控任务在运行/)
  })

  it('专题与 Tab / 优惠券即使 ID 相同也互不冲突（命名空间隔离）', () => {
    const existing = tabRec({ source: 'tab', id: '622089' })
    expect(() =>
      tabDefinition.uniqueness!(
        tabRec({ source: 'special', id: '622089', specialId: '622089' }),
        [existing]
      )
    ).not.toThrow()
    const special = tabRec({ source: 'special', id: '622089', specialId: '622089' })
    expect(() =>
      tabDefinition.uniqueness!(tabRec({ source: 'coupon', id: '622089', couponId: '622089' }), [
        special,
      ])
    ).not.toThrow()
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
