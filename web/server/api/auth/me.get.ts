/**
 * 获取当前用户信息API接口
 * 
 * GET /api/auth/me
 */

import { defineEventHandler, createError, setHeader } from 'h3'
import { getCurrentUser, getSessionIdFromEvent, refreshSession } from '../../utils/session'

export default defineEventHandler(async (event) => {
  // 登录态随时可能变化，任何缓存（含浏览器启发式缓存 / 预渲染）都可能让页面误判为未登录
  setHeader(event, 'cache-control', 'no-store')

  // 获取当前用户
  const user = getCurrentUser(event)

  if (!user) {
    throw createError({
      statusCode: 401,
      message: '未授权，请先登录',
    })
  }

  // 刷新会话过期时间（滑动过期）
  const sessionId = getSessionIdFromEvent(event)
  if (sessionId) {
    refreshSession(sessionId)
  }

  return {
    success: true,
    user,
  }
})
