/**
 * 获取当前用户信息API接口
 *
 * GET /api/auth/me
 */

import { setHeader } from 'h3'
import { getSessionIdFromEvent, refreshSession } from '../../utils/session'
import { defineApiHandler } from '../../utils/apiHandler'

export default defineApiHandler('获取当前用户', (event, user) => {
  // 登录态随时可能变化，任何缓存（含浏览器启发式缓存 / 预渲染）都可能让页面误判为未登录
  setHeader(event, 'cache-control', 'no-store')

  // 刷新会话过期时间（滑动过期，同时续浏览器 Cookie）
  const sessionId = getSessionIdFromEvent(event)
  if (sessionId) {
    refreshSession(sessionId, event)
  }

  return {
    success: true,
    user,
  }
})
