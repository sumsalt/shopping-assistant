/**
 * API 通用响应契约
 *
 * 服务端 `createSuccessResponse` / `createErrorResponse` 与前端 `$fetch` 共用这一份结构。
 */
export interface ApiError {
  code: string
  message: string
}

export interface ApiResponse<T = unknown> {
  success: boolean
  data?: T
  error?: ApiError
}
