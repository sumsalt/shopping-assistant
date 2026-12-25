import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountRecord } from './accountStore'

/** 账号表替身：只提供本模块用到的只读查询 */
const store = vi.hoisted(() => ({
  accounts: [] as AccountRecord[],
}))

vi.mock('./accountStore', () => ({
  getAccount: (id: string) => store.accounts.find(item => item.id === id) ?? null,
}))

// resolveCurrentTaskAccount 只关心这里的返回值；用开关控制 hasCredential
const adapter = vi.hoisted(() => ({ hasCredential: true, config: { uid: 'u1', token: 't1' } }))
vi.mock('./adapterConfig', () => ({
  resolveAdapterConfigForUser: () => ({
    config: adapter.config,
    account: { id: 'acc_1' },
    hasCredential: adapter.hasCredential,
  }),
}))

const { describeTaskAccount, resolveCurrentTaskAccount, resolveTaskEgress } = await import('./taskAccount')

const account = (overrides: Partial<AccountRecord> = {}): AccountRecord => ({
  id: 'acc_1',
  userId: 'u1',
  phone: '13800009571',
  title: '',
  password: '',
  uin: 'uin',
  token: 'token',
  remark: '',
  localAddress: '',
  egressKey: '',
  isVerified: false,
  isNewUser: false,
  isAbnormal: false,
  hasOrdered: false,
  isActive: true,
  requestProfile: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...overrides,
})

afterEach(() => {
  store.accounts = []
  adapter.hasCredential = true
  adapter.config = { uid: 'u1', token: 't1' }
})

describe('任务绑定账号展示', () => {
  it('未绑定账号时不输出（匿名任务）', () => {
    expect(describeTaskAccount('u1', undefined)).toBeUndefined()
    expect(describeTaskAccount('u1', '')).toBeUndefined()
  })

  it('备注优先，其次用手机号尾号', () => {
    store.accounts = [account({ id: 'acc_1', title: '主号' }), account({ id: 'acc_2' })]

    expect(describeTaskAccount('u1', 'acc_1')?.label).toBe('主号')
    expect(describeTaskAccount('u1', 'acc_2')?.label).toBe('尾号 9571')
  })

  it('「当前」标记按本次请求入口的当前账号计算', () => {
    store.accounts = [account({ id: 'acc_1' }), account({ id: 'acc_2' })]

    expect(describeTaskAccount('u1', 'acc_1', 'acc_1')).toMatchObject({ active: true })
    expect(describeTaskAccount('u1', 'acc_2', 'acc_1')).toMatchObject({ active: false })
    // 该入口没有当前账号（匿名）时不应误标
    expect(describeTaskAccount('u1', 'acc_1', '')).toMatchObject({ active: false })
  })

  it('账号已删除或不属于该用户时给出 missing', () => {
    store.accounts = [account({ id: 'acc_1', userId: 'someone-else' })]

    expect(describeTaskAccount('u1', 'acc_missing')).toMatchObject({
      label: '账号已删除',
      active: false,
      missing: true,
    })
    // 越权查看他人账号同样按「不存在」处理
    expect(describeTaskAccount('u1', 'acc_1')).toMatchObject({ missing: true })
  })

  it('手机号过短时不截取尾号', () => {
    store.accounts = [account({ id: 'acc_1', phone: '123' })]
    expect(describeTaskAccount('u1', 'acc_1')?.label).toBe('123')
  })
})

describe('resolveCurrentTaskAccount（重发切号）', () => {
  it('普通通道：快照账号 ID + 凭证', () => {
    expect(resolveCurrentTaskAccount('u1')).toEqual({
      accountId: 'acc_1',
      secret: { uid: 'u1', token: 't1' },
      hasCredential: true,
    })
    expect(resolveCurrentTaskAccount('u1', 'normal').secret).toBeDefined()
  })

  it('收藏夹通道：只快照下单账号 ID，不落 secret', () => {
    const resolved = resolveCurrentTaskAccount('u1', 'collection')
    expect(resolved.accountId).toBe('acc_1')
    expect(resolved.secret).toBeUndefined()
    expect(resolved.hasCredential).toBe(true)
  })

  it('当前账号无登录态时如实返回 hasCredential=false', () => {
    adapter.hasCredential = false
    expect(resolveCurrentTaskAccount('u1').hasCredential).toBe(false)
  })
})

describe('resolveTaskEgress（任务出口展示）', () => {
  it('普通通道以创建/重发时快照的 secret 为准', () => {
    // 账号后来换绑到 proxy-2，也不影响已创建任务固化的 proxy-1
    store.accounts = [account({ id: 'acc_1', egressKey: 'proxy-2' })]
    expect(
      resolveTaskEgress({
        accountId: 'acc_1',
        secret: { uid: 'u1', token: 't1', egressKey: 'proxy-1' } as never,
      })
    ).toEqual({ egressKey: 'proxy-1' })
    expect(
      resolveTaskEgress({ secret: { uid: 'u1', token: 't1', localAddress: '10.206.0.16' } as never })
    ).toEqual({ localAddress: '10.206.0.16' })
    // 既无出口线路也无网卡：走默认路由
    expect(resolveTaskEgress({ secret: { uid: 'u1', token: 't1' } as never })).toEqual({})
  })

  it('收藏夹通道没有 secret，优先按任务固化的收藏夹账号当前出口判断', () => {
    store.accounts = [
      account({ id: 'collection_acc', egressKey: 'proxy-1' }),
      account({ id: 'order_acc', egressKey: 'proxy-2' }),
    ]
    // 监控扫描由收藏夹账号执行，出口与下单账号不同时以收藏夹账号为准
    expect(
      resolveTaskEgress({
        accountId: 'order_acc',
        state: { collection: { accountId: 'collection_acc' } },
      })
    ).toEqual({ egressKey: 'proxy-1' })
    // 没有收藏夹账号（历史任务）时退回下单账号
    expect(resolveTaskEgress({ accountId: 'order_acc' })).toEqual({ egressKey: 'proxy-2' })
    store.accounts = [account({ id: 'collection_acc', localAddress: '10.0.0.12' })]
    expect(
      resolveTaskEgress({
        accountId: 'order_acc',
        state: { collection: { accountId: 'collection_acc' } },
      })
    ).toEqual({ localAddress: '10.0.0.12' })
    expect(resolveTaskEgress({ accountId: 'missing' })).toEqual({})
  })
})
