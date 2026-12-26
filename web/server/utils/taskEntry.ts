/**
 * 任务「入口」归属与展示
 *
 * 入口指用户访问/创建任务时所在的入口 key：
 * - URL 带 ?egress=sh（或请求头 X-Egress / Referer 透传）时就是出口线路 key；
 * - 直接访问主服务器时是主服务器公网 IP；
 * - 识别不到时统一归到 default。
 *
 * 价格 / 到货监控按「入口 + 商品」查重：同入口不允许重复创建，
 * 不同入口允许创建同一商品（前端会二次确认）。
 *
 * 老任务没有 state.entryKey：收藏夹通道回退 state.collection.entryIp，
 * 普通通道回退 secret 里的出口字段，并把出口线路的期望 IP 归一成线路 key
 * （历史上任务记录的是公网 IP，新任务记录的是线路 key）。
 */

import type { AdapterConfig } from '@core/contract'
import { listEgressRoutes, type EgressRouteRecord } from './egressStore'

/** 懒加载的出口线路上下文：一次查重里多处换算入口 key 时共用一次查询 */
export interface EntryLookup {
  routes?: EgressRouteRecord[]
}

const lookupRoutes = (lookup?: EntryLookup): EgressRouteRecord[] => {
  if (!lookup) return listEgressRoutes()
  if (!lookup.routes) lookup.routes = listEgressRoutes()
  return lookup.routes
}

/** 入口 key 归一化：出口线路 key / 线路期望出口 IP 统一成线路 key */
export const canonicalEntryKey = (raw?: string, lookup?: EntryLookup): string => {
  const value = String(raw || '').trim()
  if (!value) return 'default'

  const routes = lookupRoutes(lookup)
  const byKey = routes.find(route => route.key === value)
  if (byKey) return byKey.key
  const byIp = routes.find(route => String(route.expectedIp || '').trim() === value)
  if (byIp) return byIp.key
  return value
}

/** 当前请求入口的 key（新任务创建时写入 state.entryKey） */
export const entryKeyOfIngress = (ingress?: { publicIp?: string; egressKey?: string }): string => {
  const key = String(ingress?.egressKey || ingress?.publicIp || '').trim()
  return key || 'default'
}

/** 任务所属入口 key（新任务优先 state.entryKey，老任务按历史字段回退） */
export const entryKeyOfTask = (
  record: { state?: unknown; secret?: AdapterConfig | null },
  lookup?: EntryLookup
): string => {
  const state = (record.state || {}) as {
    entryKey?: string
    collection?: { entryIp?: string }
  }
  const explicit = String(state.entryKey || '').trim()
  if (explicit) return explicit

  const legacyRaw =
    String(state.collection?.entryIp || '').trim() ||
    String(record.secret?.egressKey || '').trim() ||
    String(record.secret?.localAddress || '').trim()
  if (!legacyRaw) return 'default'
  return canonicalEntryKey(legacyRaw, lookup)
}

/** 入口展示名：优先出口线路名称，否则展示 key 本身 */
export const entryLabelOf = (entryKey: string, lookup?: EntryLookup): string => {
  const key = String(entryKey || '').trim()
  if (!key || key === 'default') return '默认入口'
  const route = lookupRoutes(lookup).find(item => item.key === key)
  const name = String(route?.name || '').trim()
  return name || key
}
