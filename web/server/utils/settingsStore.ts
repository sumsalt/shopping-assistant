/**
 * 运行设置（服务端全局）
 *
 * 这些设置影响的是「服务器怎么发请求」，不是某个账号的属性：
 * 代理开关与地址必须由服务端保存，不能由前端每次请求携带
 * （否则任何客户端都能把服务器的出口改到内网地址）。
 *
 * 目前有代理、账号与入口的绑定（当前账号 / 收藏夹账号）、请求闸门；
 * 后续新增运行级配置继续放这里，key 用扁平字符串。
 */

import { getDb } from './db'

/** 分时段闸门窗口（与 core 的 GateWindow 结构一致，单位毫秒） */
export interface GateWindowSetting {
  start: string
  end: string
  ipMs: number
  uidMs: number
  enabled: boolean
}

/** 运行设置结构 */
export interface RuntimeSettings {
  /** 代理地址，如 http://127.0.0.1:8080 */
  proxyUrl: string
  /** 是否启用代理 */
  proxyEnabled: boolean
  /**
   * 当前账号（入口公网 IP → 账号 ID）
   *
   * 多公网 IP 场景：用户从哪个公网 IP 访问，就用该入口绑定的当前账号；
   * 没有配置的入口就是匿名模式，不再回退到全局默认。
   */
  activeAccounts: Record<string, string>
  /**
   * 收藏夹监控专用账号（入口公网 IP → 账号 ID）
   *
   * 结构与 activeAccounts 完全一致：一个入口一个收藏夹账号，互不共用。
   */
  collectionAccounts: Record<string, string>
  /** 闸门默认 IP 间隔（毫秒），未命中任何时段时使用；默认 2000 */
  gateIpIntervalMs: number
  /** 闸门默认 UID 间隔（毫秒）；默认 2000 */
  gateUidIntervalMs: number
  /** 分时段闸门窗口（JSON 存单 key） */
  gateWindows: GateWindowSetting[]
}

const KEY_PROXY_URL = 'proxyUrl'
const KEY_PROXY_ENABLED = 'proxyEnabled'
const KEY_ACTIVE_ACCOUNTS = 'activeAccounts'
const KEY_COLLECTION_ACCOUNTS = 'collectionAccounts'
const KEY_GATE_IP_INTERVAL_MS = 'gateIpIntervalMs'
const KEY_GATE_UID_INTERVAL_MS = 'gateUidIntervalMs'
const KEY_GATE_WINDOWS = 'gateWindows'

const DEFAULT_SETTINGS: RuntimeSettings = {
  proxyUrl: '',
  proxyEnabled: false,
  activeAccounts: {},
  collectionAccounts: {},
  gateIpIntervalMs: 2_000,
  gateUidIntervalMs: 2_000,
  gateWindows: [],
}

/** 解析「公网 IP → 账号 ID」映射（容错：脏数据当作空） */
const decodeAccountMap = (raw: string | undefined): Record<string, string> => {
  const map: Record<string, string> = {}
  if (!raw) return map
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [ip, id] of Object.entries(parsed)) {
        if (typeof id === 'string' && id.trim() && typeof ip === 'string' && ip.trim()) {
          map[ip.trim()] = id.trim()
        }
      }
    }
  } catch {
    // 忽略脏数据
  }
  return map
}

/** 读取全部设置 */
export const getRuntimeSettings = (): RuntimeSettings => {
  const db = getDb()
  if (!db) {
    return { ...DEFAULT_SETTINGS, activeAccounts: {}, collectionAccounts: {} }
  }

  try {
    const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string
      value: string
    }>
    const map = new Map(rows.map(row => [row.key, row.value]))
    const readInt = (key: string, fallback: number): number => {
      const raw = map.get(key)
      if (raw === undefined) return fallback
      const value = Number(raw)
      return Number.isFinite(value) && value >= 0 ? value : fallback
    }
    let windows: GateWindowSetting[] = []
    const rawWindows = map.get(KEY_GATE_WINDOWS)
    if (rawWindows) {
      try {
        const parsed = JSON.parse(rawWindows)
        if (Array.isArray(parsed)) windows = parsed as GateWindowSetting[]
      } catch {
        windows = []
      }
    }
    let collectionAccounts: Record<string, string> = {}
    const rawAccounts = map.get(KEY_COLLECTION_ACCOUNTS)
    if (rawAccounts) {
      collectionAccounts = decodeAccountMap(rawAccounts)
    }
    return {
      proxyUrl: map.get(KEY_PROXY_URL) ?? DEFAULT_SETTINGS.proxyUrl,
      proxyEnabled: map.get(KEY_PROXY_ENABLED) === '1',
      activeAccounts: decodeAccountMap(map.get(KEY_ACTIVE_ACCOUNTS)),
      collectionAccounts,
      gateIpIntervalMs: readInt(KEY_GATE_IP_INTERVAL_MS, DEFAULT_SETTINGS.gateIpIntervalMs),
      gateUidIntervalMs: readInt(KEY_GATE_UID_INTERVAL_MS, DEFAULT_SETTINGS.gateUidIntervalMs),
      gateWindows: windows,
    }
  } catch (error) {
    console.error('[Settings] 读取运行设置失败:', error)
    return { ...DEFAULT_SETTINGS, activeAccounts: {}, collectionAccounts: {} }
  }
}

/** 写入单项设置（内部） */
const put = (key: string, value: string): void => {
  getDb()
    ?.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, value)
}

/**
 * 保存运行设置
 *
 * 只覆盖传入的字段，未传的保持原值。
 */
export const saveRuntimeSettings = (input: Partial<RuntimeSettings>): RuntimeSettings => {
  const db = getDb()
  if (!db) {
    return getRuntimeSettings()
  }

  try {
    db.exec('BEGIN')
    if (input.proxyUrl !== undefined) {
      put(KEY_PROXY_URL, input.proxyUrl.trim())
    }
    if (input.proxyEnabled !== undefined) {
      put(KEY_PROXY_ENABLED, input.proxyEnabled ? '1' : '0')
    }
    if (input.activeAccounts !== undefined) {
      put(KEY_ACTIVE_ACCOUNTS, JSON.stringify(input.activeAccounts))
    }
    if (input.collectionAccounts !== undefined) {
      put(KEY_COLLECTION_ACCOUNTS, JSON.stringify(input.collectionAccounts))
    }
    if (input.gateIpIntervalMs !== undefined) {
      put(KEY_GATE_IP_INTERVAL_MS, String(Math.max(0, Math.round(input.gateIpIntervalMs))))
    }
    if (input.gateUidIntervalMs !== undefined) {
      put(KEY_GATE_UID_INTERVAL_MS, String(Math.max(0, Math.round(input.gateUidIntervalMs))))
    }
    if (input.gateWindows !== undefined) {
      // 保存前再规整一遍：过滤掉非法时间/负数，避免脏数据进库
      const clean = input.gateWindows
        .filter(w => /^\d{1,2}:\d{2}$/.test(w.start) && /^\d{1,2}:\d{2}$/.test(w.end))
        .map(w => ({
          start: w.start.trim(),
          end: w.end.trim(),
          ipMs: Number.isFinite(w.ipMs) && w.ipMs >= 0 ? Math.round(w.ipMs) : DEFAULT_SETTINGS.gateIpIntervalMs,
          uidMs: Number.isFinite(w.uidMs) && w.uidMs >= 0 ? Math.round(w.uidMs) : DEFAULT_SETTINGS.gateUidIntervalMs,
          enabled: w.enabled !== false,
        }))
      put(KEY_GATE_WINDOWS, JSON.stringify(clean))
    }
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // 忽略回滚异常
    }
    console.error('[Settings] 保存运行设置失败:', error)
  }

  return getRuntimeSettings()
}
