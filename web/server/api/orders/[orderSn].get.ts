/**
 * 订单详情 API
 * GET /api/orders/:orderSn
 *
 * 与订单列表同一套账号口径：
 *   - 不传 accountId：查当前使用账号的订单
 *   - 传 accountId：临时查该账号的订单，不改变当前使用账号
 *
 * 返回比列表多：收货地址、优惠明细、运费拆分（预付 / 实付 / 实际 / 多退）、
 * 包裹与运单号（发货后才有）。必须登录态，没有匿名降级。
 */

import { getOrderDetail } from '@core'
import type { StockCheckError } from '@core'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import {
  resolveAdapterConfigForRequest,
  resolveAdapterConfigForAccount,
  type ResolvedAdapterConfig,
} from '../../utils/adapterConfig'
import { getAccount } from '../../utils/accountStore'

/** 订单号只允许数字/字母/下划线/短横线，长度设上限，避免把异常字符串透传给一手 */
const ORDER_SN_PATTERN = /^[0-9A-Za-z_-]{1,40}$/

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')
    }

    const orderSn = String(getRouterParam(event, 'orderSn') ?? '').trim()
    if (!ORDER_SN_PATTERN.test(orderSn)) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, '订单号不合法')
    }

    const query = getQuery(event)
    /** 指定账号 ID：临时查看该账号的订单，不改变「当前账号」 */
    const accountId = typeof query.accountId === 'string' ? query.accountId.trim() : ''

    let resolved: ResolvedAdapterConfig
    if (accountId) {
      const target = getAccount(accountId)
      // 只允许查看自己名下的账号，避免越权使用他人抓包凭据
      if (!target || target.userId !== currentUser.username) {
        return createErrorResponse(ErrorCode.INVALID_PARAMS, '账号不存在或无权查看该账号的订单')
      }
      if (!target.requestProfile) {
        return createErrorResponse(ErrorCode.AUTH_REQUIRED, '该账号没有抓包请求信息，无法查看订单')
      }
      resolved = resolveAdapterConfigForAccount(target)
    } else {
      resolved = await resolveAdapterConfigForRequest(currentUser.username, event)
    }

    if (!resolved.hasCredential) {
      return createErrorResponse(
        ErrorCode.AUTH_REQUIRED,
        accountId
          ? '该账号的抓包缺少 uid/token，无法查看订单'
          : '当前账号没有登录态，请先在账号管理选择账号'
      )
    }

    const detail = await getOrderDetail(
      { platform: 'yishou', orderSn },
      { adapterConfig: resolved.config }
    )

    return createSuccessResponse({
      ...detail,
      // 带上本次使用的账号摘要，供页面标明正在查看谁的订单
      account: resolved.account
        ? { id: resolved.account.id, phone: resolved.account.phone, title: resolved.account.title }
        : null,
    })
  } catch (error: unknown) {
    console.error('订单详情查询失败:', error)

    if (error && typeof error === 'object' && 'type' in error) {
      const stockError = error as StockCheckError
      return createErrorResponse(stockError.type, stockError.message)
    }

    const errorMessage = error instanceof Error ? error.message : '未知错误'
    return createErrorResponse(ErrorCode.UNKNOWN_ERROR, errorMessage)
  }
})
