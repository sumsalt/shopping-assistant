/**
 * 读取运行设置
 * GET /api/settings
 */

import { createSuccessResponse } from '../utils/response'
import { defineApiHandler } from '../utils/apiHandler'
import { resolveIngress } from '../utils/networkAddresses'
import { getSettingsView } from '../utils/settingsService'

export default defineApiHandler('读取运行设置', async (event, user) => {
  const ingress = await resolveIngress(event)
  return createSuccessResponse(getSettingsView(user.username, ingress))
})
