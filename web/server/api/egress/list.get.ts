/**
 * 查询出口线路列表
 * GET /api/egress/list
 */

import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { defineApiHandler } from '../../utils/apiHandler'
import { listEgressRoutes, toEgressRouteView } from '../../utils/egressStore'

export default defineApiHandler('查询出口线路', async () => {
  const routes = listEgressRoutes().map(toEgressRouteView)
  return createSuccessResponse({ routes, total: routes.length })
}, {
  onError: error => {
    console.error('[Egress] 查询出口线路失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '查询出口线路失败')
  },
})
