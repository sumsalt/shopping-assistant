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
  DEFAULT_INGRESS_KEY,
} = await import('./collection-engine-service')

const reset = () => {
  state.settings.collectionAccountId = ''
  state.settings.collectionAccounts = {}
}

describe('收藏夹按入口分组', () => {
  it('IP 专属账号优先，未配置的 IP 回退默认账号', () => {
    reset()
    state.settings.collectionAccountId = 'acc_default'
    state.settings.collectionAccounts = { '1.13.23.184': 'acc_main' }

    expect(collectionAccountIdForIngress('1.13.23.184')).toBe('acc_main')
    expect(collectionAccountIdForIngress('119.45.202.128')).toBe('acc_default')
    // 未识别到入口时的 default 组同样回退默认账号
    expect(collectionAccountIdForIngress('')).toBe('acc_default')
  })

  it('没有专属配置也没有默认账号时返回空', () => {
    reset()
    expect(collectionAccountIdForIngress('1.1.1.1')).toBe('')
  })

  it('不同入口拿到不同的引擎实例，订阅互不影响', () => {
    reset()
    const a = getCollectionEngine('1.13.23.184')
    const b = getCollectionEngine('119.45.202.128')
    const fallback = getCollectionEngine()

    expect(a).not.toBe(b)
    expect(fallback).toBe(getCollectionEngine(DEFAULT_INGRESS_KEY))

    a.subscribe('PN1', 'task-a', () => {})
    b.subscribe('PN2', 'task-b', () => {})

    expect(hasCollectionSubscriptions('1.13.23.184')).toBe(true)
    expect(hasCollectionSubscriptions('119.45.202.128')).toBe(true)
    expect(hasCollectionSubscriptions('8.8.8.8')).toBe(false)

    a.unsubscribe('PN1', 'task-a')
    expect(hasCollectionSubscriptions('1.13.23.184')).toBe(false)
    expect(hasCollectionSubscriptions('119.45.202.128')).toBe(true)
    b.unsubscribe('PN2', 'task-b')
    expect(hasCollectionSubscriptions()).toBe(false)
  })
})
