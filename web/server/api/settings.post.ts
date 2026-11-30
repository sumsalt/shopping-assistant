/**
 * 保存运行设置（目前是代理）
 * POST /api/settings
 */

import { readBody } from 'h3'
import { isIP } from 'node:net'
import { createSuccessResponse, createErrorResponse } from '../utils/response'
import { getCurrentUser } from '../utils/session'
import { getRuntimeSettings, saveRuntimeSettings, type GateWindowSetting } from '../utils/settingsStore'
import { getAccount, setAccountLocalAddress } from '../utils/accountStore'
import { hasProfileCredential, configureRequestGate } from '@core'
import {
  collectionAccountIdForIngress,
  hasCollectionSubscriptions,
  syncCollectionEngine,
} from '../tasks/collection-engine-service'
import { localAddressForPublicIp, resolveIngress } from '../utils/networkAddresses'

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse('UNAUTHORIZED', '请先登录')
    }

    const body = await readBody(event)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return createErrorResponse('INVALID_PARAMS', '参数格式错误')
    }

    const input: {
      proxyUrl?: string
      proxyEnabled?: boolean
      collectionAccountId?: string
      collectionAccounts?: Record<string, string>
      gateIpIntervalMs?: number
      gateUidIntervalMs?: number
      gateWindows?: GateWindowSetting[]
    } = {}
    if (body.proxyUrl !== undefined) {
      if (typeof body.proxyUrl !== 'string' || body.proxyUrl.length > 2048) {
        return createErrorResponse('INVALID_PARAMS', '代理地址格式错误')
      }
      input.proxyUrl = body.proxyUrl
    }
    if (body.proxyEnabled !== undefined) {
      if (typeof body.proxyEnabled !== 'boolean') {
        return createErrorResponse('INVALID_PARAMS', '代理开关格式错误')
      }
      input.proxyEnabled = body.proxyEnabled
    }
    if (body.collectionAccountId !== undefined) {
      if (typeof body.collectionAccountId !== 'string') {
        return createErrorResponse('INVALID_PARAMS', '收藏夹账号格式错误')
      }
      const accountId = body.collectionAccountId.trim()
      // 账号变更会切断在跑任务的收藏夹归属（商品留在旧账号），因此有订阅时拒绝切换
      const currentAccountId = String(getRuntimeSettings().collectionAccountId || '').trim()
      if (accountId !== currentAccountId && hasCollectionSubscriptions()) {
        return createErrorResponse(
          'INVALID_PARAMS',
          '还有收藏夹监控任务在运行，切换账号会让这些任务失去监控对象，请先删除或等任务结束后再修改'
        )
      }
      if (accountId) {
        const account = getAccount(accountId)
        if (!account) {
          return createErrorResponse('INVALID_PARAMS', '收藏夹账号不存在')
        }
        if (!hasProfileCredential(account.requestProfile)) {
          return createErrorResponse('INVALID_PARAMS', '收藏夹账号缺少登录态（uid/token），请先在账号管理抓包登录')
        }
      }
      input.collectionAccountId = accountId
    }
    if (body.collectionAccounts !== undefined) {
      const raw = body.collectionAccounts
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return createErrorResponse('INVALID_PARAMS', '收藏夹分 IP 账号格式错误')
      }
      const entries = Object.entries(raw as Record<string, unknown>)
      if (entries.length > 20) {
        return createErrorResponse('INVALID_PARAMS', '收藏夹分 IP 账号数量过多')
      }
      // 以现有配置为底：未提交的 IP 保留，提交空值表示删除
      const next: Record<string, string> = { ...getRuntimeSettings().collectionAccounts }
      for (const [rawIp, rawId] of entries) {
        const ip = String(rawIp || '').trim()
        if (!ip || isIP(ip) === 0) {
          return createErrorResponse('INVALID_PARAMS', `收藏夹账号的公网 IP 格式错误（${ip}）`)
        }
        const accountId = String(rawId ?? '').trim()
        // 空值表示删除该 IP 的专属配置，回退全局默认
        if (!accountId) {
          delete next[ip]
          continue
        }

        const account = getAccount(accountId)
        if (!account) {
          return createErrorResponse('INVALID_PARAMS', `收藏夹账号不存在（${accountId}）`)
        }
        if (!hasProfileCredential(account.requestProfile)) {
          return createErrorResponse('INVALID_PARAMS', '收藏夹账号缺少登录态（uid/token），请先在账号管理抓包登录')
        }

        // 该入口已有任务在跑时，换账号会让它们失去监控对象
        const effectiveNow = collectionAccountIdForIngress(ip)
        if (accountId !== effectiveNow && hasCollectionSubscriptions(ip)) {
          return createErrorResponse(
            'INVALID_PARAMS',
            `公网 IP ${ip} 还有收藏夹监控任务在运行，切换账号会让这些任务失去监控对象，请先删除或等任务结束后再修改`
          )
        }

        // 账号的出口网卡跟随这个入口 IP，收藏夹请求才会从对应公网 IP 出去
        const localAddress = await localAddressForPublicIp(ip)
        if (localAddress) {
          setAccountLocalAddress(accountId, localAddress)
        }
        next[ip] = accountId
      }
      input.collectionAccounts = next
    }
    if (body.gateIpIntervalMs !== undefined) {
      if (typeof body.gateIpIntervalMs !== 'number' || !Number.isFinite(body.gateIpIntervalMs) || body.gateIpIntervalMs < 0 || body.gateIpIntervalMs > 3_600_000) {
        return createErrorResponse('INVALID_PARAMS', '闸门默认 IP 间隔须在 0~3600000 毫秒之间')
      }
      input.gateIpIntervalMs = body.gateIpIntervalMs
    }
    if (body.gateUidIntervalMs !== undefined) {
      if (typeof body.gateUidIntervalMs !== 'number' || !Number.isFinite(body.gateUidIntervalMs) || body.gateUidIntervalMs < 0 || body.gateUidIntervalMs > 3_600_000) {
        return createErrorResponse('INVALID_PARAMS', '闸门默认账户间隔须在 0~3600000 毫秒之间')
      }
      input.gateUidIntervalMs = body.gateUidIntervalMs
    }
    if (body.gateWindows !== undefined) {
      if (!Array.isArray(body.gateWindows) || body.gateWindows.length > 50) {
        return createErrorResponse('INVALID_PARAMS', '闸门时段列表格式错误（最多 50 段）')
      }
      const windows: GateWindowSetting[] = []
      for (const w of body.gateWindows) {
        if (!w || typeof w !== 'object') return createErrorResponse('INVALID_PARAMS', '闸门时段格式错误')
        const start = String(w.start ?? '').trim()
        const end = String(w.end ?? '').trim()
        if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) {
          return createErrorResponse('INVALID_PARAMS', `闸门时段时间格式错误（${start}~${end}）`)
        }
        const sh = Number(start.split(':')[0]); const sm = Number(start.split(':')[1])
        const eh = Number(end.split(':')[0]); const em = Number(end.split(':')[1])
        if (sh > 23 || sm > 59 || eh > 23 || em > 59) {
          return createErrorResponse('INVALID_PARAMS', `闸门时段时间超出范围（${start}~${end}）`)
        }
        const ipMs = Number(w.ipMs); const uidMs = Number(w.uidMs)
        if (!Number.isFinite(ipMs) || ipMs < 0 || ipMs > 3_600_000 || !Number.isFinite(uidMs) || uidMs < 0 || uidMs > 3_600_000) {
          return createErrorResponse('INVALID_PARAMS', '闸门时段间隔须在 0~3600000 毫秒之间')
        }
        windows.push({ start, end, ipMs, uidMs, enabled: w.enabled !== false })
      }
      input.gateWindows = windows
    }

    const saved = saveRuntimeSettings(input)
    // 闸门配置变更：立即下发到运行时（无需重启）
    if (input.gateIpIntervalMs !== undefined || input.gateUidIntervalMs !== undefined || input.gateWindows !== undefined) {
      configureRequestGate({
        ipIntervalMs: saved.gateIpIntervalMs,
        uidIntervalMs: saved.gateUidIntervalMs,
        windows: saved.gateWindows,
      })
    }
    // 收藏夹账号变更：立即同步共享引擎（停旧 / 启新）
    // 收藏夹账号变更：立即同步所有入口的共享引擎（停旧 / 启新）
    if (input.collectionAccountId !== undefined || input.collectionAccounts !== undefined) {
      syncCollectionEngine()
    }

    // 与 GET 返回同形：保存后前端直接用返回值刷新 store（含当前入口与生效账号）
    const ingress = await resolveIngress(event)
    return createSuccessResponse({
      ...saved,
      ingress,
      effectiveCollectionAccountId: collectionAccountIdForIngress(ingress.publicIp),
    })
  } catch (error) {
    console.error('[Settings] 保存运行设置失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '保存失败')
  }
})
