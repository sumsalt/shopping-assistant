import { h, render, type Component } from 'vue'
import type { ApiResponse, EgressRouteView, NetworkAddress } from '@core/contract'
import EgressCreateDialog from '@/components/ui/EgressCreateDialog.vue'

/**
 * 监控任务创建前的出口确认
 *
 * 在代理出口入口（?egress=sh 等）创建监控任务时，弹二次确认：
 * - 仍用代理出口创建：按当前入口/账号绑定的出口创建；
 * - 在主服务器出口创建：给本次创建请求带上 X-Egress 主服务器直连线路 key，
 *   服务端据此切到主服务器入口的当前账号与凭证（Tab 监控优先引导这个选项）。
 * 主服务器直连入口（无 egress 参数或指向直连线路）直接放行，不打扰。
 */

export interface MonitorEgressChoice {
  /** 指定的主服务器出口线路 key；不传表示按当前入口创建 */
  egressKey?: string
}

export interface MonitorEgressConfirmOptions {
  /** 任务类型名称，用于弹窗文案 */
  taskLabel: string
  /** 是否强烈建议主服务器出口（Tab 监控） */
  preferMain?: boolean
  /** 检测通道：收藏夹通道按入口的收藏夹账号出口判断，不看当前下单账号 */
  channel?: 'normal' | 'collection'
}

interface EgressListPayload {
  routes: EgressRouteView[]
}

interface NetworkAddressesPayload {
  addresses: NetworkAddress[]
}

/** 程序化挂载出口确认弹窗，返回用户选择：取消 null / 当前出口 {} / 主服务器出口 { egressKey } */
const showDialog = (props: {
  taskLabel: string
  proxyLabel: string
  mainAvailable: boolean
  preferMain: boolean
  mainKey?: string
}): Promise<MonitorEgressChoice | null> =>
  new Promise(resolve => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    let settled = false
    const settle = (value: MonitorEgressChoice | null) => {
      if (settled) return
      settled = true
      render(null, container)
      container.remove()
      resolve(value)
    }

    const vnode = h(EgressCreateDialog as Component, {
      show: true,
      taskLabel: props.taskLabel,
      proxyLabel: props.proxyLabel,
      mainAvailable: props.mainAvailable,
      preferMain: props.preferMain,
      onCancel: () => settle(null),
      onProxy: () => settle({}),
      onMain: () =>
        settle(props.mainKey ? { egressKey: props.mainKey } : {}),
      'onUpdate:show': (value: boolean) => {
        if (!value) settle(null)
      },
    })

    render(vnode, container)
  })

export const useEgressConfirm = () => {
  const configStore = useConfigStore()

  const loadRoutes = async (): Promise<EgressRouteView[]> => {
    try {
      const response = await $fetch<ApiResponse<EgressListPayload>>('/api/egress/list')
      return response.success && response.data?.routes ? response.data.routes : []
    } catch {
      return []
    }
  }

  /** 本机公网地址：用于在未配置「直连出口线路」时识别主服务器默认入口 key */
  const loadPublicIps = async (): Promise<string[]> => {
    try {
      const response = await $fetch<ApiResponse<NetworkAddressesPayload>>('/api/network/addresses')
      const addresses = response.success ? response.data?.addresses ?? [] : []
      return addresses
        .map(item => String(item.publicIp || '').trim())
        .filter((value, index, list) => Boolean(value) && list.indexOf(value) === index)
    } catch {
      return []
    }
  }

  /**
   * 创建监控任务前调用
   *
   * @returns null 表示用户取消创建；对象表示继续创建（带 egressKey 时按主服务器出口创建）
   */
  const confirmMonitorEgress = async (
    options: MonitorEgressConfirmOptions
  ): Promise<MonitorEgressChoice | null> => {
    if (!configStore.isInitialized) {
      await configStore.load()
    }

    const ingressKey = String(configStore.ingress?.egressKey || '').trim()
    const accountEgressKey = String(configStore.activeAccount?.egressKey || '').trim()

    // 收藏夹通道的执行出口由收藏夹账号决定，跟随入口；普通通道优先看当前账号绑定的出口线路
    const targetKey = options.channel === 'collection' ? ingressKey : accountEgressKey || ingressKey
    // 既没有 egress 入口参数、账号也没绑线路：走主服务器默认出口，直接放行
    if (!targetKey) return {}

    const routes = await loadRoutes()
    const targetRoute = routes.find(route => route.key === targetKey)
    // 直连线路（无 proxyUrl）就是主服务器出口，无需确认；线路不存在时按未知代理出口提醒
    if (targetRoute && !targetRoute.proxyUrl) return {}

    const ingressRoute = ingressKey ? routes.find(route => route.key === ingressKey) : undefined
    const ingressIsProxy = Boolean(ingressKey) && !(ingressRoute && !ingressRoute.proxyUrl)

    // 主服务器出口 key：优先用显式配置的直连出口线路；
    // 没有直连线路时用本机公网 IP（就是不带 ?egress 参数时的默认入口 key）
    let mainKey = routes.find(route => route.enabled && !route.proxyUrl && route.key !== targetKey)?.key
    if (!mainKey) {
      const proxyKeys = new Set(routes.map(route => route.key))
      const proxyIps = new Set(routes.map(route => String(route.expectedIp || '').trim()))
      const publicIps = await loadPublicIps()
      mainKey = publicIps.find(ip => !proxyKeys.has(ip) && !proxyIps.has(ip))
    }

    return await showDialog({
      taskLabel: options.taskLabel,
      proxyLabel: targetRoute?.name?.trim() || targetKey,
      mainAvailable: Boolean(mainKey) && mainKey !== targetKey && ingressIsProxy,
      preferMain: Boolean(options.preferMain),
      ...(mainKey ? { mainKey } : {}),
    })
  }

  return { confirmMonitorEgress }
}
