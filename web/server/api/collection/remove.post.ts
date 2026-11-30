/**
 * 从一手收藏夹移除商品
 * POST /api/collection/remove
 *
 * - 不传 accountId：对「当前账号」操作；
 * - 传 accountId：临时对该账号操作（收藏夹页面查看指定账号时的删除），不改变当前账号。
 * 两种情况都校验账号归属，避免越权使用他人凭据。
 * 一手 del 接口按 goods_no + collect_id 定位收藏条目，两者缺一不可；
 * goods_id 抓包里也带了，有就一并传，尽量与真机一致。
 */

import { removeProductFromCollection } from '@core'
import type { StockCheckError } from '@core'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import {
  resolveAdapterConfigForRequest,
  resolveAdapterConfigForAccount,
  type ResolvedAdapterConfig,
} from '../../utils/adapterConfig'
import { getAccount } from '../../utils/accountStore'

interface RemoveCollectionBody {
  productNo?: string
  productId?: string
  collectId?: string
  accountId?: string
}

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')
    }

    const body = await readBody<RemoveCollectionBody>(event)
    const productNo = typeof body?.productNo === 'string' ? body.productNo.trim() : ''
    const productId = typeof body?.productId === 'string' ? body.productId.trim() : ''
    const collectId = typeof body?.collectId === 'string' ? body.collectId.trim() : ''
    const accountId = typeof body?.accountId === 'string' ? body.accountId.trim() : ''
    if (!productNo) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, '缺少商品货号，无法取消收藏')
    }
    if (!collectId) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, '缺少收藏 ID，无法取消收藏')
    }

    // 默认对当前账号操作；带 accountId 时临时对指定账号操作（与查询接口同一套越权校验）
    let resolved: ResolvedAdapterConfig
    if (accountId) {
      const target = getAccount(accountId)
      if (!target || target.userId !== currentUser.username) {
        return createErrorResponse(ErrorCode.INVALID_PARAMS, '账号不存在或无权操作该账号的收藏夹')
      }
      if (!target.requestProfile) {
        return createErrorResponse(ErrorCode.AUTH_REQUIRED, '该账号没有抓包请求信息，无法取消收藏')
      }
      resolved = resolveAdapterConfigForAccount(target)
    } else {
      resolved = await resolveAdapterConfigForRequest(currentUser.username, event)
    }

    if (!resolved.hasCredential) {
      return createErrorResponse(
        ErrorCode.AUTH_REQUIRED,
        accountId
          ? '该账号的抓包缺少 uid/token，无法取消收藏'
          : '当前账号没有登录态，请先在账号管理选择账号'
      )
    }

    await removeProductFromCollection(
      { platform: 'yishou', productNo, productId: productId || undefined, collectId },
      { adapterConfig: resolved.config }
    )

    return createSuccessResponse({ ok: true })
  } catch (error: unknown) {
    console.error('取消收藏失败:', error)

    if (error && typeof error === 'object' && 'type' in error) {
      const stockError = error as StockCheckError
      return createErrorResponse(stockError.type, stockError.message)
    }

    return createErrorResponse(
      ErrorCode.UNKNOWN_ERROR,
      error instanceof Error ? error.message : '未知错误'
    )
  }
})
