/**
 * 店铺详情 API
 * GET /api/shops/:supplyId?page=1&pageSize=30
 *
 * 一手需要两个端点：get_supply_main_info（店铺资料）+ supplier_detail_by_supplier_id（商品列表），
 * core 层一次编排返回。匿名可用（未配置登录态时价格为游客参考价），不强制登录。
 *
 * 同时带回当前用户对该店铺的评分记录，页面可直接展示/修改星级。
 */

import { getQuery } from 'h3'
import { getShopDetail } from '@core'
import type { StockCheckError } from '@core'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { resolveAdapterConfigForRequest } from '../../utils/adapterConfig'
import { getShopBySupplyId } from '../../utils/shopStore'

/** 供应商标识只允许数字/字母，长度设上限，避免把异常字符串透传给一手 */
const SUPPLY_ID_PATTERN = /^[0-9A-Za-z_-]{1,40}$/

/** 单页商品数：一手该端点默认 30，允许 1~60 */
const resolvePageSize = (raw: unknown): number => {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return 30
  return Math.min(60, Math.max(1, Math.floor(parsed)))
}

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
    const pageSize = resolvePageSize(query.pageSize)

    const resolved = await resolveAdapterConfigForRequest(currentUser.username, event)
    if (!resolved.hasCredential) {
      return createErrorResponse(
        ErrorCode.AUTH_REQUIRED,
        '一手店铺接口需要登录态，请先在账号管理选择带登录态的账号'
      )
    }
    const { config } = resolved
    const detail = await getShopDetail(
      { platform: 'yishou', supplyId, page, pageSize },
      { adapterConfig: config }
    )

    const shop = getShopBySupplyId(currentUser.username, supplyId)

    return createSuccessResponse({
      detail,
      rating: shop?.rating ?? 0,
      shop: shop
        ? {
            ...shop,
            createdAt: shop.createdAt.toISOString(),
            updatedAt: shop.updatedAt.toISOString(),
          }
        : null,
    })
  } catch (error: unknown) {
    console.error('店铺详情查询失败:', error)

    if (error && typeof error === 'object' && 'type' in error) {
      const stockError = error as StockCheckError
      return createErrorResponse(stockError.type, stockError.message)
    }

    const errorMessage = error instanceof Error ? error.message : '未知错误'
    return createErrorResponse(ErrorCode.UNKNOWN_ERROR, errorMessage)
  }
})
