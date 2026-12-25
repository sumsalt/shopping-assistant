import { describe, expect, it, vi } from 'vitest'

// 阻断 SQLite 落盘：只测内存注册表 + 运行时行为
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
import type { TaskKindDefinition, TaskRecordBase } from './types'

interface FakeState {
  config: { duration: number }
  checkCount: number
}

const makeDefinition = (removeOriginalOnRestart: boolean) => {
  const definition = {
    kind: 'stock',
    label: '测试',
    version: 1,
    removeOriginalOnRestart,
    resolveAccount: () => ({ accountId: '', hasCredential: false }),
    restart: (record: TaskRecordBase<FakeState>) => ({
      state: { config: record.state.config, checkCount: 0 },
    }),
    durationOf: (record: TaskRecordBase<FakeState>) => record.state.config.duration,
    run: () => {
      const controller = new AbortController()
      const promise = new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 60_000)
        controller.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolve()
        }, { once: true })
      })
      return { controller, promise }
    },
    project: () => ({}) as never,
  } as unknown as TaskKindDefinition<FakeState>
  return definition
}

const makeRecord = (id = 'stock_test_1', status: 'running' | 'stopped' | 'completed' = 'stopped'): TaskRecordBase<FakeState> => ({
  id,
  kind: 'stock',
  userId: 'u1',
  userEmail: 'a@b.c',
  status,
  createdAt: new Date(Date.now() - 60 * 1000),
  updatedAt: new Date(Date.now() - 60 * 1000),
  version: 1,
  state: { config: { duration: 3600 }, checkCount: 5 },
})

describe('TaskService.restart 原地重建语义', () => {
  it('removeOriginalOnRestart=true 时移除原任务并新建 running 任务', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const service = new TaskService(makeDefinition(true), registry)
    const original = makeRecord()
    registry.add(original)

    const next = await service.restart('u1', original.id)

    expect(next.id).not.toBe(original.id)
    expect(next.status).toBe('running')
    expect((next.state as FakeState).checkCount).toBe(0)
    expect(registry.get(original.id)).toBeNull()
    expect(registry.get(next.id)).not.toBeNull()
  })

  it('removeOriginalOnRestart 未开启时保留原任务记录', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const service = new TaskService(makeDefinition(false), registry)
    const original = makeRecord()
    registry.add(original)

    const next = await service.restart('u1', original.id)

    expect(next.id).not.toBe(original.id)
    expect(registry.get(original.id)).not.toBeNull()
  })

  it('未实现 resolveRestartAccount 时沿用原任务账号（订单续期语义）', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const service = new TaskService(makeDefinition(true), registry)
    const original = { ...makeRecord(), accountId: 'old-account' }
    registry.add(original)

    const next = await service.restart('u1', original.id)

    expect(next.accountId).toBe('old-account')
  })

  it('实现 resolveRestartAccount 时切到解析出的当前账号', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const definition = makeDefinition(true)
    definition.resolveRestartAccount = ({ user }) => ({
      accountId: `current-${user.username}`,
      secret: { uid: 'new-uid', token: 'new-token' },
      hasCredential: true,
    })
    const service = new TaskService(definition, registry)
    const original = { ...makeRecord(), accountId: 'old-account', secret: { uid: 'old' } }
    registry.add(original)

    const next = await service.restart('u1', original.id)

    expect(next.accountId).toBe('current-u1')
    expect(next.secret).toEqual({ uid: 'new-uid', token: 'new-token' })
  })
})

describe('TaskService.restart 查重范围', () => {
  it('查重时排除被重发的原任务自身', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const definition = makeDefinition(false)
    const seen: string[][] = []
    definition.uniqueness = (_record, all) => {
      seen.push(all.map(item => item.id))
    }
    const service = new TaskService(definition, registry)
    const original = makeRecord('stock_origin')
    registry.add(original)

    await service.restart('u1', original.id)

    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toContain('stock_origin')
  })
})

describe('TaskService.restartMany 批量重发运行中的任务', () => {
  it('只重发 running 的任务，已结束的跳过并回传原因', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const service = new TaskService(makeDefinition(true), registry)
    const running = makeRecord('stock_r1', 'running')
    const done = makeRecord('stock_d1', 'completed')
    registry.add(running)
    registry.add(done)

    const result = await service.restartMany('u1', [running.id, done.id])

    expect(result.restarted).toEqual([running.id])
    expect(result.failed).toEqual([{ taskId: done.id, message: '任务未在运行，未重新发起' }])
    // 原任务被原地重建移除，新任务是另一个 id
    expect(registry.get(running.id)).toBeNull()
    expect(registry.all().filter(item => item.status === 'running')).toHaveLength(1)
    expect(registry.get(done.id)).not.toBeNull()
  })

  it('单个任务失败不影响其余任务', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const service = new TaskService(makeDefinition(true), registry)
    const running = makeRecord('stock_r2', 'running')
    registry.add(running)

    const result = await service.restartMany('u1', ['stock_missing', running.id])

    expect(result.restarted).toEqual([running.id])
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0].taskId).toBe('stock_missing')
  })
})

describe('TaskService.restartStoppedMany 批次重启已停止任务', () => {
  it('只重新启动 stopped 的任务，运行中与已完成跳过', async () => {
    const registry = new TaskRegistry<FakeState>('stock')
    const service = new TaskService(makeDefinition(true), registry)
    const stopped = makeRecord('stock_s1', 'stopped')
    const running = makeRecord('stock_r1', 'running')
    const done = makeRecord('stock_c1', 'completed')
    registry.add(stopped)
    registry.add(running)
    registry.add(done)

    const result = await service.restartStoppedMany('u1', [stopped.id, running.id, done.id])

    expect(result.restarted).toEqual([stopped.id])
    expect(result.failed).toEqual([
      { taskId: running.id, message: '任务未处于已停止状态，未重新发起' },
      { taskId: done.id, message: '任务未处于已停止状态，未重新发起' },
    ])
    expect(registry.get(stopped.id)).toBeNull()
    expect(registry.all().filter(item => item.status === 'running')).toHaveLength(2)
  })
})
