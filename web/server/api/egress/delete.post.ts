/**
 * 删除出口线路
 * POST /api/egress/delete
 *
 * 仍被账号绑定或作为入口当前账号使用时拒绝删除。
 */

import { readBody } from 'h3'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { defineApiHandler } from '../../utils/apiHandler'
import { deleteEgressRoute, getEgressRoute } from '../../utils/egressStore'
import { countAccountsByEgressKey } from '../../utils/accountStore'
import { getRuntimeSettings } from '../../utils/settingsStore'

export default defineApiHandler('删除出口线路', async (event) => {
  const body = await readBody(event)
  const key = typeof body?.key === 'string' ? body.key.trim() : ''
  if (!key || !getEgressRoute(key)) {
    return createErrorResponse(ErrorCode.NOT_FOUND, '出口线路不存在')
  }
  const settings = getRuntimeSettings()
  const boundAccounts = countAccountsByEgressKey(key)
  const boundEntry =
    Boolean(settings.activeAccounts[key]) || Boolean(settings.collectionAccounts[key])
  if (boundAccounts > 0 || boundEntry) {
    return createErrorResponse(
      ErrorCode.INVALID_PARAMS,
      '该出口线路仍被账号或入口当前账号使用，请先切换/解绑后再删除'
    )
  }
  if (!deleteEgressRoute(key)) {
    return createErrorResponse('UNKNOWN_ERROR', '删除出口线路失败')
  }
  return createSuccessResponse({ key })
}, {
  onError: error => {
    console.error('[Egress] 删除出口线路失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '删除出口线路失败')
  },
})
