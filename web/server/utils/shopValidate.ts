/**
 * 店铺表单校验与规范化
 */

import type { ShopInput } from './shopStore'
import { isShopCategory } from '../../utils/shopCategories'

/** 校验结果 */
export type ParseShopResult =
  | { ok: true; value: ShopInput }
  | { ok: false; error: string }

/** 名称最大长度 */
const NAME_MAX = 40
/** 备注最大长度 */
const NOTE_MAX = 2000
/** 链接最大长度 */
const URL_MAX = 500

/**
 * 规范化链接：没有协议时按 https 补全
 */
const normalizeUrl = (raw: string): string => {
  const value = raw.trim()
  if (!value) {
    return ''
  }
  if (/^https?:\/\//i.test(value)) {
    return value
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    return value
  }
  return `https://${value}`
}

/** 分类解析结果：undefined 表示请求未携带该字段（更新时可保留原值） */
export type ParseShopCategoryResult =
  | { ok: true; value: string | undefined }
  | { ok: false; error: string }

/**
 * 校验店铺分类：空串表示清空为未分类；undefined 表示未传；其余必须在枚举内
 */
export const parseShopCategory = (raw: unknown): ParseShopCategoryResult => {
  if (raw === undefined || raw === null) {
    return { ok: true, value: undefined }
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: '店铺分类格式不正确' }
  }
  const value = raw.trim()
  if (!value) {
    return { ok: true, value: '' }
  }
  if (!isShopCategory(value)) {
    return { ok: false, error: '店铺分类不在可选范围内' }
  }
  return { ok: true, value }
}

/**
 * 校验并整理创建 / 更新入参
 */
export const parseShopInput = (body: unknown): ParseShopResult => {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: '参数格式不正确' }
  }

  const raw = body as Record<string, unknown>

  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  const supplyId =
    typeof raw.supplyId === 'string' ? raw.supplyId.trim() : ''
  const marketName =
    typeof raw.marketName === 'string' ? raw.marketName.trim() : ''
  const image =
    typeof raw.image === 'string' ? raw.image.trim() : ''
  // 名称可留空：从详情页评分记录的店铺可能没有名字，靠 supplyId 辨认
  if (!name && !supplyId) {
    return { ok: false, error: '请填写店铺名称或供应商标识' }
  }
  if (name.length > NAME_MAX) {
    return { ok: false, error: `店铺名称不能超过 ${NAME_MAX} 个字符` }
  }
  if (supplyId.length > 100) {
    return { ok: false, error: '供应商标识过长' }
  }
  if (marketName.length > 100) {
    return { ok: false, error: '市场名称过长' }
  }
  if (image.length > 2000) {
    return { ok: false, error: '店铺图标地址过长' }
  }

  const ratingNumber = typeof raw.rating === 'string' ? Number(raw.rating) : raw.rating
  if (typeof ratingNumber !== 'number' || !Number.isFinite(ratingNumber)) {
    return { ok: false, error: '请选择星级' }
  }
  const rating = Math.round(ratingNumber)
  if (rating < 1 || rating > 5) {
    return { ok: false, error: '星级需在 1-5 之间' }
  }

  const categoryResult = parseShopCategory(raw.category)
  if (!categoryResult.ok) {
    return categoryResult
  }
  const category = categoryResult.value

  const note = typeof raw.note === 'string' ? raw.note.trim() : ''
  if (note.length > NOTE_MAX) {
    return { ok: false, error: `备注不能超过 ${NOTE_MAX} 个字符` }
  }

  const url = normalizeUrl(typeof raw.url === 'string' ? raw.url : '')
  if (url.length > URL_MAX) {
    return { ok: false, error: `链接不能超过 ${URL_MAX} 个字符` }
  }
  if (url) {
    try {
      const parsed = new URL(url)
      if (!/^https?:$/.test(parsed.protocol)) {
        return { ok: false, error: '仅支持 http / https 链接' }
      }
    } catch {
      return { ok: false, error: '链接格式不正确' }
    }
  }

  return { ok: true, value: { name, rating, note, url, supplyId, marketName, category, image } }
}
