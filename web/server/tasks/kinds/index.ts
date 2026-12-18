/**
 * 任务种类注册表
 *
 * 新增一类任务只改这里 + 新增一个 definition 文件，路由与引擎不动。
 */

import { TaskRegistry } from '../engine/registry'
import { TaskService } from '../engine/service'
import { setCollectionBlockListener } from '../collection-engine-service'
import { priceDefinition } from './price'
import { stockDefinition } from './stock'
import { tabDefinition } from './tab'
import { timedOrderDefinition } from './timed-order'
import { renewService } from './renew-service'
import type {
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

/**
 * 收藏夹熔断 → 任务标记
 *
 * 服务层不认识任务，只回传「哪个货号、哪些订阅者」。这里遍历所有任务种类，
 * 调用各自定义的 onCollectionBlocked 钩子，由任务自己把标记写进 state.collection。
 * 新增接入收藏夹通道的任务只需实现该钩子，不必改这个组合根。
 */
setCollectionBlockListener((event, subscriberIds) => {
  for (const taskId of subscriberIds) {
    for (const service of taskServices as Array<TaskService<unknown>>) {
      const hook = service.definition.onCollectionBlocked
      if (!hook) continue
      const record = service.registry.getLive(taskId)
      if (!record) continue
      hook(record, event)
      service.registry.touch(record)
    }
  }
})
