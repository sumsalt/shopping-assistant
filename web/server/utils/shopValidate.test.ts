import { describe, expect, it } from 'vitest'
import { parseShopCategory, parseShopInput } from './shopValidate'

describe('parseShopCategory', () => {
  it('未传时返回 undefined（更新可保留原值）', () => {
    expect(parseShopCategory(undefined)).toEqual({ ok: true, value: undefined })
  })

  it('空串表示清空为未分类', () => {
    expect(parseShopCategory('  ')).toEqual({ ok: true, value: '' })
  })

  it('接受枚举内的分类', () => {
    expect(parseShopCategory('羽绒服')).toEqual({ ok: true, value: '羽绒服' })
  })

  it('拒绝枚举外的分类', () => {
    expect(parseShopCategory('不存在的分类')).toEqual({ ok: false, error: '店铺分类不在可选范围内' })
  })
})

describe('parseShopInput 店铺分类', () => {
  const base = { name: '测试店铺', rating: 5 }

  it('携带合法分类时写入', () => {
    const result = parseShopInput({ ...base, category: '针织衫/毛衣' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.category).toBe('针织衫/毛衣')
  })

  it('不携带分类时保持 undefined', () => {
    const result = parseShopInput(base)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.category).toBeUndefined()
  })

  it('非法分类返回错误', () => {
    const result = parseShopInput({ ...base, category: '随便写' })
    expect(result).toEqual({ ok: false, error: '店铺分类不在可选范围内' })
  })
})
