/**
 * 读取运行设置
 * GET /api/settings
 */

import { createSuccessResponse, createErrorResponse } from '../utils/response'
import { getCurrentUser } from '../utils/session'
import { getRuntimeSettings } from '../utils/settingsStore'
import { resolveIngress } from '../utils/networkAddresses'
import { collectionAccountIdForIngress } from '../tasks/collection-engine-service'

export default defineEventHandler(async (event) => {
  const currentUser = getCurrentUser(event)
  if (!currentUser) {
    return createErrorResponse('UNAUTHORIZED', '请先登录')
  }

  const settings = getRuntimeSettings()
  const ingress = await resolveIngress(event)

  return createSuccessResponse({
    ...settings,
    /** 当前请求的入口（公网 IP / 对应网卡），前端据此展示当前入口的收藏夹账号 */
    ingress,
    /** 当前入口实际生效的收藏夹账号：IP 专属配置优先，其次全局默认 */
    effectiveCollectionAccountId: collectionAccountIdForIngress(ingress.publicIp),
  })
})
