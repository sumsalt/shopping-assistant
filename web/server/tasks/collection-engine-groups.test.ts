import { describe, expect, it, vi } from 'vitest'

/** 可变的运行设置：每个用例直接改这张表 */
const state = vi.hoisted(() => ({
  settings: {
    collectionAccountId: '',
    collectionAccounts: {} as Record<string, string>,
  },
}))

vi.mock('../utils/settingsStore', () => ({
  getRuntimeSettings: () => ({
    proxyUrl: '',
    proxyEnabled: false,
    collectionAccountId: state.settings.collectionAccountId,
    collectionAccounts: state.settings.collectionAccounts,
    gateIpIntervalMs: 2000,
    gateUidIntervalMs: 2000,
    gateWindows: [],
  }),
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
  state.settings.collectionAccountId = ''
  state.settings.collectionAccounts = {}
}

describe('收藏夹按账号分组', () => {
  it('IP 专属账号优先，未配置的 IP 回退默认账号', () => {
    reset()
    state.settings.collectionAccountId = 'acc_default'
    state.settings.collectionAccounts = { '1.13.23.184': 'acc_main' }

    expect(collectionAccountIdForIngress('1.13.23.184')).toBe('acc_main')
    expect(collectionAccountIdForIngress('119.45.202.128')).toBe('acc_default')
    expect(collectionAccountIdForIngress('')).toBe('acc_default')
  })

  it('没有专属配置也没有默认账号时返回空', () => {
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

  it('多个入口回退到同一默认账号时共用同一个引擎，避免互相清理收藏', () => {
    reset()
    state.settings.collectionAccountId = 'acc_default'
    state.settings.collectionAccounts = { '1.13.23.184': 'acc_main' }

    // 未传账号 → 默认账号；显式传默认账号 → 同一个分组
    expect(getCollectionEngine()).toBe(getCollectionEngine('acc_default'))
    // 配置了专属账号的入口走独立分组
    expect(getCollectionEngine(collectionAccountIdForIngress('1.13.23.184'))).not.toBe(
      getCollectionEngine()
    )

    expect(hasCollectionSubscriptions('acc_default')).toBe(false)
  })
})
