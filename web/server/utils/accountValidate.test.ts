import { describe, expect, it } from 'vitest'
import { parseAccountInput } from './accountValidate'

describe('parseAccountInput 异常账号标记', () => {
  it('未传 isAbnormal 时保持 undefined（更新时沿用原值）', () => {
    const result = parseAccountInput({ phone: '13800000000' })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.isAbnormal).toBeUndefined()
  })

  it('传 true / "0" 时按布尔解析', () => {
    const yes = parseAccountInput({ phone: '13800000000', isAbnormal: true })
    const no = parseAccountInput({ phone: '13800000000', isAbnormal: '0' })
    expect(yes.ok && yes.value.isAbnormal).toBe(true)
    expect(no.ok && no.value.isAbnormal).toBe(false)
  })
})
