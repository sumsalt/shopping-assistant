/**
 * 从待付款订单生成价格监控草稿
 *
 * 订单页勾选待付款订单后，按订单里的商品批量创建价格监控任务：
 * - 一个商品（goodsId）只建一个任务，因为价格监控按商品去重；
 * - 目标价取该商品在所选订单里的最低单价，命中条件为「当前拿货价 ≤ 目标价」；
 * - 购买件数累计所选订单里的件数（上限 99，与服务端自动下单件数上限一致）。
 *
 * 纯函数，不依赖 Node，前端直接使用。
 */

import type { OrderListItem } from './types'

/** 单个商品对应的价格监控任务草稿 */
export interface OrderPriceMonitorDraft {
  productId: string
  productName: string
  productImage?: string
  /** 商品货号（下单查 SKU 用，缺失时由服务端补查） */
  productNo?: string
  /** 目标价：所选订单里该商品的最低单价 */
  targetPrice: number
  /** 购买件数：所选订单里该商品的件数合计（1~99） */
  num: number
  /** 该商品命中的订单号（去重） */
  orderSns: string[]
  /** 订单里出现过的规格文案（去重，仅展示用） */
  specs: string[]
}

export interface OrderPriceMonitorDraftResult {
  drafts: OrderPriceMonitorDraft[]
  /** 缺少商品 ID 或有效单价、被跳过的订单条目数 */
  skipped: number
}

const MAX_AUTO_ORDER_NUM = 99

/** 金额统一保留两位，避免浮点尾差写进任务配置 */
const roundPrice = (value: number): number => Math.round(value * 100) / 100

/**
 * 从勾选的订单构建价格监控草稿
 *
 * 按所选订单顺序展开商品明细，同 goodsId 合并为一条草稿。
 */
export const buildOrderPriceMonitorDrafts = (
  orders: OrderListItem[]
): OrderPriceMonitorDraftResult => {
  const byProduct = new Map<string, OrderPriceMonitorDraft>()
  let skipped = 0

  for (const order of orders) {
    for (const item of order.items ?? []) {
      const productId = String(item.goodsId ?? '').trim()
      const price = Number(item.price)
      if (!productId || !Number.isFinite(price) || price <= 0) {
        skipped += 1
        continue
      }

      const unitNum = Math.min(
        MAX_AUTO_ORDER_NUM,
        Math.max(1, Math.floor(Number(item.num) || 1))
      )
      const productNo = String(item.goodsNo ?? '').trim()
      const productName = String(item.goodsName ?? '').trim()
      const productImage = String(item.goodsImage ?? '').trim()
      const spec = String(item.specText ?? '').replace(/\s*×\s*\d+\s*$/, '').trim()

      const existing = byProduct.get(productId)
      if (!existing) {
        byProduct.set(productId, {
          productId,
          productName,
          ...(productImage ? { productImage } : {}),
          ...(productNo ? { productNo } : {}),
          targetPrice: roundPrice(price),
          num: unitNum,
          orderSns: [order.orderSn],
          specs: spec ? [spec] : [],
        })
        continue
      }

      existing.targetPrice = roundPrice(Math.min(existing.targetPrice, price))
      existing.num = Math.min(MAX_AUTO_ORDER_NUM, existing.num + unitNum)
      if (!existing.productName && productName) existing.productName = productName
      if (!existing.productImage && productImage) existing.productImage = productImage
      if (!existing.productNo && productNo) existing.productNo = productNo
      if (!existing.orderSns.includes(order.orderSn)) existing.orderSns.push(order.orderSn)
      if (spec && !existing.specs.includes(spec)) existing.specs.push(spec)
    }
  }

  return { drafts: Array.from(byProduct.values()), skipped }
}
