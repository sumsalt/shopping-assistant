/**
 * API 路由统一处理器
 *
 * 收敛所有接口重复的样板：
 * - 登录态校验（中间件之外再做一次类型收窄，handler 里直接拿到 user）
 * - TaskApiError → 标准错误响应
 * - 未知异常统一记录日志并返回 UNKNOWN_ERROR
 *
 * 路由只保留：读参 → 调 service → createSuccessResponse。
 */

import { defineEventHandler, type H3Event } from 'h3'
import { ErrorCode, createErrorResponse, type ApiResponse } from './response'
import { getCurrentUser } from './session'
import { TaskApiError } from '../tasks/engine/types'
import type { User } from '../types/auth'

export interface ApiHandlerOptions {
  /** 是否需要登录态，默认 true；仅登录 / 健康检查等公开接口传 false */
  auth?: boolean
  /** 自定义错误映射；返回非 undefined 时覆盖默认错误响应 */
  onError?: (error: unknown) => ApiResponse<never> | undefined
}

export type ApiHandler<T = unknown> = (event: H3Event, user: User) => T | Promise<T>

export const defineApiHandler = <T>(
  label: string,
  handler: ApiHandler<T>,
  options: ApiHandlerOptions = {}
) =>
  defineEventHandler(async (event: H3Event) => {
    try {
      let user: User = { username: '', email: '' }
      if (options.auth !== false) {
        const current = getCurrentUser(event)
        if (!current) {
          return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')
        }
        user = current
      }
      return await handler(event, user)
    } catch (error) {
      if (error instanceof TaskApiError) {
        return createErrorResponse(error.code, error.message)
      }
      const custom = options.onError?.(error)
      if (custom !== undefined) {
        return custom
      }
      console.error(`[API] ${label}失败:`, error)
      return createErrorResponse(
        ErrorCode.UNKNOWN_ERROR,
        error instanceof Error ? error.message : '未知错误'
      )
    }
  })
