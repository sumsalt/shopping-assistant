import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

/**
 * 用真实内存 SQLite 跑 store 的 upsert SQL，只 mock 连接(不 mock store)，
 * 从而真正覆盖「ON CONFLICT DO UPDATE 是否持久化 created_at」这一落盘行为。
 * 不碰磁盘 data，也不依赖进程级单例连接。
 */
const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void
    prepare(sql: string): {
      run(...params: unknown[]): unknown
      get(...params: unknown[]): unknown
      all(...params: unknown[]): unknown
    }
    close(): void
  }
}

const memDb = new DatabaseSync(':memory:')
memDb.exec(`
  CREATE TABLE tasks (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    secret TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (kind, id)
  )
`)

vi.mock('../../utils/db', () => ({ getDb: () => memDb }))

import { saveTask, getTask } from './store'
import type { StoredTaskRow } from './store'
import type { TaskKind, TaskStatus } from '@core/contract'

const makeRow = (createdAt: number, note = 'v'): StoredTaskRow<{ note: string }> => ({
  kind: 'renew' as TaskKind,
  id: 'renew_createdat_test',
  userId: 'u1',
  userEmail: 'a@b.c',
  status: 'running' as TaskStatus,
  createdAt: new Date(createdAt),
  updatedAt: new Date(createdAt),
  version: 2,
  state: { note },
  secret: null,
})

const readCreatedAt = (): number | undefined =>
  getTask<{ note: string }>('renew' as TaskKind, 'renew_createdat_test')?.createdAt.getTime()

describe('saveTask 持久化 created_at', () => {
  it('首次 INSERT 写入 created_at', () => {
    const t0 = Date.UTC(2026, 10, 23, 12, 9, 45)
    saveTask(makeRow(t0))
    expect(readCreatedAt()).toBe(t0)
  })

  it('更新已有任务时把重置后的 createdAt 落盘（extend 场景）', () => {
    // 续期任务创建于 t0，运行中被新订单 extend 把计时起点重置为 t1
    const t0 = Date.UTC(2026, 10, 23, 12, 9, 45)
    const t1 = Date.UTC(2026, 10, 24, 7, 15, 0)

    saveTask(makeRow(t0, 'before'))
    expect(readCreatedAt()).toBe(t0)

    // service.extend 在内存里把 createdAt 重置为 t1 后再次落盘
    saveTask(makeRow(t1, 'after'))

    // 关键断言：数据库里的 created_at 必须被更新为 t1（否则重启恢复会误判到期）
    expect(readCreatedAt()).toBe(t1)
    const after = getTask<{ note: string }>('renew' as TaskKind, 'renew_createdat_test')
    expect(after?.state.note).toBe('after')
  })

  it('createdAt 前移时也能落盘（回拨场景不残留旧值）', () => {
    const later = Date.UTC(2026, 10, 24, 9, 0, 0)
    const earlier = Date.UTC(2026, 10, 24, 8, 0, 0)
    saveTask(makeRow(later))
    saveTask(makeRow(earlier))
    expect(readCreatedAt()).toBe(earlier)
  })
})
