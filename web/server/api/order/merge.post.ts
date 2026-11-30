/**
 * 合并待支付订单
 * POST /api/order/merge
 *
 * 选中多笔待支付订单，逐个「重新编辑」把商品退回购物车，再一次性结算 + 建单，
 * 生成一笔新订单统一支付。原订单会被关闭，商品并入新订单。
 *
 * 注意：edit 是写操作、不可回滚，服务端串行执行；失败时按 stage 返回，
 * 并把已关闭的原订单号（editedSns）回传，供前端提示用户清理残留购物车。
 */

import { getMergeAdapter, mergeOrders } from '@core'
import { createErrorResponse, createSuccessResponse, ErrorCode } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { resolveAdapterConfigForRequest } from '../../utils/adapterConfig'
import { ensureRenewAfterManualOrder, type RenewEnsureAction } from '../../tasks/auto-renew'

/** 一次最多可合并的订单数（与编排层校验保持一致） */
const MAX_MERGE_ORDERS = 20

export default defineEventHandler(async (event) => {
  try {
    const currentUser = getCurrentUser(event)
    if (!currentUser) {
      return createErrorResponse('UNAUTHORIZED', '请先登录')
    }

    // 合并链路必须带一手登录态
    const { config: adapterConfig, account, hasCredential } =
      await resolveAdapterConfigForRequest(currentUser.username, event)

    if (!hasCredential) {
      return createErrorResponse(
        ErrorCode.AUTH_REQUIRED,
        '合并订单需要一手登录态，请先在账号管理中选择带登录态的账号'
      )
    }

    const body = await readBody(event)
    const orderSns = Array.isArray(body?.orderSns)
      ? body.orderSns.map((item: unknown) => String(item ?? '').trim()).filter(Boolean)
      : []

    if (orderSns.length < 2) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, '请至少选择两笔待支付订单')
    }
    if (orderSns.length > MAX_MERGE_ORDERS) {
      return createErrorResponse(ErrorCode.INVALID_PARAMS, `一次最多合并 ${MAX_MERGE_ORDERS} 笔订单`)
    }

    const payTool = body?.payTool === '1' || body?.payTool === '4' ? body.payTool : '4'
    const addressId = typeof body?.addressId === 'string' && body.addressId.trim()
      ? body.addressId.trim()
      : undefined

    const adapter = getMergeAdapter('yishou', adapterConfig)
    if (!adapter) {
      return createErrorResponse(ErrorCode.PLATFORM_NOT_SUPPORTED, '当前平台不支持合并订单')
    }

    const result = await mergeOrders(adapter, {
      orderSns,
      payTool,
      ...(addressId ? { addressId } : {}),
    })

    // 合并建单成功后，确保该账号有 12 小时续期任务（与手动/自动下单一致）
    let renewAction: RenewEnsureAction = 'skipped'
    if (result.success && result.orderSn) {
      renewAction = await ensureRenewAfterManualOrder({
        userId: currentUser.username,
        email: currentUser.email,
        accountId: account?.id ?? null,
      })
    }

    return createSuccessResponse({ ...result, renewAction })
  } catch (error: unknown) {
    console.error('合并订单失败:', error)
    const message = error instanceof Error ? error.message : '未知错误'
    return createErrorResponse(ErrorCode.API_ERROR, message)
  }
})
