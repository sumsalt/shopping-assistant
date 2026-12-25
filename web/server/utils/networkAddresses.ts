/**
 * 本机网卡与公网 IP 映射
 *
 * 多公网 IP 场景下，服务器每块网卡对应一个 EIP：
 * - 出网：账号可绑定某块网卡的私网 IP（localAddress），请求就从对应公网 IP 出去；
 * - 入网：请求到达时，TCP 实际落在哪块网卡，就能反查出用户是从哪个公网 IP 访问的。
 *
 * 公网 IP 通过腾讯云 metadata 按 MAC 查询（仅云环境有效），失败时留空。
 * 结果做进程内缓存，避免每个请求都打 metadata。
 */

import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { isIP } from 'node:net'
import { getHeader, getQuery, type H3Event } from 'h3'

/** 腾讯云 metadata：网卡 MAC → 公网 IP 的查询前缀 */
const METADATA_MAC_BASE = 'http://metadata.tencentyun.com/latest/meta-data/network/interfaces/macs'
/** metadata 探测超时，避免非云环境卡住请求 */
const METADATA_TIMEOUT_MS = 800
/** 网卡列表缓存：网卡 / EIP 变更不频繁，1 分钟足够 */
const CACHE_TTL_MS = 60_000
/** metadata 失败后的短缓存，避免每个请求重试拖慢响应 */
const FAILURE_TTL_MS = 10_000

export interface NetworkAddress {
  /** 网卡名，例如 eth0 */
  name: string
  /** 本机内网 IP，用于 localAddress */
  address: string
  /** 子网掩码 */
  netmask: string
  /** MAC 地址 */
  mac: string
  /** 对应的公网 IP（查不到时为空字符串） */
  publicIp: string
}

/** 请求入口信息 */
export interface IngressAddress {
  /** 用户访问服务器用的公网 IP；指定出口线路时为出口 key，无法识别时为空 */
  publicIp: string
  /** 该公网 IP 对应的本机网卡地址；无法识别时为空 */
  localAddress: string
  /** 出口线路 key（URL 参数 egress / 请求头 / Referer 传入） */
  egressKey?: string
}

/** 归一化 MAC：os 返回 xx:xx:...，metadata 可能带斜杠、大小写不同 */
const normalizeMac = (mac: string): string => mac.replace(/\/+$/, '').toLowerCase().trim()

/** 从腾讯云 metadata 读取「MAC → 公网 IP」映射 */
const fetchPublicIpByMac = async (): Promise<Map<string, string>> => {
  const result = new Map<string, string>()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), METADATA_TIMEOUT_MS)
  try {
    const listRes = await fetch(`${METADATA_MAC_BASE}/`, { signal: controller.signal })
    if (!listRes.ok) return result
    const macLines = (await listRes.text()).split('\n').map(s => s.trim()).filter(Boolean)

    for (const rawMac of macLines) {
      const mac = normalizeMac(rawMac)
      try {
        const res = await fetch(`${METADATA_MAC_BASE}/${mac}/public-ipv4s`, {
          signal: controller.signal,
        })
        if (!res.ok) continue
        const publicIp = (await res.text()).trim()
        if (publicIp) result.set(mac, publicIp)
      } catch {
        // 单块网卡查询失败，忽略
      }
    }
  } catch {
    // 非云环境 / metadata 不可达：静默降级
  } finally {
    clearTimeout(timer)
  }
  return result
}

let cache: { at: number; addresses: NetworkAddress[]; degraded: boolean } | null = null
let inflight: Promise<NetworkAddress[]> | null = null

const buildAddresses = async (): Promise<{ list: NetworkAddress[]; degraded: boolean }> => {
  const publicIpByMac = await fetchPublicIpByMac()
  const addresses: NetworkAddress[] = []
  for (const [name, infos] of Object.entries(networkInterfaces())) {
    for (const info of infos ?? []) {
      // 只要 IPv4、非回环（lo）、已分配地址的网卡
      if (info.family !== 'IPv4' || info.internal) continue
      const mac = normalizeMac(info.mac || '')
      addresses.push({
        name,
        address: info.address,
        netmask: info.netmask,
        mac: info.mac || '',
        publicIp: mac ? (publicIpByMac.get(mac) ?? '') : '',
      })
    }
  }
  // 内网 IP 稳定排序，前端展示顺序固定
  addresses.sort((a, b) => a.address.localeCompare(b.address))
  return { list: addresses, degraded: publicIpByMac.size === 0 }
}

/**
 * 列出本机网卡（含公网 IP 映射）
 *
 * @param force 忽略缓存强制刷新（设置页手动刷新时使用）
 */
export const listNetworkAddresses = async (force = false): Promise<NetworkAddress[]> => {
  const now = Date.now()
  if (!force && cache && now - cache.at < (cache.degraded ? FAILURE_TTL_MS : CACHE_TTL_MS)) {
    return cache.addresses
  }
  if (inflight) return inflight

  inflight = buildAddresses()
    .then(({ list, degraded }) => {
      cache = { at: Date.now(), addresses: list, degraded }
      return list
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** 去掉 IPv6 前缀 / 方括号 / 端口，只留 IPv4 字面量 */
export const normalizeRemoteAddress = (raw?: string | null): string => {
  if (!raw) return ''
  let value = raw.trim()
  const bracket = value.match(/^\[([^\]]+)\]/)
  if (bracket) value = bracket[1]
  value = value.replace(/^::ffff:/i, '')
  const withPort = value.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/)
  if (withPort) value = withPort[1]
  return isIP(value) === 4 ? value : ''
}

/** 公网 IP → 入口 key；识别不到时统一归到 default */
export const ingressKeyOf = (publicIp?: string): string => String(publicIp || '').trim() || 'default'

/** 按本机地址或公网地址反查入口 */
const matchIngress = (addresses: NetworkAddress[], candidate: string): IngressAddress => {
  if (!candidate) return { publicIp: '', localAddress: '' }

  const byLocal = addresses.find(item => item.address === candidate)
  if (byLocal) return { publicIp: byLocal.publicIp, localAddress: byLocal.address }

  const byPublic = addresses.find(item => item.publicIp && item.publicIp === candidate)
  if (byPublic) return { publicIp: byPublic.publicIp, localAddress: byPublic.address }

  // 既不是本机网卡也不是已知公网 IP：可能是单网卡 + 端口映射的云主机，按公网 IP 记录，
  // 但没有可绑定的本机地址（出网本来就只有一条路）
  return { publicIp: candidate, localAddress: '' }
}

/**
 * 从请求中解析出口线路参数（不写 cookie，按标签页 URL 参数走）
 *
 * 优先级：显式请求头 X-Egress > 请求 query.egress > Referer 页面 URL 上的 egress。
 * 前端站内跳转时会把 egress 参数保留在地址栏，浏览器同源请求自动携带 Referer，
 * 因此接口请求无需逐个改调用点即可沿用当前标签页指定的出口。
 */
export const resolveRequestEgressKey = (event: H3Event): string => {
  const header = String(getHeader(event, 'x-egress') || '').trim()
  if (header) return header.slice(0, 64)

  const query = getQuery(event)
  const direct = typeof query.egress === 'string' ? query.egress.trim() : ''
  if (direct) return direct.slice(0, 64)

  const referer = String(getHeader(event, 'referer') || '').trim()
  if (referer) {
    try {
      const value = new URL(referer).searchParams.get('egress') || ''
      if (value.trim()) return value.trim().slice(0, 64)
    } catch {
      // Referer 非法，忽略
    }
  }
  return ''
}

/**
 * 解析请求的入口公网 IP / 本机网卡
 *
 * 直连 Node 时优先用 socket.localAddress（真实入口网卡）；
 * 反代时 socket 是 127.0.0.1，改用 nginx 透传的 X-Server-Addr；
 * 两者都没有再用 Host 里的 IP 兜底。
 */
export const resolveIngress = async (event: H3Event): Promise<IngressAddress> => {
  // 显式指定出口线路时，入口 key 直接使用该线路 key（不再依赖请求落在哪块公网 IP 网卡上），
  // 当前账号、收藏夹账号、任务创建的入口绑定全部沿用同一套 activeAccounts 机制。
  const egressKey = resolveRequestEgressKey(event)
  if (egressKey) {
    return { publicIp: egressKey, localAddress: '', egressKey }
  }

  const addresses = await listNetworkAddresses()

  // 直连 Node 时 socket.localAddress 就是真实入口网卡，优先级最高：
  // 即使客户端伪造 X-Server-Addr 也不会被带偏（nginx 反代时这里恒为 127.0.0.1）。
  const socketAddress = normalizeRemoteAddress(event.node.req.socket?.localAddress)
  if (socketAddress) {
    const matched = matchIngress(addresses, socketAddress)
    if (matched.localAddress) return matched
  }

  // 反代场景：nginx 用 $server_addr 告诉 Node 连接实际落在哪块网卡
  const forwarded = normalizeRemoteAddress(String(getHeader(event, 'x-server-addr') || ''))
  if (forwarded) {
    const matched = matchIngress(addresses, forwarded)
    if (matched.localAddress || matched.publicIp) return matched
  }

  // Host 可能是域名，只有 IP 字面量才用于反查
  const host = normalizeRemoteAddress(String(getHeader(event, 'host') || ''))
  if (host) {
    const matched = matchIngress(addresses, host)
    if (matched.publicIp) return matched
  }

  return { publicIp: '', localAddress: '' }
}

/** 按公网 IP 找本机网卡地址（设置收藏夹账号出口时使用） */
export const localAddressForPublicIp = async (publicIp: string): Promise<string> => {
  const target = publicIp.trim()
  if (!target) return ''
  const addresses = await listNetworkAddresses()
  return addresses.find(item => item.publicIp === target)?.address ?? ''
}

/** 默认出口探测：UDP connect 只让内核选路，不发送任何数据报 */
const PROBE_TIMEOUT_MS = 500
const PROBE_HOST = '223.5.5.5'
const PROBE_PORT = 53

/**
 * 探测系统默认路由使用的本机地址
 *
 * 对 UDP socket 做 connect 只设置对端并让内核完成选路，不会真的发出数据包；
 * `socket.address()` 随后返回内核为这条路由选定的源地址，也就是「不绑定网卡时」的出口地址。
 * 非 Linux / 受限容器可能直接报错，此时返回空串，由调用方降级处理。
 */
export const probeDefaultLocalAddress = (): Promise<string> =>
  new Promise(resolve => {
    const socket = createSocket('udp4')
    let settled = false
    const finish = (value: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket.close()
      } catch {
        // 已关闭，忽略
      }
      resolve(value)
    }
    const timer = setTimeout(() => finish(''), PROBE_TIMEOUT_MS)

    socket.once('error', () => finish(''))
    try {
      socket.connect(PROBE_PORT, PROBE_HOST, () => {
        try {
          finish(socket.address().address)
        } catch {
          finish('')
        }
      })
    } catch {
      finish('')
    }
  })

/**
 * 由网卡列表推导「出口别名表」
 *
 * 目标：让同一个公网出口的多条路径共用一个 IP 桶。
 * - 有公网 IP 的网卡：内网地址 → 公网 IP；
 * - `default`（未绑定网卡、走系统默认路由）：→ 默认网卡的公网 IP，没有公网 IP 时用其内网地址。
 *
 * 拿不到默认网卡时，只有在「仅一块非回环网卡」这种无歧义场景才把 default 合并过去，
 * 多网卡且探测失败则保持 default 独立——宁可少合并，也不能把两个真实出口错并成一个。
 */
export const egressAliasesOf = (
  addresses: NetworkAddress[],
  defaultLocalAddress: string
): Record<string, string> => {
  const aliases: Record<string, string> = {}
  const egressOf = (item: NetworkAddress): string => item.publicIp || item.address

  for (const item of addresses) {
    if (item.publicIp) aliases[item.address] = item.publicIp
  }

  const local = defaultLocalAddress.trim()
  const matched = local ? addresses.find(item => item.address === local) : undefined
  if (matched) {
    aliases.default = egressOf(matched)
  } else if (local) {
    // 探测到的地址不在网卡列表里（容器 / 策略路由）：仍按它归并，方向保守
    aliases.default = local
  } else if (addresses.length === 1) {
    aliases.default = egressOf(addresses[0])
  }

  return aliases
}

/** 构建当前机器的出口别名表（探测默认路由 + 网卡公网 IP 映射） */
export const buildEgressAliases = async (): Promise<Record<string, string>> => {
  const [addresses, defaultLocalAddress] = await Promise.all([
    listNetworkAddresses(),
    probeDefaultLocalAddress(),
  ])
  return egressAliasesOf(addresses, defaultLocalAddress)
}
