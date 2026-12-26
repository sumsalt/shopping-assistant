import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  routes: [] as Array<{ key: string; name: string; proxyUrl: string; expectedIp: string; enabled: boolean; createdAt: Date; updatedAt: Date }>,
}))

vi.mock('./egressStore', () => ({
  listEgressRoutes: () => state.routes,
}))

import {
  canonicalEntryKey,
  entryKeyOfIngress,
  entryKeyOfTask,
  entryLabelOf,
} from './taskEntry'

const route = (key: string, expectedIp: string, name = '') => ({
  key,
  name,
  proxyUrl: 'http://proxy',
  expectedIp,
  enabled: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
})

describe('任务入口归属', () => {
  beforeEach(() => {
    state.routes = [route('sh', '43.143.118.204', '上海 43.143.118.204'), route('nj-1', '1.13.23.184')]
  })

  it('新建任务按 ingress 的 egressKey / publicIp 记录入口', () => {
    expect(entryKeyOfIngress({ egressKey: 'sh', publicIp: 'sh' })).toBe('sh')
    expect(entryKeyOfIngress({ publicIp: '119.45.39.149' })).toBe('119.45.39.149')
    expect(entryKeyOfIngress({ publicIp: '' })).toBe('default')
  })

  it('老任务的入口 IP 归一化成出口线路 key', () => {
    expect(canonicalEntryKey('43.143.118.204')).toBe('sh')
    expect(canonicalEntryKey('1.13.23.184')).toBe('nj-1')
    expect(canonicalEntryKey('119.45.39.149')).toBe('119.45.39.149')
    expect(canonicalEntryKey('')).toBe('default')
  })

  it('任务入口优先 state.entryKey，没有时回退历史字段', () => {
    expect(entryKeyOfTask({ state: { entryKey: 'nj-1' } })).toBe('nj-1')
    expect(
      entryKeyOfTask({ state: { collection: { entryIp: '43.143.118.204' } } })
    ).toBe('sh')
    expect(entryKeyOfTask({ state: {}, secret: { egressKey: 'nj-1' } as never })).toBe('nj-1')
    expect(entryKeyOfTask({ state: {} })).toBe('default')
    // 显式 entryKey 优先于老字段
    expect(
      entryKeyOfTask({
        state: { entryKey: 'sh', collection: { entryIp: '1.13.23.184' } },
      })
    ).toBe('sh')
  })

  it('入口展示名优先线路名称，否则显示 key', () => {
    expect(entryLabelOf('sh')).toBe('上海 43.143.118.204')
    expect(entryLabelOf('nj-1')).toBe('nj-1')
    expect(entryLabelOf('119.45.39.149')).toBe('119.45.39.149')
    expect(entryLabelOf('default')).toBe('默认入口')
  })
})
