/**
 * 检测出口线路实际公网 IP
 * POST /api/egress/check
 *
 * 通过该线路的代理访问公网 IP 查询服务，返回实际出口 IP 并与期望值比对。
 * 直连线路（proxyUrl 为空）直接查询主服务器自身出口。
 */

import { readBody } from 'h3'
import axios from 'axios'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { defineApiHandler } from '../../utils/apiHandler'
import { getEgressRoute } from '../../utils/egressStore'

const IP_CHECK_URL = 'https://ifconfig.me/ip'

const proxyConfigOf = (proxyUrl: string) => {
  const url = new URL(proxyUrl)
  return {
    protocol: url.protocol,
    host: url.hostname,
    port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
    ...(url.username
      ? { auth: { username: decodeURIComponent(url.username), password: decodeURIComponent(url.password || '') } }
      : {}),
  }
}

export default defineApiHandler('检测出口线路', async (event) => {
  const body = await readBody(event)
  const key = typeof body?.key === 'string' ? body.key.trim() : ''
  const route = key ? getEgressRoute(key) : null
  if (!route) {
    return createErrorResponse(ErrorCode.NOT_FOUND, '出口线路不存在')
  }
  try {
    const response = await axios.get<string>(IP_CHECK_URL, {
      timeout: 10_000,
      ...(route.proxyUrl ? { proxy: proxyConfigOf(route.proxyUrl) } : { proxy: false }),
      responseType: 'text',
    })
    const actualIp = String(response.data || '').trim()
    const consistent = !route.expectedIp || route.expectedIp === actualIp
    return createSuccessResponse({
      key: route.key,
      actualIp,
      expectedIp: route.expectedIp,
      consistent,
    })
  } catch (error) {
    return createErrorResponse(
      ErrorCode.UNKNOWN_ERROR,
      `出口检测失败: ${error instanceof Error ? error.message : '未知错误'}`
    )
  }
}, {
  onError: error => {
    console.error('[Egress] 检测出口线路失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '检测出口线路失败')
  },
})
