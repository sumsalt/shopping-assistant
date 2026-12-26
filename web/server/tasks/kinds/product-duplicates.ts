/**
 * 价格 / 到货监控的商品查重
 *
 * 同入口同商品不允许重复创建；不同入口允许创建同一商品，
 * 由前端根据查重结果弹出二次确认。查重只统计运行中任务。
 */

import type { TaskDuplicateBrief, TaskDuplicateCheckPayload } from '@core/contract'
import type { TaskRecordBase } from '../engine/types'
import { entryKeyOfTask, entryLabelOf, type EntryLookup } from '../../utils/taskEntry'

export interface ProductRefInput {
  productId?: unknown
  productNo?: unknown
}

/**
 * 商品查重键
 *
 * 一手重新上架会换 productId（goods_id）但货号 productNo（goods_no）不变；
 * 按货号去重，避免同一商品重新上架后重复创建任务。无货号的历史记录退回 productId。
 * 命名空间前缀防止某商品的货号恰好等于另一商品的 ID 时误合并。
 */
export const productDedupeKey = (product?: ProductRefInput): string => {
  const no = String(product?.productNo ?? '').trim()
  return no ? `no:${no}` : `id:${String(product?.productId ?? '').trim()}`
}

export interface FindProductDuplicatesInput<S> {
  product: ProductRefInput
  userId: string
  /** 当前请求入口 key */
  entryKey: string
  all: TaskRecordBase<S>[]
}

export const findProductDuplicates = <S>({
  product,
  userId,
  entryKey,
  all,
}: FindProductDuplicatesInput<S>): TaskDuplicateCheckPayload => {
  const key = productDedupeKey(product)
  const lookup: EntryLookup = {}
  const sameEntry: TaskDuplicateBrief[] = []
  const otherEntry: TaskDuplicateBrief[] = []

  for (const item of all) {
    if (item.userId !== userId || item.status !== 'running') continue
    const state = (item.state || {}) as {
      product?: { productId?: string; productNo?: string; productName?: string }
    }
    if (productDedupeKey(state.product) !== key) continue

    const itemEntry = entryKeyOfTask(item, lookup)
    const brief: TaskDuplicateBrief = {
      id: item.id,
      ...(state.product?.productName ? { productName: state.product.productName } : {}),
      entryKey: itemEntry,
      entryLabel: entryLabelOf(itemEntry, lookup),
    }
    if (itemEntry === entryKey) sameEntry.push(brief)
    else otherEntry.push(brief)
  }

  return {
    currentEntry: { key: entryKey, label: entryLabelOf(entryKey, lookup) },
    sameEntry,
    otherEntry,
  }
}
