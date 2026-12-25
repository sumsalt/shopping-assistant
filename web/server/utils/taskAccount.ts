/**
 * 任务绑定账号的展示信息
 *
 * 任务在创建时把当时的激活账号凭证固化进 `secret`，之后切换账号不会影响运行中的任务。
 * 这里只负责把 `accountId` 翻译成可展示的标签（纯读，不改变任何运行逻辑）。
 */

import type { AdapterConfig } from '@core'
import type { TaskAccountBrief } from '@core/contract'
import { getAccount, type AccountRecord } from './accountStore'
import { resolveAdapterConfigForUser } from './adapterConfig'

/** 账号展示标签：备注优先，其次手机号尾号，避免整号暴露 */
const labelOf = (account: AccountRecord): string => {
  const title = account.title?.trim()
  if (title) {
    return title
  }

  const phone = account.phone?.trim() ?? ''
  if (phone.length >= 4) {
    return `尾号 ${phone.slice(-4)}`
  }

  return phone || '未命名账号'
}

/**
 * 解析任务绑定的账号
 *
 * @param userId 任务所属的登录用户（用于校验归属）
 * @param accountId 任务记录里的账号 ID；为空表示创建时未选账号
 * @param activeAccountId 本次请求入口的当前账号（用于展示「当前」标记）
 */
export const describeTaskAccount = (
  userId: string,
  accountId?: string,
  activeAccountId?: string
): TaskAccountBrief | undefined => {
  if (!accountId) {
    return undefined
  }

  const account = getAccount(accountId)
  // 账号被删除或不属于该用户：如实告知，提示用户重建任务
  if (!account || account.userId !== userId) {
    return { id: accountId, label: '账号已删除', active: false, missing: true }
  }

  return {
    id: accountId,
    label: labelOf(account),
    active: Boolean(activeAccountId) && activeAccountId === accountId,
  }
}

/** 解析结果：与 TaskKindDefinition.resolveAccount 同形，便于创建与重发共用 */
export interface CurrentTaskAccount {
  accountId: string
  secret?: AdapterConfig
  hasCredential: boolean
}

/**
 * 把「当前入口的当前账号」解析为任务账号（创建 / 重发共用的唯一入口）
 *
 * - 收藏夹通道：只快照下单账号 ID，不落 secret（凭证运行时按 ID 现取）
 * - 普通通道 / Tab：快照账号 ID + 请求凭证
 *
 * 重发时调用它即可让任务跟随该入口当前选中的账号；订单续期不调用（账号是续期对象）。
 */
export const resolveCurrentTaskAccount = (
  username: string,
  channel?: 'normal' | 'collection',
  ingressKey?: string
): CurrentTaskAccount => {
  const base = resolveAdapterConfigForUser(username, ingressKey)
  if (channel === 'collection') {
    return { accountId: base.account?.id ?? '', hasCredential: base.hasCredential }
  }
  return {
    accountId: base.account?.id ?? '',
    secret: base.config,
    hasCredential: base.hasCredential,
  }
}

/**
 * 解析任务当前请求出口（出口线路 key / 旧网卡地址）
 *
 * - 普通通道：任务创建或重发时把凭证与出口快照进 secret，按快照判断，之后账号换绑不会影响运行中的任务；
 * - 收藏夹通道：不落 secret，监控扫描由收藏夹账号执行，按任务固化的收藏夹账号当前出口判断；
 *   取不到收藏夹账号时（历史任务）退回任务绑定的下单账号。
 */
export const resolveTaskEgress = (record: {
  accountId?: string
  secret?: AdapterConfig
  state?: unknown
}): { egressKey?: string; localAddress?: string } => {
  if (record.secret) {
    const egressKey = String(record.secret.egressKey || '').trim()
    if (egressKey) return { egressKey }
    const localAddress = String(record.secret.localAddress || '').trim()
    if (localAddress) return { localAddress }
    return {}
  }
  // 收藏夹通道：任务状态里固化了执行扫描的收藏夹账号（state.collection.accountId）
  const custodyAccountId = (
    record.state as { collection?: { accountId?: string } } | undefined
  )?.collection?.accountId
  const targetId = String(custodyAccountId || record.accountId || '').trim()
  const account = targetId ? getAccount(targetId) : null
  const egressKey = String(account?.egressKey || '').trim()
  if (egressKey) return { egressKey }
  const localAddress = String(account?.localAddress || '').trim()
  if (localAddress) return { localAddress }
  return {}
}
