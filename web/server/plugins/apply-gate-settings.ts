/**
 * 启动时下发闸门配置
 *
 * 闸门默认间隔、分时段窗口与「出口别名表」存在 settings 表 / 网卡信息里，
 * 进程重启后需要重新下发到运行时，否则会退回代码默认值。
 * 保存设置时由 /api/settings 立即下发；这里覆盖「重启后」场景。
 */

import { configureRequestGate } from '@core'
import { buildEgressAliases } from '../utils/networkAddresses'
import { getRuntimeSettings } from '../utils/settingsStore'

export default defineNitroPlugin(async () => {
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

  // 出口别名：把「默认路由」和「绑定同一条出口的网卡地址」合并进同一个 IP 桶。
  // 不合并会被拆成两个桶，实际放行速率翻倍，等于绕过限流。
  try {
    const ipAliases = await buildEgressAliases()
    configureRequestGate({ ipAliases })
    const merged = Object.keys(ipAliases).length
    console.log(
      merged > 0
        ? `[Gate] 出口别名：${JSON.stringify(ipAliases)}（同出口共用一个 IP 桶）`
        : '[Gate] 未识别到可合并的出口，IP 桶按网卡地址区分'
    )
  } catch (error) {
    // 探测失败不阻塞启动：退化为按网卡地址分桶，行为与加别名前一致
    console.error('[Gate] 出口别名探测失败，按网卡地址分桶:', error)
  }
})
