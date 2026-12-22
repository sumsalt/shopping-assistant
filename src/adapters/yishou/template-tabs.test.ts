/**
 * 活动模板 Tab 列表：
 * - 复用 /template/getNewTemplateH5 端点
 * - 请求体带 templateId，响应取 data.tabList
 * - 匿名也能拉取（不要求登录态）
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ httpPost: vi.fn() }))

vi.mock('../../utils/http', () => ({
  httpPost: mocks.httpPost,
  httpRequest: vi.fn(),
}))

import { YishouAdapter } from './index'
import { TEMPLATE_H5 } from './endpoints'

const templateData = {
  tabList: [
    { tabName: '羽绒服', tabId: '207324', tab_img: '', color_style_id: '' },
    { tabName: '羊毛外套', tabId: '207325', tab_img: '', color_style_id: '' },
  ],
  template_marketing: [
    {
      list: [
        {
          data: [
            {
              coupon_id: '294392',
              condition_goods_amount: '2000',
              reduce_amount: '1100',
            },
          ],
        },
      ],
    },
  ],
}

const callArgs = () =>
  (mocks.httpPost.mock.calls as Array<[string, Record<string, string>, unknown, unknown]>)[0]

beforeEach(() => {
  mocks.httpPost.mockReset()
  mocks.httpPost.mockResolvedValue({ code: '200', msg: 'success', data: templateData })
})

describe('getTemplateTabList', () => {
  it('调用活动模板端点，带 templateId 并解析 tabList', async () => {
    const adapter = new YishouAdapter({ channel: 'app' })
    const result = await adapter.getTemplateTabList('125386')

    const [url, body] = callArgs()
    expect(url).toBe(TEMPLATE_H5)
    expect(body.templateId).toBe('125386')
    expect(result.templateId).toBe('125386')
    expect(result.tabs.map(tab => [tab.tabId, tab.tabName])).toEqual([
      ['207324', '羽绒服'],
      ['207325', '羊毛外套'],
    ])
  })

  it('不在 tabList 里混入同响应的券档位', async () => {
    const adapter = new YishouAdapter({ channel: 'app' })
    const result = await adapter.getTemplateTabList('125386')
    expect(result.tabs.map(tab => tab.tabId)).not.toContain('294392')
  })

  it('接口返回空响应时得到空列表', async () => {
    mocks.httpPost.mockResolvedValue({ code: '200', msg: 'success', data: null })
    const adapter = new YishouAdapter({ channel: 'app' })
    const result = await adapter.getTemplateTabList('125386')
    expect(result.tabs).toEqual([])
  })
})
