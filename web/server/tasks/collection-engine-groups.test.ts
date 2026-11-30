import { describe, expect, it, vi } from 'vitest'

/** 可变的运行设置：每个用例直接改这两张映射 */
const state = vi.hoisted(() => ({
  settings: {
    activeAccounts: {} as Record<string, string>,
    collectionAccounts: {} as Record<string, string>,
  },
}))

vi.mock('../utils/settingsStore', () => ({
  getRuntimeSettings: () => ({
    proxyUrl: '',
    proxyEnabled: false,
    activeAccounts: state.settings.activeAccounts,
    collectionAccounts: state.settings.collectionAccounts,
    gateIpIntervalMs: 2000,
    gateUidIntervalMs: 2000,
    gateWindows: [],
  }),
  saveRuntimeSettings: () => ({}),
}))

vi.mock('../utils/accountStore', () => ({
  getAccount: () => null,
}))

const {
  collectionAccountIdForIngress,
  getCollectionEngine,
  hasCollectionSubscriptions,
} = await import('./collection-engine-service')

const reset = () => {
  state.settings.activeAccounts = {}
  state.settings.collectionAccounts = {}
}

describe('收藏夹按账号分组', () => {
  it('每个入口只认自己的收藏夹账号，不再回退全局默认', () => {
    reset()
    state.settings.collectionAccounts = { '1.13.23.184': 'acc_main' }

    expect(collectionAccountIdForIngress('1.13.23.184')).toBe('acc_main')
    expect(collectionAccountIdForIngress('119.45.202.128')).toBe('')
    expect(collectionAccountIdForIngress('')).toBe('')
  })

  it('没有配置的入口返回空', () => {
    reset()
    expect(collectionAccountIdForIngress('1.1.1.1')).toBe('')
  })

  it('不同账号拿到不同引擎，订阅互不影响', () => {
    reset()
    const a = getCollectionEngine('acc_a')
    const b = getCollectionEngine('acc_b')
    expect(a).not.toBe(b)

    a.subscribe('PN1', 'task-a', () => {})
    b.subscribe('PN2', 'task-b', () => {})

    expect(hasCollectionSubscriptions('acc_a')).toBe(true)
    expect(hasCollectionSubscriptions('acc_b')).toBe(true)
    expect(hasCollectionSubscriptions('acc_c')).toBe(false)

    a.unsubscribe('PN1', 'task-a')
    expect(hasCollectionSubscriptions('acc_a')).toBe(false)
    expect(hasCollectionSubscriptions('acc_b')).toBe(true)
    b.unsubscribe('PN2', 'task-b')
    expect(hasCollectionSubscriptions()).toBe(false)
  })

  it('未配置入口的任务落在 default 分组，不会复用其他入口的账号', () => {
    reset()
    state.settings.collectionAccounts = { '1.13.23.184': 'acc_main' }

    expect(getCollectionEngine()).toBe(getCollectionEngine('default'))
    expect(getCollectionEngine()).not.toBe(getCollectionEngine('acc_main'))
    expect(hasCollectionSubscriptions('default')).toBe(false)
  })
})
