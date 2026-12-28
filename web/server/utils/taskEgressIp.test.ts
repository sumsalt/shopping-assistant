import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  accounts: {} as Record<string, any>,
  routes: {} as Record<string, any>,
}))

vi.mock('./accountStore', () => ({
  getAccount: (id: string) => state.accounts[id] ?? null,
}))
vi.mock('./egressStore', () => ({
  getEgressRoute: (key: string) => state.routes[key] ?? null,
  listEgressRoutes: () => Object.values(state.routes),
}))

import {
  DEFAULT_EGRESS_IP,
  egressIpLabel,
  egressIpOfAccountId,
  egressIpOfTask,
} from './taskEgressIp'

describe('账号出口 IP', () => {
  beforeEach(() => {
    state.accounts = {
      'acc-sh': { id: 'acc-sh', egressKey: 'sh' },
      'acc-key-only': { id: 'acc-key-only', egressKey: 'plain' },
      'acc-local': { id: 'acc-local', localAddress: '10.0.0.6' },
      'acc-none': { id: 'acc-none' },
    }
    state.routes = {
      sh: { key: 'sh', name: '上海 43.143.118.204', expectedIp: '43.143.118.204', enabled: true },
      plain: { key: 'plain', name: '无期望 IP', expectedIp: '', enabled: true },
      nameless: { key: 'nameless', name: '', expectedIp: '9.9.9.9', enabled: true },
    }
  })

  it('绑定出口线路时取线路期望 IP', () => {
    expect(egressIpOfAccountId('acc-sh')).toBe('43.143.118.204')
  })

  it('线路未配置期望 IP 时用线路 key 兜底', () => {
    expect(egressIpOfAccountId('acc-key-only')).toBe('plain')
  })

  it('绑定本机网卡时取网卡地址', () => {
    expect(egressIpOfAccountId('acc-local')).toBe('10.0.0.6')
  })

  it('未绑定出口、账号为空或账号不存在时归到默认出口', () => {
    expect(egressIpOfAccountId('acc-none')).toBe(DEFAULT_EGRESS_IP)
    expect(egressIpOfAccountId('')).toBe(DEFAULT_EGRESS_IP)
    expect(egressIpOfAccountId(undefined)).toBe(DEFAULT_EGRESS_IP)
    expect(egressIpOfAccountId('missing')).toBe(DEFAULT_EGRESS_IP)
  })

  it('任务出口：收藏夹通道取收藏夹账号的出口，普通通道取任务账号的出口', () => {
    expect(
      egressIpOfTask({
        accountId: 'acc-local',
        state: { collection: { accountId: 'acc-sh' } },
      })
    ).toBe('43.143.118.204')
    expect(egressIpOfTask({ accountId: 'acc-local' })).toBe('10.0.0.6')
    expect(egressIpOfTask({ accountId: 'acc-none' })).toBe(DEFAULT_EGRESS_IP)
  })

  it('收藏夹账号缺失时回退任务账号，收藏夹账号不存在时归到默认出口', () => {
    expect(egressIpOfTask({ accountId: 'acc-local', state: { collection: {} } })).toBe('10.0.0.6')
    expect(
      egressIpOfTask({
        accountId: 'acc-local',
        state: { collection: { accountId: 'missing' } },
      })
    ).toBe(DEFAULT_EGRESS_IP)
  })

  it('展示文案：默认出口翻译成中文，命中线路时展示线路名称', () => {
    expect(egressIpLabel(DEFAULT_EGRESS_IP)).toBe('默认出口')
    expect(egressIpLabel('')).toBe('默认出口')
    expect(egressIpLabel('43.143.118.204')).toBe('上海 43.143.118.204')
    expect(egressIpLabel('plain')).toBe('无期望 IP')
  })

  it('线路未命名或匹配不到线路时回退为 IP', () => {
    expect(egressIpLabel('9.9.9.9')).toBe('9.9.9.9')
    expect(egressIpLabel('10.0.0.6')).toBe('10.0.0.6')
  })
})
