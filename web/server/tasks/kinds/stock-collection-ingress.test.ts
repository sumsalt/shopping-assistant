import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 可变的运行设置：控制「该入口有没有收藏夹账号」 */
const state = vi.hoisted(() => ({
  accounts: {} as Record<string, string>,
}))

vi.mock('../../utils/settingsStore', () => ({
  getRuntimeSettings: () => ({
    proxyUrl: '',
    proxyEnabled: false,
    activeAccounts: {},
    collectionAccounts: state.accounts,
    gateIpIntervalMs: 2000,
    gateUidIntervalMs: 2000,
    gateWindows: [],
  }),
  saveRuntimeSettings: () => ({}),
}))

vi.mock('../../utils/accountStore', () => ({
  getAccount: () => null,
}))

const { stockDefinition } = await import('./stock')

const create = (publicIp: string) =>
  stockDefinition.create({
    body: {
      product: { productId: 'G1', productName: '测试商品', productNo: 'PN1' },
      config: { channel: 'collection', interval: 0, duration: 3600 },
    },
    user: { username: 'u1', email: 'a@b.c' },
    accountId: '',
    ingress: { publicIp, localAddress: '' },
  })

describe('收藏夹任务绑定入口 IP', () => {
  beforeEach(() => {
    state.accounts = {}
  })

  it('创建时记录入口公网 IP，并固化该入口的收藏夹账号', async () => {
    state.accounts = { '1.13.23.184': 'acc_main' }
    const { state: taskState } = await create('1.13.23.184')
    expect(taskState.collection?.entryIp).toBe('1.13.23.184')
    expect(taskState.collection?.accountId).toBe('acc_main')
  })

  it('每个入口用自己的账号，未配置的入口不会被别的入口顶替', async () => {
    state.accounts = { '119.45.202.128': 'acc_b' }
    const viaSecond = await create('119.45.202.128')
    expect(viaSecond.state.collection?.accountId).toBe('acc_b')

    await expect(create('1.13.23.184')).rejects.toThrow('当前入口还没有配置收藏夹监控账号')
  })

  it('入口没配账号时拒绝创建，避免建出永不扫描的任务', async () => {
    await expect(create('1.13.23.184')).rejects.toThrow('当前入口还没有配置收藏夹监控账号')
  })
})
