/**
 * 出口线路存储（node:sqlite）
 *
 * 一条出口线路对应 URL 参数 `?egress=<key>` 的一个取值：
 * - key：稳定标识，创建后不可修改，供 URL / 账号绑定 / 任务固化引用
 * - proxyUrl：主服务器访问代理机的地址（含 Basic Auth，空串表示直连）
 * - expectedIp：期望的公网出口 IP，用于健康检查
 *
 * 代理机不存数据、不做业务，配置全部集中在这里。
 */

import type { EgressRouteView } from '@core/contract'
import { getDb } from './db'

export type { EgressRouteView } from '@core/contract'

export interface EgressRouteRecord {
  key: string
  name: string
  proxyUrl: string
  expectedIp: string
  enabled: boolean
  createdAt: Date
  updatedAt: Date
}

interface EgressRouteRow {
  key: string
  name: string
  proxy_url: string
  expected_ip: string
  enabled: number
  created_at: number
  updated_at: number
}

/** 合法出口 key：小写字母/数字开头，允许小写字母、数字、下划线、连字符，最长 32 */
const EGRESS_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/

export const isValidEgressKey = (raw: unknown): raw is string => {
  const value = String(raw ?? '').trim()
  return EGRESS_KEY_RE.test(value)
}

/** 校验代理 URL（http/https，可带用户名密码），空串表示直连 */
export const isValidProxyUrl = (raw: string): boolean => {
  const value = raw.trim()
  if (!value) return true
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (!url.hostname || !url.port) return false
    return true
  } catch {
    return false
  }
}

const toRecord = (row: EgressRouteRow): EgressRouteRecord => ({
  key: row.key,
  name: row.name || '',
  proxyUrl: row.proxy_url || '',
  expectedIp: row.expected_ip || '',
  enabled: Boolean(row.enabled),
  createdAt: new Date(row.created_at),
  updatedAt: new Date(row.updated_at),
})

export const toEgressRouteView = (record: EgressRouteRecord): EgressRouteView => ({
  key: record.key,
  name: record.name,
  proxyUrl: record.proxyUrl,
  expectedIp: record.expectedIp,
  enabled: record.enabled,
  createdAt: record.createdAt.toISOString(),
  updatedAt: record.updatedAt.toISOString(),
})

/** 列出全部出口线路（按 key 排序） */
export const listEgressRoutes = (): EgressRouteRecord[] => {
  const db = getDb()
  if (!db) return []
  try {
    const rows = db.prepare('SELECT * FROM egress_routes ORDER BY key ASC').all() as EgressRouteRow[]
    return rows.map(toRecord)
  } catch (error) {
    console.error('[EgressStore] 查询出口线路失败:', error)
    return []
  }
}

/** 查询单条出口线路 */
export const getEgressRoute = (key: string): EgressRouteRecord | null => {
  const db = getDb()
  if (!db) return null
  try {
    const row = db.prepare('SELECT * FROM egress_routes WHERE key = ?').get(key.trim()) as
      | EgressRouteRow
      | undefined
    return row ? toRecord(row) : null
  } catch (error) {
    console.error(`[EgressStore] 查询出口线路 ${key} 失败:`, error)
    return null
  }
}

export interface EgressRouteInput {
  key: string
  name?: string
  proxyUrl?: string
  expectedIp?: string
  enabled?: boolean
}

/** 新增或更新出口线路；更新时 name/proxyUrl/expectedIp/enabled 未传保持原值 */
export const saveEgressRoute = (input: EgressRouteInput): EgressRouteRecord | null => {
  const db = getDb()
  if (!db) return null
  const key = String(input.key ?? '').trim()
  if (!isValidEgressKey(key)) return null

  const existing = getEgressRoute(key)
  const name = input.name !== undefined ? input.name.trim() : (existing?.name ?? '')
  const proxyUrl = input.proxyUrl !== undefined ? input.proxyUrl.trim() : (existing?.proxyUrl ?? '')
  const expectedIp =
    input.expectedIp !== undefined ? input.expectedIp.trim() : (existing?.expectedIp ?? '')
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : (existing?.enabled ?? true)
  const now = Date.now()

  try {
    db.prepare(
      `INSERT INTO egress_routes (key, name, proxy_url, expected_ip, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         name = excluded.name,
         proxy_url = excluded.proxy_url,
         expected_ip = excluded.expected_ip,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`
    ).run(key, name, proxyUrl, expectedIp, enabled ? 1 : 0, existing?.createdAt.getTime() ?? now, now)
    return getEgressRoute(key)
  } catch (error) {
    console.error(`[EgressStore] 保存出口线路 ${key} 失败:`, error)
    return null
  }
}

/** 删除出口线路；仍被账号绑定时由调用方先校验 */
export const deleteEgressRoute = (key: string): boolean => {
  const db = getDb()
  if (!db) return false
  try {
    const result = db.prepare('DELETE FROM egress_routes WHERE key = ?').run(key.trim()) as {
      changes?: number
    }
    return typeof result?.changes !== 'number' || result.changes > 0
  } catch (error) {
    console.error(`[EgressStore] 删除出口线路 ${key} 失败:`, error)
    return false
  }
}
