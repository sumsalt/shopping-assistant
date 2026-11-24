/**
 * 买够件数才结束：累计下单件数的纯函数测试
 */

import { describe, expect, it } from 'vitest'
import {
  normalizeNum,
  orderNumForRound,
  isFullNumReached,
  MAX_AUTO_ORDER_NUM,
} from './auto-order'

describe('normalizeNum', () => {
  it('缺省与非法值回落到 1', () => {
    expect(normalizeNum(undefined)).toBe(1)
    expect(normalizeNum(0)).toBe(1)
    expect(normalizeNum(-3)).toBe(1)
    expect(normalizeNum(NaN)).toBe(1)
  })

  it('向下取整并封顶到单次上限', () => {
    expect(normalizeNum(3.9)).toBe(3)
    expect(normalizeNum(999)).toBe(MAX_AUTO_ORDER_NUM)
  })
})

describe('orderNumForRound', () => {
  it('默认模式：始终按配置件数下单', () => {
    expect(orderNumForRound({ enabled: true, num: 5 }, 0)).toBe(5)
    expect(orderNumForRound({ enabled: true, num: 5 }, 3)).toBe(5)
  })

  it('累计模式：按剩余件数下单', () => {
    const config = { enabled: true, num: 5, requireFullNum: true }
    expect(orderNumForRound(config, 0)).toBe(5)
    expect(orderNumForRound(config, 2)).toBe(3)
    expect(orderNumForRound(config, 4)).toBe(1)
  })

  it('累计模式：已买超也不下 0 件，至少 1 件', () => {
    expect(orderNumForRound({ enabled: true, num: 5, requireFullNum: true }, 9)).toBe(1)
  })
})

describe('isFullNumReached', () => {
  it('默认模式永远返回 false（由「已下过一单」驱动结束）', () => {
    expect(isFullNumReached({ enabled: true, num: 5 }, 5)).toBe(false)
    expect(isFullNumReached({ enabled: true, num: 5 }, 1)).toBe(false)
  })

  it('累计模式：买够目标件数才为 true', () => {
    const config = { enabled: true, num: 5, requireFullNum: true }
    expect(isFullNumReached(config, 4)).toBe(false)
    expect(isFullNumReached(config, 5)).toBe(true)
    expect(isFullNumReached(config, 7)).toBe(true)
  })
})
