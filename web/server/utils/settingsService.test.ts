import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  settings: {
    proxyUrl: '',
    proxyEnabled: false,
    activeAccounts: {} as Record<string, string>,
    collectionAccounts: {} as Record<string, string>,
    gateIpIntervalMs: 2000,
    gateUidIntervalMs: 2000,
    gateWindows: [] as Array<{ start: string; end: string; ipMs: number; uidMs: number; enabled: boolean }>,
  },
  accounts: new Map<string, Record<string, unknown>>(),
  conflict: null as string | null,
  calls: [] as string[],
}))

vi.mock('./settingsStore', () => ({
  getRuntimeSettings: () => state.settings,
  saveRuntimeSettings: (input: Partial<typeof state.settings>) => {
    state.calls.push('save')
    Object.assign(state.settings, input)
    return state.settings
  },
}))

vi.mock('./accountStore', () => ({
  getAccount: (id: string) => state.accounts.get(id) ?? null,
  setAccountLocalAddress: (id: string, address: string) => {
    state.calls.push(`local:${id}:${address}`)
    return true
  },
}))

vi.mock('./accountBindings', () => ({
  activeAccountIdForIngress: (key: string) => state.settings.activeAccounts[key] || '',
  collectionAccountIdForIngress: (key: string) => state.settings.collectionAccounts[key] || '',
  checkAccountBinding: () => state.conflict,
}))

vi.mock('./accountMask', () => ({
  accountLabel: (record: { title?: string; phone?: string }) => record.title || record.phone || '',
  toAccountView: (record: { id: string }) => ({ id: record.id }),
}))

vi.mock('@core', () => ({
  hasProfileCredential: (profile: { params?: Record<string, string> } | null) =>
    Boolean(profile?.params?.uid && profile?.params?.token),
  configureRequestGate: () => {
    state.calls.push('gate')
  },
}))

vi.mock('../tasks/collection-engine-service', () => ({
  syncCollectionEngine: () => {
    state.calls.push('sync')
  },
}))

const { parseSettingsInput, saveSettings, getSettingsView } = await import('./settingsService')
const { TaskApiError } = await import('../tasks/engine/types')

const ingress = { publicIp: '1.13.23.184', localAddress: '10.206.0.4' }

beforeEach(() => {
  state.settings = {
    proxyUrl: '',
    proxyEnabled: false,
    activeAccounts: {},
    collectionAccounts: {},
    gateIpIntervalMs: 2000,
    gateUidIntervalMs: 2000,
    gateWindows: [],
  }
  state.accounts = new Map()
  state.conflict = null
  state.calls = []
  state.accounts.set('acc_a', {
    id: 'acc_a',
    userId: 'u1',
    phone: '13800001234',
    title: '',
    requestProfile: { channel: 'app', params: { uid: '1', token: 't' }, headers: {} },
  })
  state.accounts.set('acc_other', {
    id: 'acc_other',
    userId: 'u2',
    phone: '13900005678',
    title: '他人账号',
    requestProfile: null,
  })
})

describe('parseSettingsInput', () => {
  it('拒绝非对象请求体', () => {
    expect(() => parseSettingsInput('u1', null, '1.13.23.184')).toThrow(TaskApiError)
    expect(() => parseSettingsInput('u1', [], '1.13.23.184')).toThrow(TaskApiError)
    expect(() => parseSettingsInput('u1', 'x', '1.13.23.184')).toThrow(TaskApiError)
  })

  it('代理与闸门参数做边界校验', () => {
    expect(() => parseSettingsInput('u1', { proxyUrl: 'x'.repeat(2049) }, '1.13.23.184')).toThrow(
      '代理地址格式错误'
    )
    expect(() => parseSettingsInput('u1', { gateIpIntervalMs: -1 }, '1.13.23.184')).toThrow(
      '闸门默认 IP 间隔须在 0~3600000 毫秒之间'
    )
    expect(() =>
      parseSettingsInput('u1', { gateWindows: [{ start: '25:00', end: '26:00', ipMs: 0, uidMs: 0 }] }, '1.13.23.184')
    ).toThrow('闸门时段时间超出范围')
    expect(() =>
      parseSettingsInput('u1', { gateWindows: [{ start: '10:00', end: '12:00', ipMs: 1000, uidMs: 2000 }] }, '1.13.23.184')
    ).not.toThrow()
  })

  it('当前账号只改本入口映射并返回要绑定出口的账号', () => {
    state.settings.activeAccounts = { '119.45.202.128': 'acc_other' }
    const parsed = parseSettingsInput('u1', { activeAccountId: 'acc_a' }, '1.13.23.184')
    expect(parsed.input.activeAccounts).toEqual({
      '119.45.202.128': 'acc_other',
      '1.13.23.184': 'acc_a',
    })
    expect(parsed.activeAccountToBind).toBe('acc_a')

    const cleared = parseSettingsInput('u1', { activeAccountId: '' }, '1.13.23.184')
    expect(cleared.input.activeAccounts).toEqual({ '119.45.202.128': 'acc_other' })
    expect(cleared.activeAccountToBind).toBe('')
  })

  it('拒绝他人的账号与被其他入口占用的账号', () => {
    expect(() => parseSettingsInput('u1', { activeAccountId: 'acc_other' }, '1.13.23.184')).toThrow(
      '无权使用此账号'
    )
    state.conflict = '该账号已是 119.45.202.128 的当前账号'
    expect(() => parseSettingsInput('u1', { activeAccountId: 'acc_a' }, '1.13.23.184')).toThrow(
      '该账号已是 119.45.202.128 的当前账号'
    )
  })

  it('收藏夹账号必须带登录态，且冲突时拒绝', () => {
    state.accounts.set('acc_noauth', {
      id: 'acc_noauth',
      userId: 'u1',
      phone: '13700000000',
      title: '无登录态',
      requestProfile: null,
    })
    expect(() =>
      parseSettingsInput('u1', { collectionAccountId: 'acc_noauth' }, '1.13.23.184')
    ).toThrow('收藏夹账号缺少登录态')
    const parsed = parseSettingsInput('u1', { collectionAccountId: 'acc_a' }, '1.13.23.184')
    expect(parsed.input.collectionAccounts).toEqual({ '1.13.23.184': 'acc_a' })
    expect(parsed.collectionAccountToBind).toBe('acc_a')
  })
})

describe('saveSettings 与响应构造', () => {
  it('按「落映射 → 改出口 → 下发闸门 → 同步收藏夹引擎」顺序执行', () => {
    const result = saveSettings(
      'u1',
      {
        activeAccountId: 'acc_a',
        collectionAccountId: 'acc_a',
        gateIpIntervalMs: 3000,
      },
      ingress
    )
    expect(state.calls).toEqual([
      'save',
      'local:acc_a:10.206.0.4',
      'local:acc_a:10.206.0.4',
      'gate',
      'sync',
    ])
    expect(result).toMatchObject({
      activeAccountId: 'acc_a',
      collectionAccountId: 'acc_a',
      effectiveCollectionAccountId: 'acc_a',
      gateIpIntervalMs: 3000,
      ingress,
      account: { id: 'acc_a' },
    })
  })

  it('读取设置不暴露内部的全量入口映射，且未命中入口时收藏夹账号为空', () => {
    state.settings.activeAccounts = { [ingress.publicIp]: 'acc_a' }
    state.settings.collectionAccounts = { '119.45.202.128': 'acc_other' }
    const view = getSettingsView('u1', ingress)
    expect(view).not.toHaveProperty('activeAccounts')
    expect(view).not.toHaveProperty('collectionAccounts')
    expect(view.activeAccountId).toBe('acc_a')
    expect(view.collectionAccountId).toBe('')
  })
})
