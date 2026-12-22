/**
 * Tab 累计商品查询入口（服务层）
 *
 * 校验任务所有权、读取黑名单后交给纯构建函数 `tab-seen-page.ts`。
 */

import { tabService } from './kinds'
import { buildTabSeenPage, type TabSeenPage, type TabSeenQuery } from './tab-seen-page'
import { TaskApiError } from './engine/types'
import { ErrorCode } from '../utils/response'
import { listBlacklistedSupplyIds, listShops } from '../utils/shopStore'

export type { TabSeenPage, TabSeenQuery, TabSeenViewItem } from './tab-seen-page'

/** 路由入口：校验任务所有权后返回累计商品分页视图 */
export const queryTabSeen = (
  username: string,
  rawQuery: TabSeenQuery & { taskId?: string }
): TabSeenPage & { taskId: string; tabName: string } => {
  const taskId = String(rawQuery.taskId || '').trim()
  if (!taskId) {
    throw new TaskApiError(ErrorCode.INVALID_PARAMS, '任务 ID 不能为空')
  }

  // 运行中的任务在内存里；重启后由 restoreAll 从数据库装回 registry
  const record = tabService.requireOwned(username, taskId, '查看')
  const page = buildTabSeenPage(
    record.state,
    record.createdAt,
    listBlacklistedSupplyIds(username),
    rawQuery,
    listShops(username)
  )

  return {
    taskId,
    tabName: record.state.tab.name,
    ...page,
  }
}
