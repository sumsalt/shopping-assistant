/**
 * 账号记录的对外视图（脱敏）
 *
 * 列表接口不返回密码和 token 明文，只给掩码 + 是否已填；
 * 需要明文时单独调 /api/accounts/reveal，降低随手截图 / 列表接口泄露的风险。
 */

import type { AccountView } from '@core/contract'
import type { AccountRecord } from './accountStore'

export type { AccountView } from '@core/contract'

/** 密码掩码 */
export const maskPassword = (value: string): string => (value ? '••••••••' : '')

/** token 掩码：短 token 全部遮掉，长 token 露首尾 */
export const maskToken = (value: string): string => {
  if (!value) {
    return ''
  }
  if (value.length <= 8) {
    return '••••••••'
  }
  return `${value.slice(0, 4)}••••${value.slice(-4)}`
}

/** 请求参数里需要打码的敏感字段（大小写不敏感） */
const PROFILE_SENSITIVE_KEYS = new Set(['token'])

/** 生成脱敏副本：列表接口不返回明文 token */
const maskProfileParams = (params: Record<string, string>): Record<string, string> => {
  const masked: Record<string, string> = {}
  for (const [key, value] of Object.entries(params)) {
    masked[key] = PROFILE_SENSITIVE_KEYS.has(key.toLowerCase()) ? maskToken(value) : value
  }
  return masked
}

/** 从抓包参数里取值（大小写不敏感） */
const pickParam = (params: Record<string, string>, key: string): string => {
  const target = key.toLowerCase()
  for (const [name, value] of Object.entries(params)) {
    if (name.toLowerCase() === target) {
      return value
    }
  }
  return ''
}

/**
 * 账号是否可用作登录态
 *
 * 以抓包快照里的 uid/token 为准（发请求时用的就是它们）；
 * 没有快照时退回账号主字段，避免老数据无法判断。
 */
export const hasLoginCredential = (record: AccountRecord): boolean => {
  const params = record.requestProfile?.params
  const uid = params ? pickParam(params, 'uid') : record.uin
  const token = params ? pickParam(params, 'token') : record.token
  return Boolean(uid && token)
}

/** 账号展示名：备注优先，其次手机号尾号（错误提示、任务账号标签共用） */
export const accountLabel = (record: AccountRecord): string => {
  const title = record.title?.trim()
  if (title) return title
  const phone = record.phone?.trim() ?? ''
  if (phone.length >= 4) return `尾号 ${phone.slice(-4)}`
  return phone || '未命名账号'
}

/** 记录转视图 */
export const toAccountView = (record: AccountRecord): AccountView => {
  const profile = record.requestProfile
  return {
    id: record.id,
    phone: record.phone,
    title: record.title,
    uin: record.uin,
    remark: record.remark,
    localAddress: record.localAddress ?? '',
    egressKey: record.egressKey ?? '',
    hasPassword: Boolean(record.password),
    hasToken: Boolean(record.token),
    passwordMask: maskPassword(record.password),
    tokenMask: maskToken(record.token),
    isVerified: record.isVerified,
    isNewUser: record.isNewUser,
    hasOrdered: record.hasOrdered,
    isAbnormal: record.isAbnormal,
    isActive: record.isActive,
    hasCredential: hasLoginCredential(record),
    hasRequestProfile: Boolean(profile),
    requestChannel: profile?.channel ?? null,
    ...(profile?.path ? { requestPath: profile.path } : {}),
    requestParams: profile ? maskProfileParams(profile.params) : {},
    requestHeaders: profile ? { ...profile.headers } : {},
    requestParamCount: profile ? Object.keys(profile.params).length : 0,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  }
}
