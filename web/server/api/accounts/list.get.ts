/**
 * 查询当前用户的账号列表
 * GET /api/accounts/list
 *
 * 「当前」标记按本次请求的入口计算：同一个账号在不同公网 IP 入口下
 * 是否显示为当前账号是独立的。
 */

import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { listAccounts } from '../../utils/accountStore'
import { toAccountView } from '../../utils/accountMask'
import { activeAccountIdForIngress, findAccountBindings } from '../../utils/accountBindings'
import { ingressKeyOf, resolveIngress } from '../../utils/networkAddresses'

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse('UNAUTHORIZED', '请先登录')
    }

    const ingress = await resolveIngress(event)
    const ingressKey = ingressKeyOf(ingress.publicIp)
    const activeId = activeAccountIdForIngress(ingressKey)
    const accounts = listAccounts(currentUser.username).map(record => {
      const bindings = findAccountBindings(record.id)
      // 优先暴露「占用了其他入口」的那条：前端据此置灰并提示去原入口换账号。
      // 只在本入口有绑定时不算冲突（同一入口内当前账号与收藏夹账号可以相同）。
      const binding = bindings.find(item => item.ingressKey !== ingressKey) ?? bindings[0]
      return {
        ...record,
        isActive: Boolean(activeId) && record.id === activeId,
        // 未绑定 / 未识别入口（default）时留空
        boundIngress: binding && binding.ingressKey !== 'default' ? binding.ingressKey : '',
        boundRole: binding?.role,
      }
    })

    return createSuccessResponse({
      accounts: accounts.map(record => {
        const view = toAccountView(record)
        return record.boundIngress
          ? { ...view, boundIngress: record.boundIngress, boundRole: record.boundRole }
          : view
      }),
      total: accounts.length,
      ingress,
    })
  } catch (error) {
    console.error('[Accounts] 查询账号列表失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '查询账号列表失败')
  }
})
