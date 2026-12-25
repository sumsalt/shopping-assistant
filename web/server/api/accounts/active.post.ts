/**
 * 设置 / 清除「当前入口」的当前使用账号
 * POST /api/accounts/active
 *
 * body.id 为空表示该入口回到匿名模式。
 *
 * 当前账号按入口（公网 IP）存在 settings.activeAccounts：
 * 从哪个公网 IP 访问，设置的就是那个入口的当前账号，不会影响其他入口。
 *
 * 出口由 accounts.local_address 决定，所以设置成功时一并把账号的出口网卡
 * 改成本次入口对应的网卡——这就是「从哪个 IP 进来，之后就从哪个 IP 出去」。
 *
 * 唯一性只约束「同一个账号不能服务两个入口」：账号已被别的入口占用时直接拒绝，
 * 请先到原入口换用其他账号（没有单独的解除绑定操作）。
 */

import { readBody } from 'h3'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { getAccount, setActiveAccount, setAccountEgressKey, setAccountLocalAddress } from '../../utils/accountStore'
import { getEgressRoute } from '../../utils/egressStore'
import { toAccountView, accountLabel } from '../../utils/accountMask'
import { ingressKeyOf, resolveIngress } from '../../utils/networkAddresses'
import { checkAccountBinding } from '../../utils/accountBindings'
import { defineApiHandler } from '../../utils/apiHandler'

export default defineApiHandler('设置当前账号', async (event, user) => {
  const body = await readBody(event)
  const rawId = body?.id
  if (rawId !== undefined && rawId !== null && typeof rawId !== 'string') {
    return createErrorResponse('INVALID_PARAMS', '账号 ID 格式错误')
  }
  const id = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null

  const ingress = await resolveIngress(event)
  const ingressKey = ingressKeyOf(ingress.publicIp)

  if (ingress.egressKey && !getEgressRoute(ingress.egressKey)) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, `出口线路 ${ingress.egressKey} 不存在，请先在「出口线路」中配置`)
  }

  if (id) {
    const target = getAccount(id)
    if (!target) {
      return createErrorResponse('NOT_FOUND', '账号不存在')
    }
    if (target.userId !== user.username) {
      return createErrorResponse('FORBIDDEN', '无权使用此账号')
    }
    // 同一账号只能服务一个入口：被其他入口占用时拒绝，不做静默改绑
    const conflict = checkAccountBinding(id, 'active', ingressKey, accountLabel(target))
    if (conflict) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, conflict)
    }
  }

  const account = setActiveAccount(user.username, id, ingressKey)
  if (id && !account) {
    return createErrorResponse('UNKNOWN_ERROR', '设置当前账号失败')
  }

  // 出口跟随本次入口：账号之后的请求从同一个公网 IP 出去。
  // 识别不到入口（本地开发 / 端口映射未透传）时保持账号原有出口不变。
  let view = account
  if (account && ingress.egressKey && account.egressKey !== ingress.egressKey) {
    if (setAccountEgressKey(account.id, ingress.egressKey)) {
      view = getAccount(account.id) ?? account
    }
  } else if (account && !ingress.egressKey && ingress.localAddress && account.localAddress !== ingress.localAddress) {
    if (setAccountLocalAddress(account.id, ingress.localAddress)) {
      view = getAccount(account.id) ?? account
    }
  }

  return createSuccessResponse({
    account: view ? toAccountView(view) : null,
    activeAccountId: id || '',
    ingress,
  })
}, {
  onError: (error) => {
    console.error('[Accounts] 设置当前账号失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '设置当前账号失败')
  },
})
