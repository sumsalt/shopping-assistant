/**
 * 创建订单续期任务（专用路由）
 *
 * 与通用 createTaskHandler 的差别：用户要「选账号」，而通用逻辑固定取当前激活账号。
 * 账号归属校验与 adapterConfig 解析都在 createRenewTaskForAccount 内做，
 * 前端只传 accountId + duration，不回传任何登录态。
 */
import { readBody } from 'h3'
import { createErrorResponse, createSuccessResponse, ErrorCode } from '../../utils/response'
import { createRenewTaskForAccount } from '../../tasks/auto-renew'
import { renewDefinition } from '../../tasks/kinds/renew'
import { TaskApiError } from '../../tasks/engine/types'
import { defineApiHandler } from '../../utils/apiHandler'

export default defineApiHandler('创建订单续期任务', async (event, user) => {
  const body = await readBody(event)
  const record = await createRenewTaskForAccount({
    username: user.username,
    email: user.email,
    accountId: String(body?.accountId ?? '').trim(),
    duration: body?.config?.duration === undefined ? undefined : Number(body.config.duration),
    source: 'manual',
  })

  return createSuccessResponse({
    taskId: record.id,
    task: renewDefinition.project(record, { full: true }),
    message: '订单续期任务已启动',
  })
}, {
  onError: (error) => {
    if (error instanceof TaskApiError) {
      return createErrorResponse(error.code, error.message)
    }
    console.error('创建订单续期任务失败:', error)
    return createErrorResponse(
      ErrorCode.UNKNOWN_ERROR,
      error instanceof Error ? error.message : '未知错误'
    )
  },
})
