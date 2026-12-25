/**
 * 新增 / 更新出口线路
 * POST /api/egress/save
 *
 * body: { key, name?, proxyUrl?, expectedIp?, enabled? }
 */

import { readBody } from 'h3'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { defineApiHandler } from '../../utils/apiHandler'
import { getEgressRoute, isValidEgressKey, isValidProxyUrl, saveEgressRoute, toEgressRouteView } from '../../utils/egressStore'

export default defineApiHandler('保存出口线路', async (event) => {
  const body = await readBody(event)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, '参数格式错误')
  }
  const raw = body as Record<string, unknown>
  const key = typeof raw.key === 'string' ? raw.key.trim() : ''
  if (!isValidEgressKey(key)) {
    return createErrorResponse(
      ErrorCode.INVALID_PARAMS,
      '出口标识需为小写字母/数字开头，只含小写字母、数字、下划线、连字符，最长 32 位'
    )
  }
  const existing = getEgressRoute(key)

  const name = typeof raw.name === 'string' ? raw.name.trim() : existing?.name ?? ''
  if (name.length > 60) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, '名称不能超过 60 个字符')
  }
  const proxyUrl = typeof raw.proxyUrl === 'string' ? raw.proxyUrl.trim() : existing?.proxyUrl ?? ''
  if (proxyUrl.length > 2048) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, '代理地址过长')
  }
  if (!isValidProxyUrl(proxyUrl)) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, '代理地址需为 http://host:port 形式（可带用户名密码），留空表示直连')
  }
  const expectedIp = typeof raw.expectedIp === 'string' ? raw.expectedIp.trim() : existing?.expectedIp ?? ''
  if (expectedIp && !/^(\d{1,3}\.){3}\d{1,3}$/.test(expectedIp)) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, '期望出口 IP 需为 IPv4 地址')
  }
  const enabled = raw.enabled === undefined ? (existing?.enabled ?? true) : Boolean(raw.enabled)

  const saved = saveEgressRoute({ key, name, proxyUrl, expectedIp, enabled })
  if (!saved) {
    return createErrorResponse('UNKNOWN_ERROR', '保存出口线路失败')
  }
  return createSuccessResponse({ route: toEgressRouteView(saved), created: !existing })
}, {
  onError: error => {
    console.error('[Egress] 保存出口线路失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '保存出口线路失败')
  },
})
