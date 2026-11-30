/**
 * 读取运行设置
 * GET /api/settings
 */

import { createSuccessResponse, createErrorResponse } from '../utils/response'
import { getCurrentUser } from '../utils/session'
import { getRuntimeSettings } from '../utils/settingsStore'
import { resolveIngress, ingressKeyOf } from '../utils/networkAddresses'
import {
  activeAccountIdForIngress,
  collectionAccountIdForIngress,
} from '../utils/accountBindings'

export default defineEventHandler(async (event) => {
  const currentUser = getCurrentUser(event)
  if (!currentUser) {
    return createErrorResponse('UNAUTHORIZED', '请先登录')
  }

  const settings = getRuntimeSettings()
  const ingress = await resolveIngress(event)
  const ingressKey = ingressKeyOf(ingress.publicIp)
  const collectionAccountId = collectionAccountIdForIngress(ingressKey)

  return createSuccessResponse({
    ...settings,
    /** 当前请求的入口（公网 IP / 对应网卡） */
    ingress,
    /** 当前入口的当前账号（未配置为空） */
    activeAccountId: activeAccountIdForIngress(ingressKey),
    /** 当前入口的收藏夹账号（未配置为空） */
    collectionAccountId,
    /** 兼容旧字段：与 collectionAccountId 同义 */
    effectiveCollectionAccountId: collectionAccountId,
  })
})
