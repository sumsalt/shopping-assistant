/**
 * 保存运行设置（当前账号 / 代理 / 收藏夹账号 / 闸门）
 * POST /api/settings
 *
 * 设置页的账号与入口绑定统一走这里：当前账号、收藏夹账号都按入口（公网 IP）保存，
 * 只有本次请求的公网 IP 会变，其他入口的配置不受影响。
 * 校验与副作用顺序都在 `utils/settingsService.ts`；这里只做 HTTP 编解码。
 */

import { readBody } from 'h3'
import { createSuccessResponse, createErrorResponse, ErrorCode } from '../utils/response'
import { defineApiHandler } from '../utils/apiHandler'
import { resolveIngress } from '../utils/networkAddresses'
import { saveSettings } from '../utils/settingsService'

export default defineApiHandler(
  '保存运行设置',
  async (event, user) => {
    const body = await readBody(event)
    const ingress = await resolveIngress(event)
    return createSuccessResponse(saveSettings(user.username, body, ingress))
  },
  {
    // 数据库写入等基础设施异常统一脱敏，避免把底层错误抛给前端
    onError: error => {
      console.error('[Settings] 保存运行设置失败:', error)
      return createErrorResponse(ErrorCode.UNKNOWN_ERROR, '保存失败')
    },
  }
)
