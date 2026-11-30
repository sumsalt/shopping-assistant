/**
 * 优惠券档位列表 API
 * GET /api/tab-monitor/coupons?templateId=120509
 *
 * 用于创建优惠券监控前选券：一手券 ID 每天随活动变化，页面不再写死。
 * 匿名也能拉到列表（价格/库存无关），因此不强制登录态；
 * 有登录态时带上当前账号参数，数据更完整。
 */

import { getQuery } from 'h3'
import { getCouponList } from '@core'
import type { StockCheckError } from '@core'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { resolveAdapterConfigForRequest } from '../../utils/adapterConfig'

/** 模板 ID 只允许数字，长度设上限，避免把异常字符串透传给一手 */
const TEMPLATE_ID_PATTERN = /^\d{1,12}$/

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')
    }

    const query = getQuery(event)
    const templateId = String(query.templateId ?? '').trim()
    if (templateId && !TEMPLATE_ID_PATTERN.test(templateId)) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, '活动模板 ID 不合法')
    }

    const resolved = await resolveAdapterConfigForRequest(currentUser.username, event)
    const result = await getCouponList(
      { platform: 'yishou', ...(templateId ? { templateId } : {}) },
      { adapterConfig: resolved.config }
    )

    return createSuccessResponse({
      ...result,
      // 前端据此提示「未登录也能选券，但价格需要登录态」
      hasCredential: resolved.hasCredential,
      account: resolved.account
        ? { id: resolved.account.id, phone: resolved.account.phone, title: resolved.account.title }
        : null,
    })
  } catch (error: unknown) {
    console.error('优惠券列表查询失败:', error)

    if (error && typeof error === 'object' && 'type' in error) {
      const stockError = error as StockCheckError
      return createErrorResponse(stockError.type, stockError.message)
    }

    const errorMessage = error instanceof Error ? error.message : '未知错误'
    return createErrorResponse(ErrorCode.UNKNOWN_ERROR, errorMessage)
  }
})
