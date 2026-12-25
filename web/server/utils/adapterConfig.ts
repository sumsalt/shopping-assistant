/**
 * 服务端解析「一手适配器配置」
 *
 * 账号快照是服务端状态（accounts 表 + 当前账号标记），前端不再回传 uid/token
 * 或整份抓包参数：所有业务接口按登录用户取当前账号，再叠加全局代理。
 *
 * 纯组装逻辑在 @core（src/adapter-config.ts），这里只负责读库与注入代理。
 *
 * 两个入口：
 * - resolveAdapterConfigForUser：业务接口默认入口，取「当前账号」
 * - resolveAdapterConfigForAccount：只读场景临时指定账号（如查看某账号的收藏夹），
 *   调用方必须先校验账号归属，避免越权使用他人的抓包凭据
 */

import type { H3Event } from 'h3'
import type { AdapterConfig } from '@core'
import { buildAdapterConfigFromProfile, hasProfileCredential } from '@core'
import { getActiveAccount, type AccountRecord } from './accountStore'
import { getRuntimeSettings } from './settingsStore'
import { getEgressRoute } from './egressStore'
import { ingressKeyOf, resolveIngress } from './networkAddresses'

/** 当前账号 + 全局代理 → 最终配置 */
export interface ResolvedAdapterConfig {
  config: AdapterConfig
  /** 命中的账号；未选账号时为 null */
  account: AccountRecord | null
  /** 是否具备登录态（uid + token 都在） */
  hasCredential: boolean
}

/** 账号记录 → 适配器配置：叠加出口线路/全局代理并判断登录态 */
const resolveFromAccount = (account: AccountRecord | null): ResolvedAdapterConfig => {
  const config = buildAdapterConfigFromProfile(account?.requestProfile)

  // 出口线路优先：账号绑定某条线路时，请求从该线路配置的代理出去，
  // IP 闸门按线路 key 分桶（不再绑定本机网卡，也不再受全局代理影响）。
  if (account?.egressKey) {
    // 绑定出口线路的账号必须走该线路；线路不存在/已停用直接报错，
    // 不能静默退回主服务器直连（否则出口 IP 与闸门分桶都会失真）。
    const egress = getEgressRoute(account.egressKey)
    if (!egress || !egress.enabled) {
      throw new Error(`出口线路 ${account.egressKey} 未配置或已停用，请到「系统配置 → 出口线路」检查`)
    }
    config.egressKey = egress.key
    config.localAddress = undefined
    if (egress.proxyUrl) {
      config.proxyUrl = egress.proxyUrl
      config.proxyEnabled = '1'
    } else {
      config.proxyUrl = undefined
      config.proxyEnabled = '0'
    }
  } else {
    // 旧的出口网卡模式：透传到 HTTP 出口的 localAddress（进 IP 限流桶）
    config.localAddress = account?.localAddress || undefined

    const settings = getRuntimeSettings()
    if (settings.proxyUrl) {
      config.proxyUrl = settings.proxyUrl
    }
    config.proxyEnabled = settings.proxyEnabled ? '1' : '0'
  }

  // 判断「能否登录」以账号的原始快照为准
  const hasCredential = account?.requestProfile
    ? hasProfileCredential(account.requestProfile)
    : Boolean(account?.uin && account.token)

  return { config, account, hasCredential }
}

/**
 * 按登录用户 + 入口解析适配器配置
 *
 * 这是所有业务接口的默认入口：路由不接收前端传来的账号参数。
 * 当前账号按入口（公网 IP）区分，因此必须带上本次请求的入口 key。
 *
 * @param username 登录用户名
 * @param ingressKey 入口 key（公网 IP；缺省为 default，仅本地开发会用到）
 */
export const resolveAdapterConfigForUser = (
  username: string,
  ingressKey?: string
): ResolvedAdapterConfig => resolveFromAccount(getActiveAccount(username, ingressKey))

/**
 * 按请求上下文解析适配器配置（业务接口的默认写法）
 *
 * 内部先解析本次请求落在哪个公网 IP 入口，再取该入口的当前账号。
 * 入口解析有 60 秒缓存，正常情况下几乎无额外开销。
 */
export const resolveAdapterConfigForRequest = async (
  username: string,
  event: H3Event
): Promise<ResolvedAdapterConfig> => {
  const ingress = await resolveIngress(event)
  return resolveAdapterConfigForUser(username, ingressKeyOf(ingress.publicIp))
}

/**
 * 按指定账号解析适配器配置
 *
 * 用于「临时查看某账号的收藏夹」这类只读场景：不改变当前账号标记。
 * 调用方必须先校验 account.userId === 登录用户名，否则会越权使用他人抓包凭据。
 */
export const resolveAdapterConfigForAccount = (
  account: AccountRecord | null
): ResolvedAdapterConfig => resolveFromAccount(account)
