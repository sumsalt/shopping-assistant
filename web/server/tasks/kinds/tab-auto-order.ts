/**
 * Tab / 优惠券监控：按折扣自动下单的纯逻辑
 *
 * 与协议/下单链路无关：折扣口径、候选商品筛选、邮件内容渲染都在这里，
 * 便于单测；真正的批量下单由 tab.ts 调用核心库 placeBatchAutoOrder 完成。
 */

import { tabDedupeKey, type CollectionStockResult } from '@core'

/** 新建任务默认的折扣自动下单阈值（折） */
export const DEFAULT_AUTO_ORDER_DISCOUNT = 1.1

/** 折扣阈值上限（折）：等于 10 折即原价，再高没有意义 */
export const AUTO_ORDER_DISCOUNT_MAX = 10

/** 每个商品固定购买件数 */
export const AUTO_ORDER_NUM_PER_GOODS = 5

/**
 * 解析折扣阈值入参
 *
 * - 未传 / 空串：返回默认 1.1 折
 * - 非法（非数字、≤0、>10）：返回 null，由调用方报参数错误
 * - 合法：保留两位小数
 */
export const parseAutoOrderDiscount = (raw: unknown): number | null => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_AUTO_ORDER_DISCOUNT
  }
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0 || value > AUTO_ORDER_DISCOUNT_MAX) {
    return null
  }
  return Math.round(value * 100) / 100
}

/**
 * 商品折扣（折）：拿货价 ÷ 原价 × 10，与前端「x 折」展示同一口径
 *
 * 没有原价、价格非法或原价不高于现价时返回 undefined（不参与自动下单）。
 * 比较阈值时不先四舍五入，避免 1.12 折被展示成 1.1 折后误触发。
 */
export const discountOfItem = (
  item: Pick<CollectionStockResult, 'price' | 'originalPrice'>
): number | undefined => {
  const price = Number(item.price)
  const originalPrice = Number(item.originalPrice)
  if (!(price > 0) || !(originalPrice > 0) || originalPrice <= price) return undefined
  return (price / originalPrice) * 10
}

export interface PickDiscountAutoOrderOptions {
  /** 折扣阈值（折）：折扣 ≤ 该值的商品参与下单 */
  maxDiscount: number
  /** 本任务已经下过单的商品去重键（tabDedupeKey） */
  orderedKeys: Set<string>
}

/**
 * 从一页商品中筛出满足折扣自动下单条件的商品
 *
 * 过滤规则：
 * - 售罄商品（inStock === false）不参与（优惠券列表会返回售罄商品）；
 * - 折扣无效（没有原价等）或高于阈值的不参与；
 * - 本任务已下过单的商品不参与；
 * - 同一页内按去重键去重。
 */
export const pickDiscountAutoOrderItems = (
  items: CollectionStockResult[],
  options: PickDiscountAutoOrderOptions
): CollectionStockResult[] => {
  const seen = new Set<string>()
  const picked: CollectionStockResult[] = []

  for (const item of items) {
    if (item.inStock === false) continue
    const key = tabDedupeKey(item)
    if (options.orderedKeys.has(key) || seen.has(key)) continue
    const discount = discountOfItem(item)
    if (discount === undefined || discount > options.maxDiscount) continue
    seen.add(key)
    picked.push(item)
  }

  return picked
}

/** 折扣自动下单成功邮件的商品条目 */
export interface AutoOrderEmailGoods {
  productName: string
  productNo?: string
  num: number
  price?: number
}

export interface AutoOrderEmailParams {
  tabName: string
  maxDiscount: number
  orderSn: string
  orderAmount?: number
  expireAt?: number
  goods: AutoOrderEmailGoods[]
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, char => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }
    return map[char] ?? char
  })

const formatMoney = (value?: number): string =>
  value === undefined ? '-' : `¥${Number(value).toFixed(2)}`

const formatDateTime = (ms?: number): string =>
  ms === undefined
    ? '-'
    : new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })

/** 生成折扣自动下单成功的汇总邮件正文 */
export const buildDiscountAutoOrderEmail = (params: AutoOrderEmailParams): string => {
  const rows = params.goods
    .map(
      item =>
        `<li style="margin:4px 0;">${escapeHtml(item.productName || item.productNo || '未知商品')}${
          item.productNo ? `（货号 ${escapeHtml(item.productNo)}）` : ''
        } × ${item.num} 件${item.price !== undefined ? ` · ${formatMoney(item.price)}` : ''}</li>`
    )
    .join('')

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#111827;font-size:14px;line-height:1.7;">
  <h2 style="margin:0 0 12px;font-size:18px;">✅ 折扣自动下单成功</h2>
  <p style="margin:0 0 8px;color:#4b5563;">监控：${escapeHtml(params.tabName)} · 折扣 ≤ ${params.maxDiscount} 折</p>
  <table style="border-collapse:collapse;margin:12px 0;">
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280;">订单号</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(params.orderSn)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280;">订单金额</td><td style="padding:4px 0;">${formatMoney(params.orderAmount)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280;">支付截止</td><td style="padding:4px 0;">${formatDateTime(params.expireAt)}</td></tr>
  </table>
  <h3 style="margin:16px 0 6px;font-size:15px;">商品清单（每个商品最多 ${AUTO_ORDER_NUM_PER_GOODS} 件）</h3>
  <ul style="margin:0;padding-left:20px;">${rows}</ul>
  <p style="margin:16px 0 0;color:#b45309;">订单为待付款状态，请尽快到一手 App「我的订单」完成支付，超时会自动关闭。</p>
</div>`
}
