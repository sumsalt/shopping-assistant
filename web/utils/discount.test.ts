import { describe, it, expect } from 'vitest'
import { formatDiscount } from './discount'

describe('formatDiscount 折扣统一口径', () => {
  it('现价 ÷ 原价 × 10，保留一位小数', () => {
    expect(formatDiscount(13.43, 18.43)).toBe('7.3折')
    expect(formatDiscount(19.09, 30.09)).toBe('6.3折')
    expect(formatDiscount(16.36, 16.98)).toBe('9.6折')
  })

  it('整数折去掉多余的 .0', () => {
    expect(formatDiscount(5, 10)).toBe('5折')
    expect(formatDiscount(1, 2)).toBe('5折')
  })

  it('没有原价 / 非正数 / 原价不高于现价时返回空串（不展示折扣）', () => {
    expect(formatDiscount(18.43)).toBe('')
    expect(formatDiscount(18.43, 0)).toBe('')
    expect(formatDiscount(18.43, -1)).toBe('')
    expect(formatDiscount(0, 18.43)).toBe('')
    expect(formatDiscount(-1, 18.43)).toBe('')
    expect(formatDiscount(18.43, 18.43)).toBe('') // 10 折
    expect(formatDiscount(20, 18.43)).toBe('') // 原价更低
  })
})
