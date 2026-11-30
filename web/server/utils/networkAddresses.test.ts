import { describe, expect, it } from 'vitest'
import { ingressKeyOf, normalizeRemoteAddress } from './networkAddresses'

describe('入口地址归一化', () => {
  it('处理 IPv4、IPv4-mapped IPv6、端口与方括号', () => {
    expect(normalizeRemoteAddress('10.206.0.17')).toBe('10.206.0.17')
    expect(normalizeRemoteAddress('::ffff:10.206.0.17')).toBe('10.206.0.17')
    expect(normalizeRemoteAddress('10.206.0.17:3000')).toBe('10.206.0.17')
    expect(normalizeRemoteAddress('[::ffff:10.206.0.17]:3000')).toBe('10.206.0.17')
    expect(normalizeRemoteAddress(' 119.45.202.128 ')).toBe('119.45.202.128')
  })

  it('非 IP（域名 / 空值 / 脏数据）返回空串', () => {
    expect(normalizeRemoteAddress('')).toBe('')
    expect(normalizeRemoteAddress('localhost')).toBe('')
    expect(normalizeRemoteAddress('example.com:443')).toBe('')
    expect(normalizeRemoteAddress('not-an-ip')).toBe('')
    expect(normalizeRemoteAddress(null)).toBe('')
  })

  it('入口 key 为空时归到 default', () => {
    expect(ingressKeyOf('1.13.23.184')).toBe('1.13.23.184')
    expect(ingressKeyOf('  ')).toBe('default')
    expect(ingressKeyOf('')).toBe('default')
  })
})
