import { describe, expect, it } from 'vitest'
import type { TaskSummary } from '../contract/task'
import {
  countTasksByStatus,
  filterTasksByStatus,
  collectAccountOptions,
  filterTasksByAccount,
  filterTasksByQuery,
  filterTasksByCurrentEgress,
  NO_ACCOUNT_FILTER,
  TASK_STATUS_VALUES,
  type TaskStatusFilter,
} from './task-filter'

const makeTask = (status: string): TaskSummary =>
  ({ id: `task-${status}`, status }) as unknown as TaskSummary

describe('countTasksByStatus', () => {
  it('空列表各状态均为 0', () => {
    expect(countTasksByStatus([])).toEqual({
      all: 0,
      running: 0,
      stopped: 0,
      completed: 0,
    })
  })

  it('混合状态分别计数，all 为总数', () => {
    const tasks = [
      makeTask('running'),
      makeTask('running'),
      makeTask('stopped'),
      makeTask('completed'),
      makeTask('completed'),
      makeTask('completed'),
    ]
    expect(countTasksByStatus(tasks)).toEqual({
      all: 6,
      running: 2,
      stopped: 1,
      completed: 3,
    })
  })

  it('未知状态只计入 all，不污染单状态计数', () => {
    const tasks = [makeTask('running'), makeTask('unknown')]
    expect(countTasksByStatus(tasks)).toEqual({
      all: 2,
      running: 1,
      stopped: 0,
      completed: 0,
    })
  })
})

describe('filterTasksByStatus', () => {
  const tasks = [
    makeTask('running'),
    makeTask('stopped'),
    makeTask('completed'),
    makeTask('running'),
  ]

  it("'all' 返回原数组（引用相同）", () => {
    expect(filterTasksByStatus(tasks, 'all')).toBe(tasks)
  })

  it('按单个状态过滤', () => {
    expect(filterTasksByStatus(tasks, 'running')).toHaveLength(2)
    expect(filterTasksByStatus(tasks, 'stopped')).toEqual([tasks[1]])
    expect(filterTasksByStatus(tasks, 'completed')).toEqual([tasks[2]])
  })

  it('无匹配状态时返回空数组', () => {
    const onlyRunning = [makeTask('running')]
    expect(filterTasksByStatus(onlyRunning, 'completed')).toEqual([])
  })

  it('空列表任意筛选都返回空数组', () => {
    const filters: TaskStatusFilter[] = ['all', ...TASK_STATUS_VALUES]
    for (const filter of filters) {
      expect(filterTasksByStatus([], filter)).toEqual([])
    }
  })

  it('筛选条状态顺序固定为 监控中 → 已停止 → 已完成', () => {
    expect(TASK_STATUS_VALUES).toEqual(['running', 'stopped', 'completed'])
  })
})

const makeAccountTask = (id: string, account?: { id: string; label: string }): TaskSummary =>
  ({ id, status: 'running', account }) as unknown as TaskSummary

describe('collectAccountOptions', () => {
  it('按账号聚合计数并按数量降序，未绑定账号归入 __none__', () => {
    const tasks = [
      makeAccountTask('t1', { id: 'a1', label: '账号甲' }),
      makeAccountTask('t2', { id: 'a2', label: '账号乙' }),
      makeAccountTask('t3', { id: 'a1', label: '账号甲' }),
      makeAccountTask('t4'),
      makeAccountTask('t5'),
    ]
    expect(collectAccountOptions(tasks)).toEqual([
      { value: NO_ACCOUNT_FILTER, label: '未绑定账号', count: 2 },
      { value: 'a1', label: '账号甲', count: 2 },
      { value: 'a2', label: '账号乙', count: 1 },
    ])
  })

  it('空列表返回空选项', () => {
    expect(collectAccountOptions([])).toEqual([])
  })
})

describe('filterTasksByAccount', () => {
  const tasks = [
    makeAccountTask('t1', { id: 'a1', label: '账号甲' }),
    makeAccountTask('t2', { id: 'a2', label: '账号乙' }),
    makeAccountTask('t3', { id: 'a1', label: '账号甲' }),
    makeAccountTask('t4'),
  ]

  it("'all' 返回原数组（引用相同）", () => {
    expect(filterTasksByAccount(tasks, 'all')).toBe(tasks)
  })

  it('按账号 ID 过滤', () => {
    const result = filterTasksByAccount(tasks, 'a1')
    expect(result.map(t => t.id)).toEqual(['t1', 't3'])
  })

  it('__none__ 匹配未绑定账号的任务', () => {
    const result = filterTasksByAccount(tasks, NO_ACCOUNT_FILTER)
    expect(result.map(t => t.id)).toEqual(['t4'])
  })

  it('无匹配的账号返回空数组', () => {
    expect(filterTasksByAccount(tasks, '没有的账号')).toEqual([])
  })
})

const makeSearchTask = (overrides: Partial<TaskSummary>): TaskSummary =>
  ({
    id: 'price_1_abc',
    status: 'running',
    target: { type: 'product', id: '339789599', name: '山羊绒磨毛牛仔裤', productNo: '1382902892' },
    ...overrides,
  }) as unknown as TaskSummary

describe('filterTasksByQuery', () => {
  const tasks = [
    makeSearchTask({ id: 'price_1_abc' }),
    makeSearchTask({
      id: 'stock_2_xyz',
      target: { type: 'product', id: '340000001', name: 'ONIVINTAGE 微喇水洗牛仔裤', productNo: '1374700657' },
      account: { id: 'acc1', label: '测试账号' } as TaskSummary['account'],
    }),
    makeSearchTask({
      id: 'renew_3_qwe',
      target: { type: 'account', id: '12643615385102', name: '订单续期' },
      order: { orderSn: '12643615385102' } as TaskSummary['order'],
    }),
  ]

  it('空查询返回原数组（引用相同）', () => {
    expect(filterTasksByQuery(tasks, '')).toBe(tasks)
    expect(filterTasksByQuery(tasks, '   ')).toBe(tasks)
  })

  it('按商品名关键词匹配，大小写不敏感', () => {
    expect(filterTasksByQuery(tasks, '牛仔裤').map(t => t.id)).toEqual(['price_1_abc', 'stock_2_xyz'])
    expect(filterTasksByQuery(tasks, 'onivintage').map(t => t.id)).toEqual(['stock_2_xyz'])
  })

  it('按货号 / 订单号 / 任务 ID / 账号名搜索', () => {
    expect(filterTasksByQuery(tasks, '1382902892').map(t => t.id)).toEqual(['price_1_abc'])
    expect(filterTasksByQuery(tasks, '12643615385102').map(t => t.id)).toEqual(['renew_3_qwe'])
    expect(filterTasksByQuery(tasks, 'stock_2').map(t => t.id)).toEqual(['stock_2_xyz'])
    expect(filterTasksByQuery(tasks, '测试账号').map(t => t.id)).toEqual(['stock_2_xyz'])
  })

  it('多个关键词需要全部命中（AND）', () => {
    expect(filterTasksByQuery(tasks, '牛仔裤 1374').map(t => t.id)).toEqual(['stock_2_xyz'])
    expect(filterTasksByQuery(tasks, '牛仔裤 不存在的货号')).toEqual([])
  })

  it('没有命中时返回空数组', () => {
    expect(filterTasksByQuery(tasks, '连衣裙')).toEqual([])
  })
})

describe('filterTasksByCurrentEgress', () => {
  const tasks = [
    makeSearchTask({ id: 'egress-1', egressKey: 'proxy-1' }),
    makeSearchTask({ id: 'egress-2', egressKey: 'proxy-2' }),
    makeSearchTask({ id: 'legacy-1', localAddress: '10.206.0.16' }),
    makeSearchTask({ id: 'direct-1' }),
  ]

  it('按出口线路 key 过滤', () => {
    expect(filterTasksByCurrentEgress(tasks, { egressKey: 'proxy-1' }).map(t => t.id)).toEqual([
      'egress-1',
    ])
    expect(filterTasksByCurrentEgress(tasks, { egressKey: 'proxy-3' })).toEqual([])
  })

  it('主服务器直连入口匹配无出口线路的任务（含默认直连与同网卡）', () => {
    expect(
      filterTasksByCurrentEgress(tasks, { localAddress: '10.206.0.16' }).map(t => t.id)
    ).toEqual(['legacy-1', 'direct-1'])
    // 其他网卡入口只匹配默认直连，不匹配别的网卡任务
    expect(
      filterTasksByCurrentEgress(tasks, { localAddress: '10.0.0.12' }).map(t => t.id)
    ).toEqual(['direct-1'])
  })

  it('入口没有出口信息时不过滤，返回原数组', () => {
    expect(filterTasksByCurrentEgress(tasks, {})).toBe(tasks)
    expect(filterTasksByCurrentEgress(tasks, null)).toBe(tasks)
  })
})
