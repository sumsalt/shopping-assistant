/**
 * 账号与入口（公网 IP）的绑定
 *
 * 模型：一个账号只能服务一个入口，但**同一个入口内**当前账号和收藏夹账号可以是同一个账号。
 * - 当前账号：settings.activeAccounts  { 公网 IP → 账号 ID }
 * - 收藏夹账号：settings.collectionAccounts { 公网 IP → 账号 ID }
 *
 * 出口由 accounts.local_address 决定：设为当前账号 / 保存收藏夹账号时，
 * 顺手把该账号的 local_address 改成入口对应的网卡地址（调用方负责写）。
 * 因此这里必须保证同一账号不会同时挂在两个入口上，否则出口会被后来的入口覆盖。
 *
 * 本模块刻意不依赖 accountStore，避免 accountStore ←→ accountBindings 循环引用；
 * 需要账号记录的地方由调用方传入。
 */

import { getRuntimeSettings, saveRuntimeSettings } from './settingsStore'
import { ingressKeyOf } from './networkAddresses'

/** 绑定角色 */
export type BindingRole = 'active' | 'collection'

/** 账号当前被哪个入口、以什么角色占用 */
export interface AccountBinding {
  role: BindingRole
  /** 入口 key：公网 IP；识别不到入口时为 default */
  ingressKey: string
}

const ROLE_LABEL: Record<BindingRole, string> = {
  active: '当前账号',
  collection: '收藏夹账号',
}

/** 入口 key：公网 IP，识别不到统一归到 default */
export const bindingKeyOf = (publicIp?: string): string => ingressKeyOf(String(publicIp || ''))

const normalizeKey = (ingressKey?: string): string => String(ingressKey || '').trim() || 'default'

/** 该入口的当前账号 ID（不传入口时归到 default） */
export const activeAccountIdForIngress = (ingressKey?: string): string =>
  String(getRuntimeSettings().activeAccounts[normalizeKey(ingressKey)] || '').trim()

/** 该入口的收藏夹账号 ID（不传入口时归到 default） */
export const collectionAccountIdForIngress = (ingressKey?: string): string =>
  String(getRuntimeSettings().collectionAccounts[normalizeKey(ingressKey)] || '').trim()

/** 查找账号被哪些入口占用（当前账号、收藏夹账号各可能命中一条） */
export const findAccountBindings = (accountId: string): AccountBinding[] => {
  const id = String(accountId || '').trim()
  if (!id) return []

  const settings = getRuntimeSettings()
  const hits: AccountBinding[] = []
  for (const [ingressKey, boundId] of Object.entries(settings.activeAccounts)) {
    if (boundId === id) hits.push({ role: 'active', ingressKey })
  }
  for (const [ingressKey, boundId] of Object.entries(settings.collectionAccounts)) {
    if (boundId === id) hits.push({ role: 'collection', ingressKey })
  }
  return hits
}

/**
 * 校验账号能否绑定到目标入口
 *
 * 允许：未绑定、只绑定在同一个入口（同角色或另一角色都行——同一入口内允许复用）。
 * 拒绝：已绑定在其他入口——同一账号不能服务两个入口，否则出口网卡会互相覆盖。
 *
 * @param label 账号展示名（备注 / 尾号），仅用于错误文案
 */
export const checkAccountBinding = (
  accountId: string,
  role: BindingRole,
  ingressKey: string,
  label?: string
): string | null => {
  const key = normalizeKey(ingressKey)
  const conflict = findAccountBindings(accountId).find(item => item.ingressKey !== key)
  if (!conflict) return null

  const entry = conflict.ingressKey === 'default' ? '未识别入口' : conflict.ingressKey
  const name = label ? `「${label}」` : '该账号'
  // role 只用于提示用户正在设置哪一类；真正冲突的是「同一个账号挂在两个入口」
  void role
  return `${name}已是 ${entry} 的${ROLE_LABEL[conflict.role]}，同一账号只能服务一个入口。请先在该入口换用其他账号。`
}

/** 写入 / 清除某入口的绑定 */
export const setAccountBinding = (
  role: BindingRole,
  ingressKey: string,
  accountId: string | null
): void => {
  const key = normalizeKey(ingressKey)
  const settings = getRuntimeSettings()
  const next = { ...(role === 'active' ? settings.activeAccounts : settings.collectionAccounts) }
  const id = String(accountId || '').trim()
  if (id) next[key] = id
  else delete next[key]
  saveRuntimeSettings(role === 'active' ? { activeAccounts: next } : { collectionAccounts: next })
}

/**
 * 把账号从两张映射里摘掉（删除账号时用）
 *
 * 不提供「解绑」操作：换绑靠目标入口重新设置，原入口的条目会被覆盖写删掉。
 * 这个函数只处理「账号已不存在」的悬空引用。
 */export const releaseAccountFromBindings = (accountId: string): void => {
  const id = String(accountId || '').trim()
  if (!id) return

  const settings = getRuntimeSettings()
  const patch: { activeAccounts?: Record<string, string>; collectionAccounts?: Record<string, string> } = {}

  const active = Object.fromEntries(
    Object.entries(settings.activeAccounts).filter(([, boundId]) => boundId !== id)
  )
  if (Object.keys(active).length !== Object.keys(settings.activeAccounts).length) {
    patch.activeAccounts = active
  }

  const collection = Object.fromEntries(
    Object.entries(settings.collectionAccounts).filter(([, boundId]) => boundId !== id)
  )
  if (Object.keys(collection).length !== Object.keys(settings.collectionAccounts).length) {
    patch.collectionAccounts = collection
  }

  if (Object.keys(patch).length > 0) saveRuntimeSettings(patch)
}
