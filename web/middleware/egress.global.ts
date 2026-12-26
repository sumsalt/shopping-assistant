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

  // 注意不能用 replace：中间件在路由提交前执行，replace 会直接把「当前页面」这条
  // 历史记录盖成目标页（历史里没有上一页，返回就落到空白页）。这里按正常 push
  // 语义追加一条带 egress 的目标记录，返回时才能回到来时的页面。
  return navigateTo({ path: to.path, query: { ...to.query, egress: inherited }, hash: to.hash })
})
