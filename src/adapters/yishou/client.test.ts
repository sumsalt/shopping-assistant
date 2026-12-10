/**
 * 适配器客户端的限流分桶
 *
 * 桶必须跟着「这次请求实际带的凭证」走：带 uid+token 进账号桶（5s），
 * 不带进匿名桶（1s）。任务层不参与决策，避免两处口径对不上。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ httpPost: vi.fn(), recordFailure: vi.fn() }))

vi.mock('../../utils/http', () => ({ httpPost: mocks.httpPost }))
vi.mock('../../utils/request-audit', () => ({ recordFailure: mocks.recordFailure }))

import { YishouClient } from './client'

const baseParams = {
  openid: 'oXxx123',
  plat_type: 'wx',
  model: 'iPhone 14 Pro<iPhone15,2>',
  version: '8.0.60',
  version_name: '4.9.0',
}

const authedConfig = {
  uid: '20536811',
  token: 'tok',
  channel: 'wx' as const,
  requestParams: { ...baseParams, uid: '20536811', token: 'tok' },
  requestHeaders: { 'User-Agent': 'Mozilla/5.0 MicroMessenger/8.0.60' },
}

/** 取第 n 次请求的闸门身份 */
const optionsOf = (index = 0) =>
  mocks.httpPost.mock.calls[index]?.[3] as { gate?: { flow?: string; accountKey?: string; localAddress?: string } }

describe('YishouClient 限流分桶', () => {
  beforeEach(() => {
    mocks.httpPost.mockReset()
    mocks.recordFailure.mockReset()
    mocks.httpPost.mockResolvedValue({ code: '200', msg: '', data: {} })
  })

  it('带 uid+token 的请求按账号分桶', async () => {
    await new YishouClient(authedConfig).request('https://example.com/goods')
    expect(optionsOf().gate?.accountKey).toBe('20536811')
  })

  it('凭证被剔除后按匿名分桶', async () => {
    const anonymous = {
      ...authedConfig,
      uid: undefined,
      token: undefined,
      requestParams: { ...baseParams },
    }
    await new YishouClient(anonymous).request('https://example.com/goods')
    expect(optionsOf().gate?.accountKey).toBe('')
  })

  it('只有 uid 没有 token 时仍算匿名', async () => {
    const halfAuth = {
      ...authedConfig,
      token: undefined,
      requestParams: { ...baseParams, uid: '20536811' },
    }
    await new YishouClient(halfAuth).request('https://example.com/goods')
    expect(optionsOf().gate?.accountKey).toBe('')
  })

  it('请求自带业务流标识，默认 manual', async () => {
    await new YishouClient(authedConfig).request('https://example.com/goods')
    expect(optionsOf().gate?.flow).toBe('manual')
  })
})

describe('YishouClient 业务错误审计', () => {
  beforeEach(() => {
    mocks.httpPost.mockReset()
    mocks.recordFailure.mockReset()
  })

  it('code 非 200 的业务错误也计入接口失败', async () => {
    mocks.httpPost.mockResolvedValue({ code: '400', msg: '账号异常，请完成实名认证后再下单', data: null })
    const client = new YishouClient(authedConfig)

    await expect(client.post('https://api.yishouapp.com/order/renew', {})).rejects.toThrow('账号异常')
    expect(mocks.recordFailure).toHaveBeenCalledTimes(1)
    expect(mocks.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ flow: 'manual', accountKey: '20536811' }),
      'https://api.yishouapp.com/order/renew'
    )
  })

  it('带 flow 覆盖时审计按覆盖后的 flow 归类', async () => {
    mocks.httpPost.mockResolvedValue({ code: '500', msg: '服务异常', data: null })
    const client = new YishouClient(authedConfig)

    await expect(client.post('https://api.yishouapp.com/order/renew', {}, 'order.renew')).rejects.toThrow('服务异常')
    expect(mocks.recordFailure).toHaveBeenCalledWith(
      expect.objectContaining({ flow: 'order.renew' }),
      'https://api.yishouapp.com/order/renew'
    )
  })

  it('正常 code=200 不记失败', async () => {
    mocks.httpPost.mockResolvedValue({ code: '200', msg: 'success', data: {} })
    await new YishouClient(authedConfig).post('https://api.yishouapp.com/goods')
    expect(mocks.recordFailure).not.toHaveBeenCalled()
  })
})
