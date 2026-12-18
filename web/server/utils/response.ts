/**
 * Server API 响应工具函数
 *
 * 响应结构来自共享契约层，服务端与前端共用 `ApiResponse`。
 */

import type { ApiResponse } from '@core/contract'

export type { ApiResponse } from '@core/contract'

/**
 * 创建成功响应
 */
export const createSuccessResponse = <T>(data: T): ApiResponse<T> => {
  return {
    success: true,
    data,
  }
}

/**
 * 创建错误响应
 */
export const createErrorResponse = (code: string, message: string): ApiResponse<never> => {
  return {
    success: false,
    error: {
      code,
      message,
    },
  }
}

/**
 * 错误码枚举
 */
export const ErrorCode = {
  // 参数错误
  INVALID_PARAMS: 'INVALID_PARAMS',
  MISSING_CONFIG: 'MISSING_CONFIG',

  // 认证 / 权限
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',

  // 业务错误
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  NOT_FOUND: 'NOT_FOUND',
  PLATFORM_NOT_SUPPORTED: 'PLATFORM_NOT_SUPPORTED',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  DUPLICATE: 'DUPLICATE',

  // 系统错误
  NETWORK_ERROR: 'NETWORK_ERROR',
  API_ERROR: 'API_ERROR',
  UNKNOWN_ERROR: 'UNKNOWN_ERROR',
} as const
