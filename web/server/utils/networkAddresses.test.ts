import { describe, expect, it } from 'vitest'
import { egressAliasesOf, ingressKeyOf, normalizeRemoteAddress, type NetworkAddress } from './networkAddresses'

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

describe('出口别名（合并同一公网出口的 IP 桶）', () => {
  const nic = (address: string, publicIp: string): NetworkAddress => ({
    name: `eth-${address}`,
    address,
    netmask: '255.255.255.0',
    mac: '',
    publicIp,
  })

  it('单网卡、无公网 IP：default 合并到这块网卡，避免匿名与绑定账号各占一个桶', () => {
    expect(egressAliasesOf([nic('10.10.0.14', '')], '10.10.0.14')).toEqual({
      default: '10.10.0.14',
    })
  })

  it('多网卡：内网地址映射到公网 IP，default 跟随默认路由那块', () => {
    const addresses = [nic('10.10.0.14', '1.1.1.1'), nic('10.10.0.15', '2.2.2.2')]
    expect(egressAliasesOf(addresses, '10.10.0.14')).toEqual({
      '10.10.0.14': '1.1.1.1',
      '10.10.0.15': '2.2.2.2',
      default: '1.1.1.1',
    })
  })

  it('两块网卡经 NAT 共用同一公网 IP：都归到同一个出口键', () => {
    const addresses = [nic('10.10.0.14', '1.1.1.1'), nic('10.10.0.15', '1.1.1.1')]
    const aliases = egressAliasesOf(addresses, '10.10.0.15')
    expect(aliases['10.10.0.14']).toBe('1.1.1.1')
    expect(aliases['10.10.0.15']).toBe('1.1.1.1')
    expect(aliases.default).toBe('1.1.1.1')
  })

  it('多网卡且探测不到默认路由：不猜，default 保持独立', () => {
    const addresses = [nic('10.10.0.14', '1.1.1.1'), nic('10.10.0.15', '2.2.2.2')]
    const aliases = egressAliasesOf(addresses, '')
    expect(aliases.default).toBeUndefined()
    expect(aliases['10.10.0.14']).toBe('1.1.1.1')
  })

  it('探测到的地址不在网卡列表（容器 / 策略路由）：仍按它归并', () => {
    expect(egressAliasesOf([nic('10.10.0.14', '')], '172.17.0.1')).toEqual({
      default: '172.17.0.1',
    })
  })
})
