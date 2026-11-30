import type { ApiResponse, ActiveAccountSummary, GateWindowSetting } from '@/types'
import { accountDisplayName } from '@/utils/accountName'

/**
 * 系统配置组合式函数
 *
 * 当前账号与代理都保存在服务端：
 *   - 选账号只提交账号 id，服务端标记 is_active，后续请求自动使用
 *   - 代理写入服务端运行设置，影响的是服务器出网
 * 前端不再持有或回传抓包参数。
 */

/** 账号下拉项（列表接口返回的脱敏结构） */
interface AccountOption {
  id: string
  phone: string
  uin: string
  hasRequestProfile: boolean
  requestChannel: 'wx' | 'app' | null
  requestParamCount: number
  /** 已占用的入口公网 IP（未绑定为空） */
  boundIngress?: string
  /** 占用角色 */
  boundRole?: 'active' | 'collection'
}

export const useConfig = () => {
  const configStore = useConfigStore()
  const toast = useToast()
  const router = useRouter()

  /** 表单里闸门间隔用「秒」，提交/读取时与毫秒互转 */
  interface GateWindowForm {
    start: string
    end: string
    ipSeconds: number
    uidSeconds: number
    enabled: boolean
  }
  interface ServerAddress {
    name: string
    address: string
    publicIp: string
  }
  interface ConfigForm {
    proxyUrl: string
    proxyEnabled: boolean
    /** 当前入口的收藏夹账号；空字符串表示该入口不配置 */
    collectionAccountId: string
    gateIpSeconds: number
    gateUidSeconds: number
    gateWindows: GateWindowForm[]
  }

  const msToSec = (ms: number): number => Math.round((Number(ms) || 0) / 100) / 10
  const secToMs = (sec: number): number => Math.round((Number(sec) || 0) * 1000)

  const formData = ref<ConfigForm>({
    proxyUrl: '',
    proxyEnabled: false,
    collectionAccountId: '',
    gateIpSeconds: 2,
    gateUidSeconds: 2,
    gateWindows: [],
  })

  const formErrors = ref<Record<string, string>>({})
  const isSaving = ref(false)
  const isResetting = ref(false)

  const accountList = ref<AccountOption[]>([])
  const serverAddresses = ref<ServerAddress[]>([])
  const isLoadingAddresses = ref(false)
  const selectedAccountId = ref('')
  const isLoadingAccounts = ref(false)
  const isSwitchingAccount = ref(false)

  const activeAccount = computed(() => configStore.activeAccount)

  /** 用服务端状态初始化表单 */
  const initFormData = () => {
    formData.value = {
      proxyUrl: configStore.proxyUrl || '',
      proxyEnabled: Boolean(configStore.proxyEnabled),
      collectionAccountId: configStore.collectionAccountId || '',
      gateIpSeconds: msToSec(configStore.gateIpIntervalMs || 2000),
      gateUidSeconds: msToSec(configStore.gateUidIntervalMs || 2000),
      gateWindows: (configStore.gateWindows || []).map(w => ({
        start: w.start,
        end: w.end,
        ipSeconds: msToSec(w.ipMs),
        uidSeconds: msToSec(w.uidMs),
        enabled: w.enabled !== false,
      })),
    }
    formErrors.value = {}
    selectedAccountId.value = configStore.activeAccount?.id || ''
  }

  /** 拉取可选账号 */
  const fetchAccounts = async (): Promise<void> => {
    isLoadingAccounts.value = true
    try {
      const response = await $fetch<ApiResponse<{ accounts: AccountOption[] }>>('/api/accounts/list')
      if (response.success && response.data) {
        accountList.value = response.data.accounts
      } else {
        toast.error(response.error?.message || '加载账号列表失败')
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载账号列表失败')
    } finally {
      isLoadingAccounts.value = false
    }
  }

  /** 拉取本机网卡（用于展示当前入口对应的网卡与公网 IP） */
  const fetchServerAddresses = async (refresh = false): Promise<void> => {
    isLoadingAddresses.value = true
    try {
      const response = await $fetch<ApiResponse<{ addresses: ServerAddress[] }>>(
        `/api/network/addresses${refresh ? '?refresh=1' : ''}`
      )
      if (response.success && response.data) {
        serverAddresses.value = response.data.addresses
      }
    } catch {
      // 静默：网卡列表拿不到时只是少一处展示
    } finally {
      isLoadingAddresses.value = false
    }
  }

  /**
   * 把选中的账号设为当前账号
   *
   * 只提交 id；账号快照留在服务端，不再取回浏览器。
   */
  const selectAccount = async (): Promise<void> => {
    const id = selectedAccountId.value
    isSwitchingAccount.value = true
    try {
      const result = await configStore.setActiveAccount(id || null)
      if (!result.ok) {
        toast.error(result.message || '切换当前账号失败')
        return
      }

      if (!id) {
        toast.success('已恢复匿名模式')
        return
      }

      // 绑定关系变了：刷新账号列表，让下拉里的「已绑定 / 需先解除」标记同步
      await fetchAccounts()

      const current: ActiveAccountSummary | null = configStore.activeAccount
      if (current && !current.hasRequestProfile) {
        toast.warning('该账号还没有抓包信息，请求仍走默认匿名参数')
      } else if (current && !current.hasCredential) {
        toast.warning('该账号的抓包缺少 uid/token，只能用于库存查询与 Tab 监控')
      } else {
        const egress = configStore.ingress?.publicIp
        toast.success(
          `已切换为「${current ? accountDisplayName(current) : id}」` +
            (egress ? `，出口 IP 已绑定为 ${egress}` : '')
        )
      }
    } finally {
      isSwitchingAccount.value = false
    }
  }

  /** 取消选择，回到匿名模式 */
  const clearActiveAccount = async (): Promise<void> => {
    selectedAccountId.value = ''
    const result = await configStore.clearActiveAccount()
    if (result.ok) {
      toast.info('已恢复匿名模式')
    } else {
      toast.error(result.message || '操作失败，请重试')
    }
  }

  /** 保存运行设置（代理 + 收藏夹监控账号） */
  const saveConfig = async (): Promise<boolean> => {
    isSaving.value = true
    try {
      const gateWindows: GateWindowSetting[] = formData.value.gateWindows.map(w => ({
        start: w.start,
        end: w.end,
        ipMs: secToMs(w.ipSeconds),
        uidMs: secToMs(w.uidSeconds),
        enabled: w.enabled !== false,
      }))
      const result = await configStore.saveSettings({
        proxyUrl: formData.value.proxyUrl.trim(),
        proxyEnabled: Boolean(formData.value.proxyEnabled),
        collectionAccountId: formData.value.collectionAccountId.trim(),
        gateIpIntervalMs: secToMs(formData.value.gateIpSeconds),
        gateUidIntervalMs: secToMs(formData.value.gateUidSeconds),
        gateWindows,
      })
      if (!result.ok) {
        toast.error(result.message || '配置保存失败')
        return false
      }
      // 收藏夹账号保存后绑定关系会变，刷新一次账号列表
      await fetchAccounts()
      toast.success('配置保存成功')
      return true
    } finally {
      isSaving.value = false
    }
  }

  /** 重置：清除代理与当前账号 */
  const resetConfig = async (): Promise<void> => {
    isResetting.value = true
    try {
      // 重置只影响「当前入口」：清掉这个 IP 的收藏夹账号与当前账号，
      // 其他入口的配置保持不变。
      const result = await configStore.saveSettings({
        proxyUrl: '',
        proxyEnabled: false,
        collectionAccountId: '',
        gateIpIntervalMs: 2000,
        gateUidIntervalMs: 2000,
        gateWindows: [],
      })
      if (!result.ok) {
        toast.error(result.message || '配置重置失败')
        return
      }
      await configStore.clearActiveAccount()
      initFormData()
      toast.info('配置已重置')
    } finally {
      isResetting.value = false
    }
  }

  /** 检查是否已选择当前账号 */
  const ensureConfigured = (redirectPath?: string): boolean => {
    if (!configStore.isConfigured) {
      toast.warning('请先选择当前账号')
      router.push({
        path: '/settings',
        query: redirectPath ? { redirect: redirectPath } : undefined,
      })
      return false
    }
    return true
  }

  // 挂载后再读服务端状态：SSR 阶段拿不到会话对应的账号
  if (import.meta.client) {
    onMounted(async () => {
      await configStore.load()
      initFormData()
      fetchAccounts()
      fetchServerAddresses()
    })
  }

  return {
    formData,
    formErrors,
    isSaving,
    isResetting,
    accountList,
    serverAddresses,
    isLoadingAddresses,
    fetchServerAddresses,
    selectedAccountId,
    isLoadingAccounts,
    isSwitchingAccount,
    activeAccount,
    isConfigured: computed(() => configStore.isConfigured),
    initFormData,
    fetchAccounts,
    selectAccount,
    clearActiveAccount,
    saveConfig,
    resetConfig,
    ensureConfigured,
  }
}
