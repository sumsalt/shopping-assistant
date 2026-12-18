/**
 * 按供应商标识查询当前用户的店铺评分（详情页回显用）
 * GET /api/shops/rating?supplyId=xxx
 */

import { getQuery } from 'h3'
import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { getShopBySupplyId } from '../../utils/shopStore'
import { defineApiHandler } from '../../utils/apiHandler'

export default defineApiHandler('查询店铺评分', async (event, user) => {
  const query = getQuery(event)
  const supplyId = typeof query.supplyId === 'string' ? query.supplyId.trim() : ''
  if (!supplyId) {
    return createErrorResponse('INVALID_PARAMS', '缺少供应商标识')
  }

  const shop = getShopBySupplyId(user.username, supplyId)
  return createSuccessResponse({
    rating: shop?.rating ?? 0,
    shop: shop
      ? {
          ...shop,
          createdAt: shop.createdAt.toISOString(),
          updatedAt: shop.updatedAt.toISOString(),
        }
      : null,
  })
})
