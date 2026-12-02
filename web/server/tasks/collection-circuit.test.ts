import { describe, expect, it } from 'vitest'
import { createCollectionCircuit } from './collection-circuit'

const setup = (blockAfter = 3, probeMs = 30 * 60_000) => {
  let now = 1_000_000
  const circuit = createCollectionCircuit({ blockAfter, probeMs, now: () => now })
  return {
    circuit,
    advance: (ms: number) => {
      now += ms
    },
  }
}

describe('收藏夹补收藏熔断', () => {
  it('未达阈值不熔断，仍允许重试', () => {
    const { circuit } = setup(3)
    circuit.recordFailure('acc:137')
    circuit.recordFailure('acc:137')
    expect(circuit.shouldAttempt('acc:137')).toBe(true)
    expect(circuit.peek('acc:137')?.blockedAt).toBe(0)
  })

  it('连续失败达到阈值即熔断，停止补收藏', () => {
    const { circuit } = setup(3)
    circuit.recordFailure('acc:137')
    circuit.recordFailure('acc:137')
    const result = circuit.recordFailure('acc:137')
    expect(result.justBlocked).toBe(true)
    expect(result.state.attempts).toBe(3)
    expect(circuit.shouldAttempt('acc:137')).toBe(false)
  })

  it('熔断只影响自己这个货号，其他货号照常', () => {
    const { circuit } = setup(3)
    for (let i = 0; i < 3; i++) circuit.recordFailure('acc:137')
    expect(circuit.shouldAttempt('acc:137')).toBe(false)
    expect(circuit.shouldAttempt('acc:138')).toBe(true)
    expect(circuit.shouldAttempt('other:137')).toBe(true)
  })

  it('探针间隔到期后允许一次半开重试', () => {
    const { circuit, advance } = setup(3, 30 * 60_000)
    for (let i = 0; i < 3; i++) circuit.recordFailure('acc:137')
    expect(circuit.shouldAttempt('acc:137')).toBe(false)

    advance(29 * 60_000)
    expect(circuit.shouldAttempt('acc:137')).toBe(false)

    advance(60_000)
    expect(circuit.shouldAttempt('acc:137')).toBe(true)
  })

  it('半开探测失败后重新计时，不重复通知熔断', () => {
    const { circuit, advance } = setup(3, 30 * 60_000)
    for (let i = 0; i < 3; i++) circuit.recordFailure('acc:137')
    advance(30 * 60_000)

    const again = circuit.recordFailure('acc:137')
    expect(again.justBlocked).toBe(false)
    expect(again.state.attempts).toBe(4)
    // 重新计时：刚探测失败，又要等满一个周期
    expect(circuit.shouldAttempt('acc:137')).toBe(false)

    advance(30 * 60_000)
    expect(circuit.shouldAttempt('acc:137')).toBe(true)
  })

  it('成功后清除状态，并标记为「从熔断恢复」', () => {
    const { circuit } = setup(3)
    for (let i = 0; i < 3; i++) circuit.recordFailure('acc:137')
    expect(circuit.recordSuccess('acc:137')).toBe(true)
    expect(circuit.peek('acc:137')).toBeNull()
    expect(circuit.shouldAttempt('acc:137')).toBe(true)
  })

  it('熔断前的零星失败成功后不需要通知前端', () => {
    const { circuit } = setup(3)
    circuit.recordFailure('acc:137')
    expect(circuit.recordSuccess('acc:137')).toBe(false)
  })

  it('重启后可从落盘标记恢复熔断，不必重新失败 3 次', () => {
    const { circuit, advance } = setup(3, 30 * 60_000)
    circuit.seed('acc:137', { attempts: 5, blockedAt: 1_000_000 })
    expect(circuit.shouldAttempt('acc:137')).toBe(false)
    expect(circuit.peek('acc:137')?.attempts).toBe(5)

    advance(30 * 60_000)
    expect(circuit.shouldAttempt('acc:137')).toBe(true)

    // 未熔断的旧计数种进来也不该变成「已熔断」
    circuit.seed('acc:138', { attempts: 2, blockedAt: 0 })
    expect(circuit.shouldAttempt('acc:138')).toBe(true)
  })
})
