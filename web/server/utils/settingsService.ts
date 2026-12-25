/**
 * 运行设置服务
 *
 * 把 `settings.post.ts` 里的参数校验、入口绑定检查、保存后的副作用顺序
 * 从路由层移到这里，路由只负责读 body 与返回响应。
 */

import type { AccountView, GateWindowSetting, Ingress, RuntimeSettings } from '@core/contract'
import { hasProfileCredential, configureRequestGate } from '@core'
import { ErrorCode } from './response'
import { TaskApiError } from '../tasks/engine/types'
import { getRuntimeSettings, saveRuntimeSettings, type StoredRuntimeSettings } from './settingsStore'
import { getAccount, setAccountEgressKey, setAccountLocalAddress } from './accountStore'
import { getEgressRoute } from './egressStore'
import { syncCollectionEngine } from '../tasks/collection-engine-service'
import {
  activeAccountIdForIngress,
  checkAccountBinding,
  collectionAccountIdForIngress,
} from './accountBindings'
import { accountLabel, toAccountView } from './accountMask'
import { ingressKeyOf } from './networkAddresses'

/** 设置接口响应：`RuntimeSettings` + 保存当前账号时附带的账号摘要 */
export interface SettingsPayload extends RuntimeSettings {
  account?: AccountView | null
}

export interface ParsedSettingsInput {
  input: Partial<StoredRuntimeSettings>
  /** 保存成功后要绑定出口网卡的账号 */
  activeAccountToBind: string
  collectionAccountToBind: string
  gateChanged: boolean
}

const invalid = (message: string): never => {
  throw new TaskApiError(ErrorCode.INVALID_PARAMS, message)
}

/**
 * 纯解析 + 校验请求体（不落库、不产生副作用）
 *
 * 当前账号 / 收藏夹账号只改本次入口这一条映射，其它入口保持原样。
 */
export const parseSettingsInput = (
  username: string,
  rawBody: unknown,
  ingressKey: string
): ParsedSettingsInput => {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return invalid('参数格式错误')
  }
  const body = rawBody as Record<string, unknown>

  const input: Partial<StoredRuntimeSettings> = {}
  let activeAccountToBind = ''
  let collectionAccountToBind = ''
  let gateChanged = false

  if (body.proxyUrl !== undefined) {
    if (typeof body.proxyUrl !== 'string' || body.proxyUrl.length > 2048) {
      return invalid('代理地址格式错误')
    }
    input.proxyUrl = body.proxyUrl
  }
  if (body.proxyEnabled !== undefined) {
    if (typeof body.proxyEnabled !== 'boolean') {
      return invalid('代理开关格式错误')
    }
    input.proxyEnabled = body.proxyEnabled
  }

  // 当前账号：与「设为当前账号」接口同一套规则，只是改成随保存一起提交
  if (body.activeAccountId !== undefined) {
    if (typeof body.activeAccountId !== 'string') {
      return invalid('当前账号格式错误')
    }
    const accountId = body.activeAccountId.trim()
    if (accountId) {
      const account = getAccount(accountId)
      if (!account) return invalid('当前账号不存在')
      if (account.userId !== username) {
        throw new TaskApiError(ErrorCode.FORBIDDEN, '无权使用此账号')
      }
      // 一个账号只能服务一个入口：被其他入口占用时拒绝，不做静默改绑
      const conflict = checkAccountBinding(accountId, 'active', ingressKey, accountLabel(account))
      if (conflict) return invalid(conflict)
    }

    // 只改当前入口这一条，其他 IP 的当前账号保持原样
    const next = { ...getRuntimeSettings().activeAccounts }
    if (accountId) next[ingressKey] = accountId
    else delete next[ingressKey]
    input.activeAccounts = next
    activeAccountToBind = accountId
  }

  if (body.collectionAccountId !== undefined) {
    if (typeof body.collectionAccountId !== 'string') {
      return invalid('收藏夹账号格式错误')
    }
    const accountId = body.collectionAccountId.trim()
    if (accountId) {
      const account = getAccount(accountId)
      if (!account) return invalid('收藏夹账号不存在')
      if (!hasProfileCredential(account.requestProfile)) {
        return invalid('收藏夹账号缺少登录态（uid/token），请先在账号管理抓包登录')
      }
      // 一个账号只能服务一个入口：被别的入口占用时拒绝，避免两个入口共用一个收藏夹
      const conflict = checkAccountBinding(accountId, 'collection', ingressKey, accountLabel(account))
      if (conflict) return invalid(conflict)
    }

    // 只改当前入口这一条：其他 IP 的收藏夹账号保持原样
    const next = { ...getRuntimeSettings().collectionAccounts }
    if (accountId) next[ingressKey] = accountId
    else delete next[ingressKey]
    input.collectionAccounts = next
    collectionAccountToBind = accountId
  }

  if (body.gateIpIntervalMs !== undefined) {
    if (
      typeof body.gateIpIntervalMs !== 'number' ||
      !Number.isFinite(body.gateIpIntervalMs) ||
      body.gateIpIntervalMs < 0 ||
      body.gateIpIntervalMs > 3_600_000
    ) {
      return invalid('闸门默认 IP 间隔须在 0~3600000 毫秒之间')
    }
    input.gateIpIntervalMs = body.gateIpIntervalMs
    gateChanged = true
  }
  if (body.gateUidIntervalMs !== undefined) {
    if (
      typeof body.gateUidIntervalMs !== 'number' ||
      !Number.isFinite(body.gateUidIntervalMs) ||
      body.gateUidIntervalMs < 0 ||
      body.gateUidIntervalMs > 3_600_000
    ) {
      return invalid('闸门默认账户间隔须在 0~3600000 毫秒之间')
    }
    input.gateUidIntervalMs = body.gateUidIntervalMs
    gateChanged = true
  }
  if (body.gateWindows !== undefined) {
    if (!Array.isArray(body.gateWindows) || body.gateWindows.length > 50) {
      return invalid('闸门时段列表格式错误（最多 50 段）')
    }
    const windows: GateWindowSetting[] = []
    for (const raw of body.gateWindows) {
      if (!raw || typeof raw !== 'object') return invalid('闸门时段格式错误')
      const w = raw as Record<string, unknown>
      const start = String(w.start ?? '').trim()
      const end = String(w.end ?? '').trim()
      if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) {
        return invalid(`闸门时段时间格式错误（${start}~${end}）`)
      }
      const [sh, sm] = start.split(':').map(Number)
      const [eh, em] = end.split(':').map(Number)
      if (sh > 23 || sm > 59 || eh > 23 || em > 59) {
        return invalid(`闸门时段时间超出范围（${start}~${end}）`)
      }
      const ipMs = Number(w.ipMs)
      const uidMs = Number(w.uidMs)
      if (
        !Number.isFinite(ipMs) ||
        ipMs < 0 ||
        ipMs > 3_600_000 ||
        !Number.isFinite(uidMs) ||
        uidMs < 0 ||
        uidMs > 3_600_000
      ) {
        return invalid('闸门时段间隔须在 0~3600000 毫秒之间')
      }
      windows.push({ start, end, ipMs, uidMs, enabled: w.enabled !== false })
    }
    input.gateWindows = windows
    gateChanged = true
  }

  return { input, activeAccountToBind, collectionAccountToBind, gateChanged }
}

/** 构造与 GET 同形的设置响应（过滤掉内部的全量入口映射） */
export const buildSettingsPayload = (
  username: string,
  ingress: Ingress,
  saved: StoredRuntimeSettings,
  options: { includeAccount?: boolean } = {}
): SettingsPayload => {
  const ingressKey = ingressKeyOf(ingress.publicIp)
  const activeAccountId = activeAccountIdForIngress(ingressKey)
  const activeRecord = activeAccountId ? getAccount(activeAccountId) : null

  return {
    proxyUrl: saved.proxyUrl,
    proxyEnabled: saved.proxyEnabled,
    gateIpIntervalMs: saved.gateIpIntervalMs,
    gateUidIntervalMs: saved.gateUidIntervalMs,
    gateWindows: saved.gateWindows,
    ingress,
    activeAccountId,
    collectionAccountId: collectionAccountIdForIngress(ingressKey),
    effectiveCollectionAccountId: collectionAccountIdForIngress(ingressKey),
    ...(options.includeAccount
      ? {
          // 带上账号摘要，保存后概览卡片无需再发一次请求；跨用户的历史绑定不返回
          account:
            activeRecord && activeRecord.userId === username ? toAccountView(activeRecord) : null,
        }
      : {}),
  }
}

/** 读取设置响应 */
export const getSettingsView = (username: string, ingress: Ingress): SettingsPayload =>
  buildSettingsPayload(username, ingress, getRuntimeSettings())

/**
 * 校验并保存设置，按既定顺序执行副作用：
 * 1. 先落映射（settings）→ 2. 再改账号出口网卡 → 3. 下发闸门 / 同步收藏夹引擎。
 */
export const saveSettings = (username: string, rawBody: unknown, ingress: Ingress): SettingsPayload => {
  const ingressKey = ingressKeyOf(ingress.publicIp)
  // 指定了出口线路时，必须先在设置页配置好该线路，避免把账号绑到不存在的出口上
  if (ingress.egressKey && !getEgressRoute(ingress.egressKey)) {
    throw new TaskApiError(ErrorCode.INVALID_PARAMS, `出口线路 ${ingress.egressKey} 不存在，请先在「出口线路」中配置`)
  }
  const { input, activeAccountToBind, collectionAccountToBind, gateChanged } = parseSettingsInput(
    username,
    rawBody,
    ingressKey
  )

  const saved = saveRuntimeSettings(input)

  // 出口跟随入口：指定 URL egress 参数时绑定出口线路（走对应代理）；
  // 旧的公网 IP 入口继续按网卡绑定 localAddress。
  if (ingress.egressKey) {
    if (activeAccountToBind) setAccountEgressKey(activeAccountToBind, ingress.egressKey)
    if (collectionAccountToBind) setAccountEgressKey(collectionAccountToBind, ingress.egressKey)
  } else if (ingress.localAddress) {
    if (activeAccountToBind) setAccountLocalAddress(activeAccountToBind, ingress.localAddress)
    if (collectionAccountToBind) setAccountLocalAddress(collectionAccountToBind, ingress.localAddress)
  }

  // 闸门配置变更：立即下发到运行时（无需重启）
  if (gateChanged) {
    configureRequestGate({
      ipIntervalMs: saved.gateIpIntervalMs,
      uidIntervalMs: saved.gateUidIntervalMs,
      windows: saved.gateWindows,
    })
  }
  // 收藏夹账号变更：立即同步共享引擎（停旧 / 启新）
  if (input.collectionAccounts !== undefined) {
    syncCollectionEngine()
  }

  return buildSettingsPayload(username, ingress, saved, { includeAccount: true })
}
