/**
 * 折扣展示的统一口径
 *
 * 详情页（stock/[productId]）、Tab 监控累计商品（tab-monitor）、订单明细（orders）
 * 共用这一份计算逻辑，避免各页各写一份、口径漂移。
 *
 * 规则：
 * - 折数 = 现价 ÷ 原价 × 10，保留一位小数并去掉多余的 .0（5.0 → 5折）；
 * - 没有原价、原价或现价非正、原价不高于现价（等于即 10 折）时返回空串，页面上不展示折扣标签。
 */

/**
 * 计算折扣标签，如「7.3折」「5折」；不展示时返回空串。
 *
 * @param price 现价（拿货价）
 * @param originalPrice 原价（划线价 / 门市价 / 订单的 original_price）
 */
export const formatDiscount = (price: number, originalPrice?: number): string => {
  if (!originalPrice || originalPrice <= 0 || price <= 0 || originalPrice <= price) return ''
  const discount = (price / originalPrice) * 10
  return `${Number(discount.toFixed(1))}折`
}
