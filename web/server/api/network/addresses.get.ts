/**
 * 本机网卡列表（出口 IP 候选）
 * GET /api/network/addresses
 *
 * 枚举服务器上所有可用的 IPv4 网卡地址，供账号「出口网卡 IP」下拉选择。
 * - 内网 IP 来自 os.networkInterfaces()，本地开发也能用
 * - 公网 IP 尽力从腾讯云 metadata 按 MAC 查询（只在云环境有效，失败则留空）
 * 需要登录。带 ?refresh=1 时绕过缓存重新探测，并同步刷新闸门的出口别名表。
 */

import { getQuery } from 'h3'
import { configureRequestGate } from '@core'
import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { buildEgressAliases, listNetworkAddresses } from '../../utils/networkAddresses'

export default defineEventHandler(async (event) => {
  const currentUser = getCurrentUser(event)
  if (!currentUser) {
    return createErrorResponse('UNAUTHORIZED', '请先登录')
  }

  const refresh = String(getQuery(event).refresh || '') === '1'
  const addresses = await listNetworkAddresses(refresh)

  // 手动刷新网卡时同步出口别名：换 EIP / 加网卡后，限流桶要跟着合并关系走
  if (refresh) {
    try {
      configureRequestGate({ ipAliases: await buildEgressAliases() })
    } catch {
      // 探测失败保持原别名，不影响网卡列表返回
    }
  }

  return createSuccessResponse({ addresses })
})
