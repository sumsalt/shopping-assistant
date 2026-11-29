/**
 * 全局页面认证中间件
 *
 * 检查用户登录状态，未登录时重定向到登录页
 *
 * 注意：此中间件同时在服务端和客户端执行
 * - 服务端：通过 Cookie 验证会话
 * - 客户端：服务端判定未登录时会强制复查一次再决定是否跳登录
 *   （iOS Chrome 冷启动时首个请求可能还没带上 session cookie，服务端会误判）
 */

export default defineNuxtRouteMiddleware(async (to) => {
  // 登录页不需要认证
  if (to.path === '/login') {
    return
  }

  const { user, checkAuth } = useAuth()

  // 服务端渲染时，通过 API 检查登录状态
  if (import.meta.server) {
    await checkAuth()

    if (!user.value) {
      return navigateTo({
        path: '/login',
        query: {
          redirect: to.fullPath,
        },
      })
    }
    return
  }

  // 客户端水合 / 客户端导航
  if (import.meta.client) {
    // 关键：服务端判定「未登录」时不要直接跳登录页。
    // iOS Chrome 冷启动、从后台恢复或恢复标签页时，首个请求可能还没带上 session cookie，
    // 服务端因此误判为未登录（现象：停在登录页，手动回首页又不用重新登录）。
    // 这里强制复查一次，只有复查也拿不到用户才真的跳登录。
    if (!user.value) {
      await checkAuth(true)
    }

    if (!user.value) {
      return navigateTo({
        path: '/login',
        query: {
          redirect: to.fullPath,
        },
      })
    }
  }
})
