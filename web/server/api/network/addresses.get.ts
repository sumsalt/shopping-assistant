/**
 * 本机网卡列表（出口 IP 候选）
 * GET /api/network/addresses
 *
 * 枚举服务器上所有可用的 IPv4 网卡地址，供账号「出口网卡 IP」下拉选择。
 * - 内网 IP 来自 os.networkInterfaces()，本地开发也能用
 * - 公网 IP 尽力从腾讯云 metadata 按 MAC 查询（只在云环境有效，失败则留空）
 * 需要登录。带 ?refresh=1 时绕过缓存重新探测。
 */

import { getQuery } from 'h3'
import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { listNetworkAddresses } from '../../utils/networkAddresses'

export default defineEventHandler(async (event) => {
  const currentUser = getCurrentUser(event)
  if (!currentUser) {
    return createErrorResponse('UNAUTHORIZED', '请先登录')
  }

  const refresh = String(getQuery(event).refresh || '') === '1'
  const addresses = await listNetworkAddresses(refresh)
  return createSuccessResponse({ addresses })
})
