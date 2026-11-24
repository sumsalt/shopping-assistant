import { describe, expect, it } from 'vitest'
import { buildStockMonitorConfig } from './stockMonitorConfig'

describe('buildStockMonitorConfig 买够件数开关', () => {
  const values = {
    duration: 3600,
    autoOrderEnabled: true,
    num: 5,
    payTool: '4' as const,
  }

  it('默认关闭时不带 requireFullNum', () => {
    const config = buildStockMonitorConfig(values)
    expect(config.autoOrder?.requireFullNum).toBeUndefined()
  })

  it('开启时透传 requireFullNum: true', () => {
    const config = buildStockMonitorConfig({ ...values, requireFullNum: true })
    expect(config.autoOrder?.requireFullNum).toBe(true)
    expect(config.autoOrder?.num).toBe(5)
  })

  it('未开启自动下单时不生成 autoOrder（无 requireFullNum）', () => {
    const config = buildStockMonitorConfig({
      ...values,
      autoOrderEnabled: false,
      requireFullNum: true,
    })
    expect(config.autoOrder).toBeUndefined()
  })
})
