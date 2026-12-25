/**
 * 出口参数透传中间件
 *
 * 不写 cookie：`?egress=proxy-1` 只属于当前标签页的地址栏。
 * 站内跳转时如果当前地址带 egress 参数，自动把它带到目标路由，
 * 这样接口请求的 Referer 与后续页面地址都能沿用同一个出口。
 */
export default defineNuxtRouteMiddleware((to, from) => {
  if (import.meta.server) return

  const target = to.query.egress
  if (typeof target === 'string' && target.trim()) return

  const inherited = from && typeof from.query.egress === 'string' ? from.query.egress : ''
  if (!inherited) return
  // 登录页 redirect 已带完整目标地址，不再额外附加
  if (to.path === '/login') return

  return navigateTo(
    { path: to.path, query: { ...to.query, egress: inherited }, hash: to.hash },
    { replace: true }
  )
})
