import { describe, expect, it, vi } from 'vitest'

// 阻断 SQLite 落盘：只测内存注册表 + 运行态
vi.mock('./store', () => ({
  getTask: () => null,
  listTasks: () => [],
  listRunningTasks: () => [],
  saveTask: () => {},
  saveTaskSoon: () => {},
  removeTask: () => {},
}))

import { TaskService } from './service'
import { TaskRegistry } from './registry'
import { TaskApiError, type TaskKindDefinition, type TaskRecordBase } from './types'

interface FakeState {
  config: { duration: number }
  requestedScanAt?: number
}

const makeDefinition = (options: { supportScan: boolean }) => {
  const definition = {
    kind: 'tab',
    label: '测试',
    version: 1,
    resolveAccount: () => ({ accountId: '', hasCredential: false }),
    durationOf: () => 3600,
    run: () => {
      const controller = new AbortController()
      // 长任务：测试结束由 afterEach 的 registry 清理，不在这里等
      return { controller, promise: new Promise(() => {}) }
    },
    project: () => ({}) as never,
    ...(options.supportScan
      ? {
          requestFullScan: (record: TaskRecordBase<FakeState>) => {
            record.state.requestedScanAt = Date.now()
          },
        }
      : {}),
  } as unknown as TaskKindDefinition<FakeState>

  return definition
}

const makeRecord = (status: TaskRecordBase['status'] = 'running'): TaskRecordBase<FakeState> => ({
  id: 'tab_test_1',
  kind: 'tab',
  userId: 'u1',
  userEmail: 'a@b.c',
  status,
  createdAt: new Date(),
  updatedAt: new Date(),
  version: 1,
  state: { config: { duration: 3600 } },
})

describe('TaskService.requestFullScan', () => {
  it('运行中的任务：写好标记并返回最新视图', () => {
    const registry = new TaskRegistry<FakeState>('tab')
    const service = new TaskService(makeDefinition({ supportScan: true }), registry)
    const record = makeRecord()
    registry.add(record)

    const returned = service.requestFullScan('u1', record.id)

    expect(returned).toBe(record)
    expect(record.state.requestedScanAt).toBeTypeOf('number')
  })

  it('任务未在运行：拒绝请求，避免标记永远挂着', () => {
    const registry = new TaskRegistry<FakeState>('tab')
    const service = new TaskService(makeDefinition({ supportScan: true }), registry)
    const record = makeRecord('stopped')
    registry.add(record)

    expect(() => service.requestFullScan('u1', record.id)).toThrow(TaskApiError)
    expect(record.state.requestedScanAt).toBeUndefined()
  })

  it('任务类型不支持手动抓取：明确报错', () => {
    const registry = new TaskRegistry<FakeState>('tab')
    const service = new TaskService(makeDefinition({ supportScan: false }), registry)
    const record = makeRecord()
    registry.add(record)

    expect(() => service.requestFullScan('u1', record.id)).toThrow('该任务不支持手动抓取')
  })

  it('非任务所有者：拒绝', () => {
    const registry = new TaskRegistry<FakeState>('tab')
    const service = new TaskService(makeDefinition({ supportScan: true }), registry)
    const record = makeRecord()
    registry.add(record)

    expect(() => service.requestFullScan('u2', record.id)).toThrow(TaskApiError)
  })
})
