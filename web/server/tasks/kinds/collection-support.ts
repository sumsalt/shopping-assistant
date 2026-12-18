/**
 * 收藏夹通道的公共支撑逻辑（到货 / 价格任务共用）
 *
 * 收藏夹本身（加收藏 / 删收藏 / 轮询）完全由 collection-engine-service 托管，
 * 任务层只做两件事：
 * - 注册 / 注销共享引擎的订阅；
 * - 解析「下单账号」凭证（任务只存账号 ID，不存凭证）。
 */

import { getOrderAdapter, type AdapterConfig } from '@core'
import { getAccount } from '../../utils/accountStore'
import { resolveAdapterConfigForAccount } from '../../utils/adapterConfig'
import { ErrorCode } from '../../utils/response'
import { TaskApiError, type CollectionBlockNotice } from '../engine/types'
import type { CollectionCustody } from './state'
import {
  collectionAccountIdForIngress,
  getCollectionEngine,
  syncCollectionEngine,
} from '../collection-engine-service'

/** 下单账号解析结果 */
export interface OrderAccountResolved {
  accountId: string
  adapterConfig: AdapterConfig
}

/**
 * 解析下单账号（账号 ID 在创建时快照进 record.accountId）。
 *
 * 凭证不落盘，运行时按 ID 现取：token 刷新后自动生效，也避免任务里存第二份凭证。
 * 账号不存在 / 无登录态时返回 null，由调用方决定是告警还是拒绝创建。
 */
export const resolveOrderAccount = (accountId?: string): OrderAccountResolved | null => {
  const id = String(accountId || '').trim()
  if (!id) return null

  const account = getAccount(id)
  if (!account) return null

  const resolved = resolveAdapterConfigForAccount(account)
  if (!resolved.hasCredential || !resolved.config.uid) return null

  return { accountId: id, adapterConfig: resolved.config }
}

/** 运行期按下单账号取凭证（取不到返回 null） */
export const resolveOrderCredentials = (accountId?: string): AdapterConfig | null =>
  resolveOrderAccount(accountId)?.adapterConfig ?? null

/**
 * 创建时校验下单账号有收货地址。
 * 查询本身失败（网络 / 风控）不阻断创建，下单时会再校验一次。
 */
export const assertOrderAddress = async (adapterConfig: AdapterConfig): Promise<void> => {
  try {
    const adapter = getOrderAdapter('yishou', adapterConfig)
    if (!adapter) return
    const addresses = await adapter.getAddresses()
    if (!addresses.length) {
      throw new TaskApiError(
        ErrorCode.INVALID_PARAMS,
        '当前账号没有收货地址，请先在 App 添加后再创建'
      )
    }
  } catch (error) {
    if (error instanceof TaskApiError) throw error
  }
}

/**
 * 注册订阅并按需拉起共享引擎。
 * subscriberId 传任务 ID：同一货号可被多个任务订阅，按任务身份区分、互不覆盖。
 */
export const subscribeCollection = (
  productNo: string,
  subscriberId: string,
  handler: (item: import('@core').CollectionStockResult) => void | Promise<void>,
  accountId?: string
): void => {
  getCollectionEngine(accountId).subscribe(productNo, subscriberId, handler)
  syncCollectionEngine(accountId)
}

/** 注销某个任务对该货号的订阅并同步引擎（无订阅时自动停） */
export const unsubscribeCollection = (
  productNo: string,
  subscriberId: string,
  accountId?: string
): void => {
  getCollectionEngine(accountId).unsubscribe(productNo, subscriberId)
  syncCollectionEngine(accountId)
}

/**
 * 创建收藏夹任务前校验该入口已配置收藏夹账号，并返回该账号 ID。
 * 一个入口一个收藏夹账号，不再回退全局默认；没有配置就明确拒绝，
 * 避免任务建出来却永远不扫描。
 */
export const assertCollectionAccountForIngress = (ingressKey?: string): string => {
  const accountId = collectionAccountIdForIngress(ingressKey)
  if (!accountId) {
    throw new TaskApiError(
      ErrorCode.INVALID_PARAMS,
      '当前入口还没有配置收藏夹监控账号，请先在「系统配置」里为这个公网 IP 指定账号'
    )
  }
  return accountId
}

/**
 * 把收藏夹补收藏熔断状态写进（或清除出）任务的托管信息
 *
 * 到货 / 价格任务共用；只处理属于自己的货号，避免多任务共用收藏夹账号时串号。
 */
export const applyCustodyBlock = (
  custody: CollectionCustody | undefined,
  event: CollectionBlockNotice
): boolean => {
  if (!custody || custody.productNo !== event.productNo) return false
  if (event.blocked) {
    custody.blocked = {
      at: event.blockedAt,
      attempts: event.attempts,
      message: event.message,
    }
  } else {
    delete custody.blocked
  }
  return true
}
