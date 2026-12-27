import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

/**
 * 用内存 SQLite + mock 的 h3 Cookie 读写，验证会话滑动续期时
 * 服务端 expiresAt 与浏览器 Cookie 会一起延长。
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
  }
}

const memDb = new DatabaseSync(':memory:')
memDb.exec(`
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )
`)

const h3Mocks = vi.hoisted(() => ({
  getCookie: vi.fn(),
  setCookie: vi.fn(),
  deleteCookie: vi.fn(),
}))

vi.mock('h3', () => h3Mocks)
vi.mock('./db', () => ({ getDb: () => memDb }))

import { createSession, findSessionById, refreshSession, SESSION_COOKIE_NAME } from './session'

const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  h3Mocks.getCookie.mockReset()
  h3Mocks.setCookie.mockReset()
  h3Mocks.deleteCookie.mockReset()
})

describe('会话滑动续期', () => {
  it('创建会话默认 30 天，并落盘', () => {
    const session = createSession({ username: 'u1', email: 'u1@test.local' })
    expect(session.expiresAt - session.createdAt).toBe(30 * DAY)
    const row = memDb.prepare('SELECT expires_at FROM sessions').get() as { expires_at: number }
    expect(row.expires_at).toBe(session.expiresAt)
  })

  it('剩余不足一半时续期，并同步重发 Cookie（Max-Age=30 天）', () => {
    const session = createSession({ username: 'u1', email: 'u1@test.local' })
    const cached = findSessionById(session.id)!
    cached.expiresAt = Date.now() + 1000

    const event = {} as Parameters<typeof refreshSession>[1]
    expect(refreshSession(session.id, event)).toBe(true)

    const renewed = findSessionById(session.id)!
    expect(renewed.expiresAt - Date.now()).toBeGreaterThan(29 * DAY)
    expect(h3Mocks.setCookie).toHaveBeenCalledTimes(1)
    expect(h3Mocks.setCookie).toHaveBeenCalledWith(
      event,
      SESSION_COOKIE_NAME,
      session.id,
      expect.objectContaining({ maxAge: 30 * 24 * 60 * 60, httpOnly: true, path: '/' })
    )
  })

  it('剩余超过一半时不续期、不重复写 Cookie', () => {
    const session = createSession({ username: 'u1', email: 'u1@test.local' })
    const event = {} as Parameters<typeof refreshSession>[1]
    const before = findSessionById(session.id)!.expiresAt

    expect(refreshSession(session.id, event)).toBe(true)
    expect(findSessionById(session.id)!.expiresAt).toBe(before)
    expect(h3Mocks.setCookie).not.toHaveBeenCalled()
  })
})
