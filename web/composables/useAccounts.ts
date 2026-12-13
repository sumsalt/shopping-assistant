/**
 * 账号管理组合式函数
 */

import { ref } from 'vue'
import type { ApiResponse, RequestProfile, RequestChannel } from '@/types'

/** 账号记录（列表接口返回的脱敏结构） */
export interface AccountItem {
  id: string
  phone: string
  /** 显示标题；为空时展示手机号 */
  title: string
  uin: string
  remark: string
  /** 出口网卡绑定的本机 IP（多公网 IP 场景） */
  localAddress: string
  hasPassword: boolean
  hasToken: boolean
  passwordMask: string
  tokenMask: string
  /** 账号标签 */
  isVerified: boolean
  isNewUser: boolean
  hasOrdered: boolean
  /** 是否标记为异常账号（登录失效 / 风控 / 需实名等） */
  isAbnormal: boolean
  /** 是否为当前使用账号 */
  isActive: boolean
  /** 已占用的入口公网 IP（未绑定为空；优先返回「其他入口」的那条） */
  boundIngress?: string
  /** 占用角色：当前账号 / 收藏夹账号 */
  boundRole?: 'active' | 'collection'
  /** 是否具备登录态（uid + token） */
  hasCredential: boolean
  /** 是否保存了抓包请求快照 */
  hasRequestProfile: boolean
  /** 抓包通道 */
  requestChannel: RequestChannel | null
  /** 抓包里的请求路径（仅展示） */
  requestPath?: string
  /** 公共参数（token 已打码） */
  requestParams: Record<string, string>
  /** 关键请求头 */
  requestHeaders: Record<string, string>
  /** 公共参数个数 */
  requestParamCount: number
  createdAt: string
  updatedAt: string
}

/** 新增 / 更新入参 */
export interface AccountPayload {
  phone: string
  /** 显示标题；留空则卡片标题回退显示手机号 */
  title?: string
  password?: string
  uin?: string
  token?: string
  remark?: string
  /** 出口网卡 IP；空字符串表示走系统默认路由 */
  localAddress?: string
  isVerified?: boolean
  isNewUser?: boolean
  hasOrdered?: boolean
  /** 异常账号标记 */
  isAbnormal?: boolean
  /**
   * 完整抓包请求快照：
   * - 不传：更新时保持原值
   * - null：清空
   * - 对象：整体替换
   */
  requestProfile?: RequestProfile | null
}

/** 可读取明文的字段 */
export type RevealField = 'password' | 'token'

/** API 响应 */
/** 提交结果 */
export interface AccountSubmitResult {
  success: boolean
  error?: string
}

/** 登录态自检结果 */
export interface AccountVerifyResult {
  ok: boolean
  /** 服务端返回的用户 ID */
  uid: string
  nickname: string
  /** 直接展示的结论 */
  message: string
}

/** 服务器网卡地址（出口 IP 下拉候选） */
export interface NetworkAddress {
  name: string
  address: string
  netmask: string
  mac: string
  publicIp: string
}

/** 补零 */
const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * 格式化时间（固定格式，避免服务端 / 客户端本地化差异导致水合不一致）
 */
export const formatAccountTime = (input?: string): string => {
  if (!input) {
    return ''
  }
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const now = new Date()
  const datePart =
    date.getFullYear() === now.getFullYear()
      ? `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return `${datePart} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export const useAccounts = () => {
  const toast = useToast()

  const accounts = ref<AccountItem[]>([])
  const total = ref(0)
  const isLoading = ref(true)
  const isSubmitting = ref(false)
  /** 正在校验登录态的账号 id */
  const verifyingId = ref('')
  const error = ref<string | null>(null)

  /** 服务器网卡地址（出口 IP 下拉候选） */
  const networkAddresses = ref<NetworkAddress[]>([])
  /** 拉取服务器网卡列表；失败时保持空数组，页面会提示手动填写 */
  const fetchNetworkAddresses = async (): Promise<void> => {
    try {
      const response = await $fetch<ApiResponse<{ addresses: NetworkAddress[] }>>(
        '/api/network/addresses'
      )
      if (response.success && response.data) {
        networkAddresses.value = response.data.addresses
      }
    } catch {
      // 静默降级：网卡列表拉不到时下拉只剩「默认路由」项
      networkAddresses.value = []
    }
  }

  /** 拉取账号列表 */
  const fetchAccounts = async (): Promise<void> => {
    isLoading.value = true
    error.value = null

    try {
      const response = await $fetch<ApiResponse<{ accounts: AccountItem[]; total: number }>>(
        '/api/accounts/list'
      )
      if (response.success && response.data) {
        accounts.value = response.data.accounts
        total.value = response.data.total
      } else {
        const message = response.error?.message || '加载账号列表失败'
        error.value = message
        toast.error(message)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '网络请求失败'
      error.value = message
      toast.error(message)
    } finally {
      isLoading.value = false
    }
  }

  /** 新增账号 */
  const createAccount = async (payload: AccountPayload): Promise<AccountSubmitResult> => {
    isSubmitting.value = true

    try {
      const response = await $fetch<ApiResponse<{ account: AccountItem }>>('/api/accounts/create', {
        method: 'POST',
        body: payload,
      })

      if (!response.success) {
        return { success: false, error: response.error?.message || '保存失败' }
      }

      await fetchAccounts()
      toast.success('账号已添加')
      return { success: true }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : '网络请求失败' }
    } finally {
      isSubmitting.value = false
    }
  }

  /** 更新账号 */
  const updateAccount = async (
    id: string,
    payload: AccountPayload
  ): Promise<AccountSubmitResult> => {
    isSubmitting.value = true

    try {
      const response = await $fetch<ApiResponse<{ account: AccountItem }>>('/api/accounts/update', {
        method: 'POST',
        body: { id, ...payload },
      })

      if (!response.success) {
        return { success: false, error: response.error?.message || '保存失败' }
      }

      await fetchAccounts()
      toast.success('已保存修改')
      return { success: true }
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : '网络请求失败' }
    } finally {
      isSubmitting.value = false
    }
  }

  /**
   * 密码登录
   *
   * 用手机号 + 密码直接向一手换 uid / token，设备信息由服务端随机生成。
   * 同一手机号已有账号时会更新该账号，不新增记录。
   *
   * 不传密码时由服务端复用账号已保存的密码（列表里的「登录」按钮走这条）。
   */
  const loginWithPassword = async (payload: {
    phone: string
    password?: string
    title?: string
    remark?: string
  }): Promise<AccountSubmitResult & { created?: boolean }> => {
    isSubmitting.value = true

    try {
      const response = await $fetch<ApiResponse<{ account: AccountItem; created: boolean }>>(
        '/api/accounts/login',
        { method: 'POST', body: payload }
      )

      if (!response.success) {
        const message = response.error?.message || '登录失败'
        toast.error(message)
        return { success: false, error: message }
      }

      await fetchAccounts()
      const created = Boolean(response.data?.created)
      toast.success(created ? '登录成功，账号已添加' : '登录成功，已更新账号')
      return { success: true, created }
    } catch (err) {
      const message = err instanceof Error ? err.message : '网络请求失败'
      toast.error(message)
      return { success: false, error: message }
    } finally {
      isSubmitting.value = false
    }
  }

  /** 删除账号 */
  const deleteAccount = async (id: string): Promise<AccountSubmitResult> => {
    try {
      const response = await $fetch<ApiResponse<{ id: string }>>('/api/accounts/delete', {
        method: 'DELETE',
        query: { id },
      })

      if (!response.success) {
        const message = response.error?.message || '删除失败'
        toast.error(message)
        return { success: false, error: message }
      }

      accounts.value = accounts.value.filter(item => item.id !== id)
      total.value = accounts.value.length
      toast.success('账号已删除')
      return { success: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : '网络请求失败'
      toast.error(message)
      return { success: false, error: message }
    }
  }

  /** 读取凭据明文（点「显示」时调用） */
  const revealField = async (id: string, field: RevealField): Promise<string | null> => {
    try {
      const response = await $fetch<ApiResponse<{ field: string; value: string }>>(
        '/api/accounts/reveal',
        {
          method: 'POST',
          body: { id, field },
        }
      )

      if (!response.success) {
        toast.error(response.error?.message || '读取失败')
        return null
      }

      return response.data?.value ?? ''
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '读取失败')
      return null
    }
  }

  /**
   * 校验账号登录态
   *
   * 用必须登录的接口做探针：一手对 (uid, token, udid) 三元组校验，
   * 只有 200 才说明这份抓包还能用；201 通常是 token 过期或三者不同源。
   */
  const verifyAccount = async (id: string): Promise<AccountVerifyResult | null> => {
    verifyingId.value = id

    try {
      const response = await $fetch<ApiResponse<AccountVerifyResult>>('/api/accounts/verify', {
        method: 'POST',
        body: { id },
      })

      if (!response.success || !response.data) {
        return {
          ok: false,
          uid: '',
          nickname: '',
          message: response.error?.message || '校验失败',
        }
      }

      return response.data
    } catch (err) {
      return {
        ok: false,
        uid: '',
        nickname: '',
        message: err instanceof Error ? err.message : '网络请求失败',
      }
    } finally {
      verifyingId.value = ''
    }
  }

  return {
    accounts,
    total,
    isLoading,
    isSubmitting,
    verifyingId,
    error,
    networkAddresses,
    fetchNetworkAddresses,
    fetchAccounts,
    createAccount,
    updateAccount,
    loginWithPassword,
    deleteAccount,
    revealField,
    verifyAccount,
  }
}
