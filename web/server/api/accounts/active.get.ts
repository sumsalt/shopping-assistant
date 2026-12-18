/**
 * 查询「当前入口」的当前使用账号
 * GET /api/accounts/active
 *
 * 只返回脱敏视图：前端需要知道「当前是谁 / 能否登录」，但不再持有请求快照。
 * 账号参数由服务端在发请求时从库里取，避免凭证在浏览器与 API 之间来回传。
 * 当前账号按入口（公网 IP）区分，因此响应里同时返回本次请求的入口。
 */

import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { getActiveAccount } from '../../utils/accountStore'
import { activeAccountIdForIngress } from '../../utils/accountBindings'
import { toAccountView } from '../../utils/accountMask'
import { ingressKeyOf, resolveIngress } from '../../utils/networkAddresses'
import { defineApiHandler } from '../../utils/apiHandler'

export default defineApiHandler('查询当前账号', async (event, user) => {
  const ingress = await resolveIngress(event)
  const ingressKey = ingressKeyOf(ingress.publicIp)
  const account = getActiveAccount(user.username, ingressKey)

  return createSuccessResponse({
    account: account ? toAccountView(account) : null,
    activeAccountId: activeAccountIdForIngress(ingressKey),
    ingress,
  })
}, {
  onError: (error) => {
    console.error('[Accounts] 查询当前账号失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '查询当前账号失败')
  },
})
