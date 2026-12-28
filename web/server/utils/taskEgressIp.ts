/**
 * 任务出口 IP（价格 / 到货监控查重用）
 *
 * 出口只和账号关联：账号绑定出口线路时取线路期望 IP（未配置时用线路 key），
 * 绑定本机网卡时取网卡地址，未绑定则统一视为默认出口。
 * 创建任务时按账号算出出口 IP：同出口同商品不允许重复，不同出口允许并二次确认。
 */

import { DEFAULT_EGRESS_IP } from '@core/contract'
import { getAccount } from './accountStore'
import { getEgressRoute, listEgressRoutes } from './egressStore'

export { DEFAULT_EGRESS_IP }

/** 账号当前的出口 IP 标识 */
export const egressIpOfAccountId = (accountId?: string): string => {
  const id = String(accountId || '').trim()
  if (!id) return DEFAULT_EGRESS_IP

  const account = getAccount(id)
  if (!account) return DEFAULT_EGRESS_IP

  const egressKey = String(account.egressKey || '').trim()
  if (egressKey) {
    const expectedIp = String(getEgressRoute(egressKey)?.expectedIp || '').trim()
    return expectedIp || egressKey
  }

  const localAddress = String(account.localAddress || '').trim()
  if (localAddress) return localAddress

  return DEFAULT_EGRESS_IP
}

/**
 * 任务关联账号：收藏夹通道（价格 / 到货）取收藏夹账号，普通通道取任务账号
 *
 * 收藏夹通道任务的监控扫描由收藏夹账号执行，出口按收藏夹账号计算；
 * 普通通道（Tab / 续期 / 定时下单 / 普通价格到货）按任务账号计算。
 */
export const egressAccountIdOfTask = (record: {
  accountId?: string
  state?: unknown
}): string => {
  const state = record.state as { collection?: { accountId?: string } } | undefined
  const collectionAccountId = String(state?.collection?.accountId || '').trim()
  if (collectionAccountId) return collectionAccountId
  return String(record.accountId || '').trim()
}

/** 任务出口 IP：按任务关联的账号计算 */
export const egressIpOfTask = (record: { accountId?: string; state?: unknown }): string =>
  egressIpOfAccountId(egressAccountIdOfTask(record))

/**
 * 出口 IP 展示文案
 *
 * 默认出口单独展示；能匹配到出口线路（按期望 IP 或线路 key）时展示线路名称，
 * 未配置名称或匹配不到时回退为 IP 本身。
 */
export const egressIpLabel = (ip?: string): string => {
  const value = String(ip || '').trim()
  if (!value || value === DEFAULT_EGRESS_IP) return '默认出口'
  const route = listEgressRoutes().find(item => {
    const expectedIp = String(item.expectedIp || '').trim()
    return expectedIp ? expectedIp === value : item.key === value
  })
  const name = String(route?.name || '').trim()
  return name || value
}
