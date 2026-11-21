/**
 * 启动时下发闸门配置
 *
 * 闸门默认间隔与分时段窗口存在 settings 表里，进程重启后需要重新下发到运行时，
 * 否则会退回代码默认值。保存设置时由 /api/settings 立即下发；这里覆盖「重启后」场景。
 */

import { configureRequestGate } from '@core'
import { getRuntimeSettings } from '../utils/settingsStore'

export default defineNitroPlugin(() => {
  try {
    const settings = getRuntimeSettings()
    configureRequestGate({
      ipIntervalMs: settings.gateIpIntervalMs,
      uidIntervalMs: settings.gateUidIntervalMs,
      windows: settings.gateWindows,
    })
    console.log(
      `[Gate] 已加载闸门配置：默认 IP ${settings.gateIpIntervalMs}ms / 账户 ${settings.gateUidIntervalMs}ms，时段 ${settings.gateWindows.length} 段`
    )
  } catch (error) {
    console.error('[Gate] 加载闸门配置失败，使用默认值:', error)
  }
})
