import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 可变的绑定表：保存时整体替换，模拟 settingsStore 的落库行为 */
const state = vi.hoisted(() => ({
  activeAccounts: {} as Record<string, string>,
  collectionAccounts: {} as Record<string, string>,
}))

vi.mock('./settingsStore', () => ({
  getRuntimeSettings: () => ({
    proxyUrl: '',
    proxyEnabled: false,
    activeAccounts: state.activeAccounts,
    collectionAccounts: state.collectionAccounts,
    gateIpIntervalMs: 2000,
    gateUidIntervalMs: 2000,
    gateWindows: [],
  }),
  saveRuntimeSettings: (input: {
    activeAccounts?: Record<string, string>
    collectionAccounts?: Record<string, string>
  }) => {
    if (input.activeAccounts) state.activeAccounts = input.activeAccounts
    if (input.collectionAccounts) state.collectionAccounts = input.collectionAccounts
    return {
      activeAccounts: state.activeAccounts,
      collectionAccounts: state.collectionAccounts,
    }
  },
}))

const {
  activeAccountIdForIngress,
  checkAccountBinding,
  collectionAccountIdForIngress,
  findAccountBindings,
  releaseAccountFromBindings,
  setAccountBinding,
} = await import('./accountBindings')

beforeEach(() => {
  state.activeAccounts = {}
  state.collectionAccounts = {}
})

describe('账号与入口的绑定', () => {
  it('未绑定的账号可以绑定到任意入口', () => {
    expect(checkAccountBinding('acc_a', 'active', '1.13.23.184', '尾号1234')).toBeNull()
  })

  it('同一入口可以复用同一账号（当前账号与收藏夹账号允许相同）', () => {
    state.activeAccounts = { '1.13.23.184': 'acc_a' }
    expect(checkAccountBinding('acc_a', 'active', '1.13.23.184')).toBeNull()
    expect(checkAccountBinding('acc_a', 'collection', '1.13.23.184')).toBeNull()
  })

  it('账号已绑定其他入口时拒绝，并指出占用它的 IP', () => {
    state.activeAccounts = { '1.13.23.184': 'acc_a' }
    const message = checkAccountBinding('acc_a', 'active', '119.45.202.128', '尾号1234')
    expect(message).toContain('1.13.23.184')
    expect(message).toContain('尾号1234')
  })

  it('跨角色同样唯一：作为 A 入口当前账号的账号不能再做 B 入口的收藏夹账号', () => {
    state.activeAccounts = { '1.13.23.184': 'acc_a' }
    expect(checkAccountBinding('acc_a', 'collection', '119.45.202.128')).toContain('1.13.23.184')
  })

  it('收藏夹账号角色内唯一：不能在两个入口各配一次', () => {
    state.collectionAccounts = { '1.13.23.184': 'acc_c' }
    const message = checkAccountBinding('acc_c', 'collection', '119.45.202.128', '尾号9527')
    expect(message).toContain('1.13.23.184')
    expect(message).toContain('收藏夹账号')
  })

  it('当前账号按入口解析，互不串号', () => {
    state.activeAccounts = { '1.13.23.184': 'acc_a', '119.45.202.128': 'acc_b' }
    expect(activeAccountIdForIngress('1.13.23.184')).toBe('acc_a')
    expect(activeAccountIdForIngress('119.45.202.128')).toBe('acc_b')
    expect(activeAccountIdForIngress('8.8.8.8')).toBe('')
  })

  it('收藏夹账号按入口解析，未配置即空（不再回退默认）', () => {
    state.collectionAccounts = { '1.13.23.184': 'acc_c' }
    expect(collectionAccountIdForIngress('1.13.23.184')).toBe('acc_c')
    expect(collectionAccountIdForIngress('119.45.202.128')).toBe('')
  })

  it('删除账号时可以从两张表里摘干净，且不影响其他账号', () => {
    state.activeAccounts = { '1.13.23.184': 'acc_a', '119.45.202.128': 'acc_b' }
    state.collectionAccounts = { '1.13.23.184': 'acc_a', '119.45.202.128': 'acc_c' }

    releaseAccountFromBindings('acc_a')

    expect(state.activeAccounts).toEqual({ '119.45.202.128': 'acc_b' })
    expect(state.collectionAccounts).toEqual({ '119.45.202.128': 'acc_c' })
  })

  it('写入与清除绑定只影响单个入口', () => {
    setAccountBinding('active', '1.13.23.184', 'acc_a')
    setAccountBinding('active', '119.45.202.128', 'acc_b')
    expect(findAccountBindings('acc_b')).toEqual([{ role: 'active', ingressKey: '119.45.202.128' }])

    setAccountBinding('active', '119.45.202.128', null)
    expect(activeAccountIdForIngress('119.45.202.128')).toBe('')
    expect(activeAccountIdForIngress('1.13.23.184')).toBe('acc_a')
  })
})
