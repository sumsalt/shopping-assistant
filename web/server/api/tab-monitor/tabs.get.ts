/**
 * 活动模板分类 Tab 列表 API
 * GET /api/tab-monitor/tabs?templateId=125386
 *
 * 用于创建 Tab 监控前选 Tab：先选活动模板，再从该活动页实时拉取 tabList。
 * 匿名也能拉到列表，因此不强制登录态；有登录态时带上当前账号参数。
 */

import { getQuery } from 'h3'
import { getTemplateTabList } from '@core'
import type { StockCheckError } from '@core'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../../utils/response'
import { resolveAdapterConfigForRequest } from '../../utils/adapterConfig'
import { defineApiHandler } from '../../utils/apiHandler'

/** 模板 ID 只允许数字，长度设上限，避免把异常字符串透传给一手 */
const TEMPLATE_ID_PATTERN = /^\d{1,12}$/

export default defineApiHandler('查询活动模板 Tab 列表', async (event, user) => {
  const query = getQuery(event)
  const templateId = String(query.templateId ?? '').trim()
  if (templateId && !TEMPLATE_ID_PATTERN.test(templateId)) {
    return createErrorResponse(ErrorCode.INVALID_PARAMS, '活动模板 ID 不合法')
  }

  const resolved = await resolveAdapterConfigForRequest(user.username, event)
  const result = await getTemplateTabList(
    { platform: 'yishou', ...(templateId ? { templateId } : {}) },
    { adapterConfig: resolved.config }
  )

  return createSuccessResponse({
    ...result,
    hasCredential: resolved.hasCredential,
    account: resolved.account
      ? { id: resolved.account.id, phone: resolved.account.phone, title: resolved.account.title }
      : null,
  })
}, {
  onError: (error: unknown) => {
    console.error('活动模板 Tab 列表查询失败:', error)

    if (error && typeof error === 'object' && 'type' in error) {
      const stockError = error as StockCheckError
      return createErrorResponse(stockError.type, stockError.message)
    }

    const errorMessage = error instanceof Error ? error.message : '未知错误'
    return createErrorResponse(ErrorCode.UNKNOWN_ERROR, errorMessage)
  },
})
