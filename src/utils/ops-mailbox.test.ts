import { afterEach, describe, expect, it, vi } from 'vitest'
import { opsMailbox } from './ops-mailbox'

/**
 * 运维邮箱解析顺序
 *
 * 审计告警和库存口径采样共用同一个信箱：配了 AUDIT_ALERT_TO 就用它，
 * 否则回退发件账号（自发自收）。这条链路一旦断了，排查类邮件会悄悄消失，
 * 所以把顺序固定下来。
 */
describe('opsMailbox', () => {
  const origin = { ...process.env }

  afterEach(() => {
    process.env = { ...origin }
    vi.resetModules()
  })

  it('优先 AUDIT_ALERT_TO', () => {
    process.env.AUDIT_ALERT_TO = 'ops@example.com'
    process.env.SMTP_USER = 'sender@example.com'
    expect(opsMailbox()).toBe('ops@example.com')
  })

  it('未配 AUDIT_ALERT_TO 时回退 SMTP_USER（自发自收）', () => {
    delete process.env.AUDIT_ALERT_TO
    process.env.SMTP_USER = 'sender@example.com'
    expect(opsMailbox()).toBe('sender@example.com')
  })

  it('两者都未配时用默认地址', () => {
    delete process.env.AUDIT_ALERT_TO
    delete process.env.SMTP_USER
    expect(opsMailbox()).toBe('sumsalt@qq.com')
  })
})
