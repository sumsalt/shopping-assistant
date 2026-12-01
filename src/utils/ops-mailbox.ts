/**
 * 运维邮箱（自发自收）
 *
 * 面向「系统自己排查用」的邮件（请求审计告警、库存口径不一致采样等）统一发到这里，
 * 不占用用户邮箱。留空时回退到发件账号 SMTP_USER，即自发自收。
 *
 * 可用 AUDIT_ALERT_TO 覆盖；未配置时与审计告警共用同一收件人，保证运维只需要看一个信箱。
 */
export const opsMailbox = (): string =>
  (process.env.AUDIT_ALERT_TO || '').trim() ||
  (process.env.SMTP_USER || '').trim() ||
  'sumsalt@qq.com';
