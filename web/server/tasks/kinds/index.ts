/**
 * 任务种类注册表
 *
 * 新增一类任务只改这里 + 新增一个 definition 文件，路由与引擎不动。
 */

import { TaskRegistry } from '../engine/registry'
import { TaskService } from '../engine/service'
import { setCollectionBlockListener, type CollectionBlockEvent } from '../collection-engine-service'
import { priceDefinition } from './price'
import { stockDefinition } from './stock'
import { tabDefinition } from './tab'
import { timedOrderDefinition } from './timed-order'
import { renewService } from './renew-service'
import type {
  CollectionCustody,
  PriceTaskState,
  StockTaskState,
  TabTaskState,
  TimedOrderTaskState,
} from './state'

export { renewService } from './renew-service'

export const priceRegistry = new TaskRegistry<PriceTaskState>('price')
export const priceService = new TaskService(priceDefinition, priceRegistry)

export const stockRegistry = new TaskRegistry<StockTaskState>('stock')
export const stockService = new TaskService(stockDefinition, stockRegistry)

export const tabRegistry = new TaskRegistry<TabTaskState>('tab')
export const tabService = new TaskService(tabDefinition, tabRegistry)

export const timedOrderRegistry = new TaskRegistry<TimedOrderTaskState>('timed-order')
export const timedOrderService = new TaskService(timedOrderDefinition, timedOrderRegistry)

/** 已迁移到新引擎的任务类型；restore 插件按这个数组恢复 */
export const taskServices = [
  stockService,
  priceService,
  tabService,
  renewService,
  timedOrderService,
]

/** 把熔断状态写进（或清除出）任务的收藏夹托管信息 */
const applyBlockedToCustody = (custody: CollectionCustody | undefined, event: CollectionBlockEvent): boolean => {
  if (!custody || custody.productNo !== event.productNo) return false
  if (event.blocked) {
    custody.blocked = {
      at: event.blockedAt,
      attempts: event.attempts,
      message: event.message,
    }
  } else {
    delete custody.blocked
  }
  return true
}

/**
 * 收藏夹熔断 → 任务标记
 *
 * 服务层不认识任务，只回传「哪个货号、哪些订阅者」。这里负责把提示落到任务 state，
 * 任务卡片读 state.collection.blocked 展示 notice，用户据此去 App 取消收藏后重建。
 */
setCollectionBlockListener((event, subscriberIds) => {
  for (const taskId of subscriberIds) {
    const price = priceRegistry.getLive(taskId)
    if (price) {
      if (applyBlockedToCustody(price.state.collection, event)) priceRegistry.touch(price)
      continue
    }
    const stock = stockRegistry.getLive(taskId)
    if (stock && applyBlockedToCustody(stock.state.collection, event)) {
      stockRegistry.touch(stock)
    }
  }
})
