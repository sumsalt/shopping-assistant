/**
 * 店铺商品列表 API（分页）
 * GET /api/shops/:supplyId/goods?page=2&pageSize=30
 *
 * 详情页「加载更多」只拉商品列表，不重复请求店铺资料。
 */

import { getQuery } from 'h3'
import { getShopGoods } from '@core'
import type { StockCheckError } from '@core'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../../utils/response'
import { getCurrentUser } from '../../../utils/session'
import { resolveAdapterConfigForRequest } from '../../../utils/adapterConfig'

const SUPPLY_ID_PATTERN = /^[0-9A-Za-z_-]{1,40}$/

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')
    }

    const supplyId = String(getRouterParam(event, 'supplyId') ?? '').trim()
    if (!SUPPLY_ID_PATTERN.test(supplyId)) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, '供应商标识不合法')
    }

    const query = getQuery(event)
    const page = Math.max(1, Math.floor(Number(query.page)) || 1)
    const parsedSize = Number(query.pageSize)
    const pageSize = Number.isFinite(parsedSize)
      ? Math.min(60, Math.max(1, Math.floor(parsedSize)))
      : 30

    const resolved = await resolveAdapterConfigForRequest(currentUser.username, event)
    if (!resolved.hasCredential) {
      return createErrorResponse(
        ErrorCode.AUTH_REQUIRED,
        '一手店铺接口需要登录态，请先在账号管理选择带登录态的账号'
      )
    }
    const { config } = resolved
    const result = await getShopGoods(
      { platform: 'yishou', supplyId, page, pageSize },
      { adapterConfig: config }
    )

    return createSuccessResponse(result)
  } catch (error: unknown) {
    console.error('店铺商品查询失败:', error)

    if (error && typeof error === 'object' && 'type' in error) {
      const stockError = error as StockCheckError
      return createErrorResponse(stockError.type, stockError.message)
    }

    const errorMessage = error instanceof Error ? error.message : '未知错误'
    return createErrorResponse(ErrorCode.UNKNOWN_ERROR, errorMessage)
  }
})
