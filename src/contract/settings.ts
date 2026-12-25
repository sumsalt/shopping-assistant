/**
 * 运行设置契约
 *
 * 服务端 settingsStore 落库结构、`GET/POST /api/settings` 响应、
 * 前端设置页与 Pinia store 共用这些类型。
 */

/** 本次请求的入口（公网 IP / 对应网卡；指定 egress 参数时 publicIp 为出口线路 key） */
export interface Ingress {
  publicIp: string
  localAddress: string
  /** 出口线路 key（URL egress 参数 / Referer / 请求头传入） */
  egressKey?: string
}

/** 出口线路：URL 参数 egress 的值 → 代理出口 */
export interface EgressRouteView {
  key: string
  name: string
  /** 代理地址（含认证）；空表示直连 */
  proxyUrl: string
  /** 期望的公网出口 IP（可选，用于自检） */
  expectedIp: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

/** 分时段闸门窗口（单位毫秒） */
export interface GateWindowSetting {
  start: string
  end: string
  ipMs: number
  uidMs: number
  enabled: boolean
}

/**
 * 运行设置接口响应（`GET /api/settings`、`POST /api/settings`）
 *
 * 只包含当前入口可见的账号 ID；存储里的全量入口映射（activeAccounts /
 * collectionAccounts）是服务端内部结构，不进入前端契约。
 */
export interface RuntimeSettings {
  proxyUrl: string
  proxyEnabled: boolean
  /** 当前入口的当前账号（未配置为空） */
  activeAccountId?: string
  /** 当前入口的收藏夹账号（未配置为空） */
  collectionAccountId: string
  /** 兼容旧字段：与 collectionAccountId 同义 */
  effectiveCollectionAccountId?: string
  ingress?: Ingress
  /** 闸门默认 IP 间隔（毫秒） */
  gateIpIntervalMs: number
  /** 闸门默认账户间隔（毫秒） */
  gateUidIntervalMs: number
  /** 分时段闸门窗口 */
  gateWindows: GateWindowSetting[]
}

/** 保存运行设置请求体（只提交需要修改的字段） */
export interface SettingsSavePayload {
  proxyUrl?: string
  proxyEnabled?: boolean
  activeAccountId?: string
  collectionAccountId?: string
  gateIpIntervalMs?: number
  gateUidIntervalMs?: number
  gateWindows?: GateWindowSetting[]
}
