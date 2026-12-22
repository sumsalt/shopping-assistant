/**
 * 查询 Tab 监控任务累计记录的商品 API
 * GET /api/tab-monitor/seen?taskId=xxx&offset=0&limit=50&sort=recent|discount|priceAsc|priceDesc
 *     &market=市场名&q=关键词&shop=supplyId&rating=1-5|unrated&category=分类名|__none__
 *
 * 支持四种排序：最近发现（默认）/ 折扣优先 / 价格升序 / 价格降序，
 * 并支持按市场、店铺、店铺评分、店铺分类筛选与关键词搜索。
 * 查询逻辑全部在 `tasks/tab-seen-page.ts`（可单测）；这里只做 HTTP 编解码。
 */

import { getQuery } from 'h3'
import { createSuccessResponse } from '../../utils/response'
import { defineApiHandler } from '../../utils/apiHandler'
import { queryTabSeen } from '../../tasks/tab-seen-query'

export default defineApiHandler('查询 Tab 累计商品', (event, user) => {
  const query = getQuery(event)
  return createSuccessResponse(
    queryTabSeen(user.username, {
      taskId: String(query.taskId || ''),
      offset: Number(query.offset),
      limit: Number(query.limit),
      sort: String(query.sort || ''),
      market: String(query.market || ''),
      q: String(query.q || ''),
      shop: String(query.shop || ''),
      rating: String(query.rating || ''),
      category: String(query.category || ''),
    })
  )
})
