/**
 * 保存运行设置（当前账号 / 代理 / 收藏夹账号 / 闸门）
 * POST /api/settings
 *
 * 设置页的账号与入口绑定统一走这里：当前账号、收藏夹账号都按入口（公网 IP）保存，
 * 只有本次请求的公网 IP 会变，其他入口的配置不受影响。
 * 前端各提交一个账号 ID，不再提交整张 IP 映射。
 */

import { readBody } from 'h3'
import { createSuccessResponse, createErrorResponse } from '../utils/response'
import { getCurrentUser } from '../utils/session'
import { getRuntimeSettings, saveRuntimeSettings, type GateWindowSetting } from '../utils/settingsStore'
import { getAccount, setAccountLocalAddress } from '../utils/accountStore'
import { hasProfileCredential, configureRequestGate } from '@core'
import { syncCollectionEngine } from '../tasks/collection-engine-service'
import {
  activeAccountIdForIngress,
  checkAccountBinding,
  collectionAccountIdForIngress,
} from '../utils/accountBindings'
import { accountLabel, toAccountView } from '../utils/accountMask'
import { ingressKeyOf, resolveIngress } from '../utils/networkAddresses'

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

    const ingress = await resolveIngress(event)
    const ingressKey = ingressKeyOf(ingress.publicIp)

    /** 保存成功后要绑定出口网卡的账号：先落映射再改出口，避免中途失败造成不一致 */
    let activeAccountToBind = ''
    let collectionAccountToBind = ''

    const input: {
      proxyUrl?: string
      proxyEnabled?: boolean
      activeAccounts?: Record<string, string>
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
    // 当前账号：与「设为当前账号」接口同一套规则，只是改成随保存一起提交
    if (body.activeAccountId !== undefined) {
      if (typeof body.activeAccountId !== 'string') {
        return createErrorResponse('INVALID_PARAMS', '当前账号格式错误')
      }
      const accountId = body.activeAccountId.trim()
      if (accountId) {
        const account = getAccount(accountId)
        if (!account) {
          return createErrorResponse('INVALID_PARAMS', '当前账号不存在')
        }
        if (account.userId !== currentUser.username) {
          return createErrorResponse('FORBIDDEN', '无权使用此账号')
        }
        // 一个账号只能服务一个入口：被其他入口占用时拒绝，不做静默改绑
        const conflict = checkAccountBinding(accountId, 'active', ingressKey, accountLabel(account))
        if (conflict) {
          return createErrorResponse('INVALID_PARAMS', conflict)
        }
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
        return createErrorResponse('INVALID_PARAMS', '收藏夹账号格式错误')
      }
      const accountId = body.collectionAccountId.trim()
      if (accountId) {
        const account = getAccount(accountId)
        if (!account) {
          return createErrorResponse('INVALID_PARAMS', '收藏夹账号不存在')
        }
        if (!hasProfileCredential(account.requestProfile)) {
          return createErrorResponse('INVALID_PARAMS', '收藏夹账号缺少登录态（uid/token），请先在账号管理抓包登录')
        }
        // 一个账号只能服务一个入口：被别的入口占用时拒绝，避免两个入口共用一个收藏夹
        const conflict = checkAccountBinding(accountId, 'collection', ingressKey, accountLabel(account))
        if (conflict) {
          return createErrorResponse('INVALID_PARAMS', conflict)
        }
      }

      // 只改当前入口这一条：其他 IP 的收藏夹账号保持原样
      const next = { ...getRuntimeSettings().collectionAccounts }
      if (accountId) next[ingressKey] = accountId
      else delete next[ingressKey]
      input.collectionAccounts = next
      collectionAccountToBind = accountId

      // 已创建的任务在创建时固化了收藏夹账号，改这里的映射只影响之后新建的任务，
      // 不会让运行中的任务失去监控对象，因此无需拦截。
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

    // 出口网卡跟随入口 IP：当前账号 / 收藏夹账号之后的请求都从对应公网 IP 出去
    if (ingress.localAddress) {
      if (activeAccountToBind) setAccountLocalAddress(activeAccountToBind, ingress.localAddress)
      if (collectionAccountToBind) setAccountLocalAddress(collectionAccountToBind, ingress.localAddress)
    }

    // 闸门配置变更：立即下发到运行时（无需重启）
    if (input.gateIpIntervalMs !== undefined || input.gateUidIntervalMs !== undefined || input.gateWindows !== undefined) {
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

    // 与 GET 返回同形：保存后前端直接用返回值刷新 store（含当前入口与生效账号）
    const activeAccountId = activeAccountIdForIngress(ingressKey)
    const activeRecord = activeAccountId ? getAccount(activeAccountId) : null
    return createSuccessResponse({
      ...saved,
      ingress,
      activeAccountId,
      // 带上账号摘要，保存后概览卡片无需再发一次请求；跨用户的历史绑定不返回
      account: activeRecord && activeRecord.userId === currentUser.username ? toAccountView(activeRecord) : null,
      collectionAccountId: collectionAccountIdForIngress(ingressKey),
      effectiveCollectionAccountId: collectionAccountIdForIngress(ingressKey),
    })
  } catch (error) {
    console.error('[Settings] 保存运行设置失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '保存失败')
  }
})
