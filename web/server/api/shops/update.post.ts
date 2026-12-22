/**
 * 更新店铺评分
 * POST /api/shops/update
 */

import { readBody } from 'h3'
import { createSuccessResponse, createErrorResponse } from '../../utils/response'
import { getShop, updateShop } from '../../utils/shopStore'
import { parseShopInput } from '../../utils/shopValidate'
import { defineApiHandler } from '../../utils/apiHandler'

export default defineApiHandler('修改店铺评分', async (event, user) => {
  const body = await readBody(event)
  const id = body && typeof body.id === 'string' ? body.id : ''
  if (!id) {
    return createErrorResponse('INVALID_PARAMS', '缺少店铺 ID')
  }

  const existing = getShop(id)
  if (!existing) {
    return createErrorResponse('NOT_FOUND', '店铺不存在')
  }
  if (existing.userId !== user.username) {
    return createErrorResponse('FORBIDDEN', '无权修改此店铺')
  }

  const parsed = parseShopInput(body)
  if (!parsed.ok) {
    return createErrorResponse('INVALID_PARAMS', parsed.error)
  }

  const shop = updateShop(id, {
    ...parsed.value,
    // 未传分类时保留原值，兼容旧客户端
    category: parsed.value.category ?? existing.category,
  })
  if (!shop) {
    return createErrorResponse('UNKNOWN_ERROR', '保存失败，请稍后重试')
  }

  return createSuccessResponse({
    shop: {
      ...shop,
      createdAt: shop.createdAt.toISOString(),
      updatedAt: shop.updatedAt.toISOString(),
    },
  })
}, {
  onError: (error) => {
    console.error('[Shops] 更新店铺失败:', error)
    return createErrorResponse('UNKNOWN_ERROR', '更新店铺失败')
  },
})
