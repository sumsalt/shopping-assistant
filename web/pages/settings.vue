<template>
  <div class="max-w-2xl mx-auto">
    <!-- 页面标题 -->
    <div class="mb-6">
      <h1 class="text-2xl font-bold text-gray-900">系统配置</h1>
      <p class="mt-1 text-sm text-gray-500">选择当前使用的一手账号、配置网络代理与请求闸门</p>
    </div>

    <UiCard>
      <form @submit.prevent="handleSubmit">
        <div class="space-y-6">
          <!-- 当前使用账号 -->
          <div>
            <div class="flex items-center gap-2 mb-1">
              <h3 class="text-lg font-medium text-gray-900">当前使用账号</h3>
              <span class="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">保存后生效</span>
            </div>
            <p class="text-xs text-gray-500 mb-4">
              设备与登录信息保存在「账号管理」，这里只决定当前访问入口用哪个账号发请求。
              当前账号按入口区分：从哪个公网 IP 打开本页，设置的就是那个入口的账号，其他入口不受影响。
              匿名检测（库存 / Tab 监控）会自动剔除 uid 和 token。
            </p>

            <!-- 当前账号概览 -->
            <div
              class="rounded-lg border p-3 mb-4"
              :class="activeAccount.id ? 'border-blue-200 bg-blue-50/50' : 'border-gray-200 bg-gray-50'"
            >
              <template v-if="activeAccount.id">
                <div class="flex items-center gap-2 flex-wrap">
                  <span
                    class="text-sm font-semibold truncate"
                    :class="activeAccount.title ? '' : 'font-mono'"
                  >{{ accountDisplayName(activeAccount) }}</span>
                  <span v-if="activeAccount.title" class="text-xs text-gray-400 font-mono">{{ activeAccount.phone }}</span>
                  <span
                    v-if="activeAccount.channel"
                    class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
                    :class="activeAccount.channel === 'app' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'"
                  >
                    {{ activeAccount.channel === 'app' ? 'App' : '小程序' }}
                  </span>
                  <span v-if="activeAccount.hasRequestProfile" class="text-xs text-gray-500">
                    {{ activeAccount.requestParamCount }} 个请求参数
                  </span>
                </div>
                <p class="mt-1 text-xs text-gray-500">
                  uin：{{ activeAccount.uin || '未填写' }}
                  <span v-if="!activeAccount.hasRequestProfile" class="text-amber-600">· 该账号暂无抓包信息，请求将走默认匿名参数</span>
                  <span v-else-if="!activeAccount.hasCredential" class="text-amber-600">· 抓包缺少 uid/token，只能用于库存查询、到货监控与 Tab 监控</span>
                </p>
              </template>
              <template v-else-if="configStore.isInitialized">
                <p class="text-sm text-gray-600">未选择账号（匿名模式）</p>
                <p class="mt-1 text-xs text-gray-500">查询库存 / 商品详情 / 到货监控 / Tab 监控可用；价格监控、收藏夹、订单、自动下单需要选择带登录态的账号。</p>
              </template>
              <template v-else>
                <p class="text-sm text-gray-500">读取当前账号…</p>
              </template>
            </div>

            <!-- 选择账号 -->
            <label class="block text-sm font-medium text-gray-700 mb-1">从账号列表选择</label>
            <UiSelect
              v-model="selectedAccountId"
              :options="accountOptions"
              :disabled="isLoadingAccounts"
            />
            <p class="mt-1 text-[11px] text-gray-400">
              与其他配置一起点下方「保存配置」生效；选「不使用账号」即回到匿名模式。
            </p>
            <p
              v-if="pendingActiveLabel"
              class="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700"
            >
              保存后当前账号将切换为 {{ pendingActiveLabel }}
            </p>
            <div class="mt-2 flex items-center gap-3">
              <NuxtLink to="/accounts" class="text-xs text-blue-600 hover:text-blue-700">
                去账号管理新增 / 粘贴抓包 →
              </NuxtLink>
            </div>
          </div>

          <hr class="border-gray-200" />

          <!-- 代理设置 -->
          <div>
            <h3 class="text-lg font-medium text-gray-900 mb-4">代理设置（可选）</h3>

            <div class="space-y-4">
              <div class="flex items-center justify-between">
                <div>
                  <div class="text-sm font-medium text-gray-900">启用代理</div>
                  <div class="text-sm text-gray-500">通过代理服务器访问</div>
                </div>
                <UiSwitch
                  v-model="formData.proxyEnabled"
                  :disabled="!formData.proxyUrl"
                />
              </div>

              <UiInput
                v-model="formData.proxyUrl"
                label="代理 URL"
                placeholder="如：http://proxy.example.com:8080"
                :disabled="!formData.proxyEnabled"
                help-text="如果需要通过代理访问，请填写代理地址"
              />

              <p v-if="!formData.proxyUrl && formData.proxyEnabled" class="text-sm text-orange-600">
                请先填写代理 URL
              </p>
            </div>
          </div>

          <hr class="border-gray-200" />

          <!-- 收藏夹监控专用账号（按当前访问入口保存） -->
          <div>
            <div class="flex items-center gap-2 mb-1">
              <h3 class="text-lg font-medium text-gray-900">收藏夹监控专用账号</h3>
              <span class="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">保存后生效</span>
            </div>
            <p class="text-xs text-gray-500 mb-4">
              收藏夹通道的到货 / 价格监控会共用一个循环，用这个账号的收藏夹存放被监控商品。
              该账号的收藏夹应初始为空、且不要手动添加商品——创建任务时自动加入、任务结束自动移除，其余商品会被当作脏数据清理。
              该账号只负责监控；自动下单使用创建任务时的当前账号。
            </p>

            <div class="mb-3 flex flex-wrap items-center gap-2 text-xs text-gray-600">
              <span class="text-gray-500">当前入口</span>
              <span class="rounded bg-gray-100 px-2 py-0.5 font-mono">
                {{ configStore.ingress.publicIp || '未识别（本地环境）' }}
              </span>
              <span v-if="configStore.ingress.egressKey" class="text-blue-600">出口线路</span>
              <span v-if="configStore.ingress.localAddress" class="text-gray-400">
                网卡 {{ configStore.ingress.localAddress }}
              </span>
            </div>

            <label class="block text-sm font-medium text-gray-700 mb-1">这个入口的专用账号</label>
            <UiSelect
              v-model="formData.collectionAccountId"
              :options="collectionAccountOptions"
              :disabled="isLoadingAccounts"
            />
            <p class="mt-1 text-[11px] text-gray-400">
              一个入口一个收藏夹账号，保存后只影响当前访问的这个公网 IP。
              想配置另一个入口，换用那个 IP 打开本页即可。同一账号不能同时服务两个入口，
              要换绑就到原入口换用其他账号。
            </p>
            <p v-if="formData.collectionAccountId" class="mt-2 text-xs text-amber-600">
              请勿在此账号的收藏夹里手动添加商品，否则会被监控循环自动清理。
            </p>
          </div>

          <hr class="border-gray-200" />

          <!-- 请求闸门（分时段） -->
          <div>
            <h3 class="text-lg font-medium text-gray-900 mb-1">请求闸门（分时段）</h3>
            <p class="text-xs text-gray-500 mb-4">
              控制服务器对一手接口的最小请求间隔。未命中任何时段时使用默认间隔；命中的时段按各自间隔覆盖。
              夜间行情几乎不变，可把夜间时段间隔调大以降低风控风险。修改后立即生效，无需重启。
            </p>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
              <label class="block">
                <span class="block text-sm font-medium text-gray-700 mb-1">默认 IP 间隔（秒）</span>
                <input
                  v-model.number="formData.gateIpSeconds"
                  type="number"
                  min="0"
                  step="0.1"
                  class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </label>
              <label class="block">
                <span class="block text-sm font-medium text-gray-700 mb-1">默认账户间隔（秒）</span>
                <input
                  v-model.number="formData.gateUidSeconds"
                  type="number"
                  min="0"
                  step="0.1"
                  class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </label>
            </div>

            <div class="flex items-center justify-between mb-2">
              <span class="block text-sm font-medium text-gray-700">时段列表</span>
              <UiButton type="button" variant="outline" size="sm" @click="addGateWindow">
                + 添加时段
              </UiButton>
            </div>

            <p v-if="formData.gateWindows.length === 0" class="text-xs text-gray-400 mb-3">
              暂无时段，当前全程使用默认间隔。
            </p>

            <div class="space-y-3">
              <div
                v-for="(w, index) in formData.gateWindows"
                :key="index"
                class="rounded-lg border border-gray-200 p-3"
              >
                <div class="flex items-center gap-2 mb-2">
                  <label class="flex items-center gap-1.5 text-xs text-gray-600">
                    <input v-model="w.enabled" type="checkbox" class="h-4 w-4 rounded border-gray-300" />
                    启用
                  </label>
                  <span class="text-xs text-gray-400">时段 {{ index + 1 }}</span>
                  <button
                    type="button"
                    class="ml-auto text-xs text-red-500 hover:text-red-700"
                    @click="removeGateWindow(index)"
                  >
                    删除
                  </button>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-4">
                  <label class="block min-w-0 overflow-hidden">
                    <span class="block text-xs text-gray-500 mb-1.5">开始</span>
                    <input v-model="w.start" type="time" class="box-border block w-full min-w-0 appearance-none rounded-lg border border-gray-300 px-2 py-2 text-sm" />
                  </label>
                  <label class="block min-w-0 overflow-hidden">
                    <span class="block text-xs text-gray-500 mb-1.5">结束</span>
                    <input v-model="w.end" type="time" class="box-border block w-full min-w-0 appearance-none rounded-lg border border-gray-300 px-2 py-2 text-sm" />
                  </label>
                  <label class="block min-w-0">
                    <span class="block text-xs text-gray-500 mb-1.5">IP 间隔（秒）</span>
                    <input v-model.number="w.ipSeconds" type="number" min="0" step="0.1" class="box-border block w-full min-w-0 rounded-lg border border-gray-300 px-2 py-2 text-sm" />
                  </label>
                  <label class="block min-w-0">
                    <span class="block text-xs text-gray-500 mb-1.5">账户间隔（秒）</span>
                    <input v-model.number="w.uidSeconds" type="number" min="0" step="0.1" class="box-border block w-full min-w-0 rounded-lg border border-gray-300 px-2 py-2 text-sm" />
                  </label>
                </div>
                <p v-if="w.start && w.end && w.start === w.end" class="mt-2 text-xs text-orange-600">
                  开始与结束相同，该时段不会生效。
                </p>
              </div>
            </div>
            <p class="mt-2 text-xs text-gray-400">
              示例：22:00 → 08:00 表示跨午夜的夜间时段；开始晚于结束即视为跨午夜。
            </p>
          </div>

          <!-- 操作按钮 -->
          <div class="flex items-center justify-between pt-4">
            <UiButton type="button" variant="ghost" @click="handleReset">
              重置配置
            </UiButton>

            <div class="flex items-center space-x-3">
              <span v-if="hasUnsavedChanges" class="text-xs text-amber-600">有未保存的修改</span>
              <UiButton type="button" variant="outline" @click="handleCancel">
                取消
              </UiButton>
              <UiButton type="submit" :loading="isSaving">
                保存配置
              </UiButton>
            </div>
          </div>
        </div>
      </form>
    </UiCard>

    <!-- 出口线路 -->
    <UiCard class="mt-6">
      <div>
        <h3 class="text-lg font-medium text-gray-900 mb-1">出口线路</h3>
        <p class="text-xs text-gray-500 mb-4">
          每条线路对应一个出口 URL 参数：<code class="rounded bg-gray-100 px-1">?egress=key</code>。
          不写 cookie，当前标签页的地址栏参数决定后续请求走哪条代理；同一浏览器不同标签页可以使用不同出口。
          代理机只做中转，不保存任何数据。
        </p>

        <div v-if="egressRoutes.length" class="space-y-2 mb-4">
          <div
            v-for="route in egressRoutes"
            :key="route.key"
            class="rounded-lg border border-gray-200 p-3"
            :class="route.enabled ? '' : 'opacity-60'"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-mono text-sm font-semibold text-gray-900">{{ route.key }}</span>
                  <span v-if="route.name" class="text-xs text-gray-600">{{ route.name }}</span>
                  <span
                    v-if="!route.enabled"
                    class="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500"
                  >已停用</span>
                </div>
                <p class="mt-1 text-xs text-gray-500 break-all">
                  代理：{{ route.proxyUrl || '直连（不使用代理）' }}
                  <span v-if="route.expectedIp"> · 期望出口 {{ route.expectedIp }}</span>
                </p>
                <p v-if="egressCheckResults[route.key]" class="mt-1 text-xs text-gray-600">
                  {{ egressCheckResults[route.key] }}
                </p>
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-2">
                <UiButton size="sm" variant="outline" :loading="egressChecking === route.key" @click="checkEgress(route.key)">
                  检测
                </UiButton>
                <UiButton size="sm" variant="outline" @click="editEgress(route)">
                  编辑
                </UiButton>
                <UiButton size="sm" variant="ghost" class="text-red-600 hover:text-red-700" @click="removeEgress(route.key)">
                  删除
                </UiButton>
              </div>
            </div>
            <p class="mt-2 text-xs text-blue-600 break-all">
              http://当前站点/?egress={{ route.key }}
            </p>
          </div>
        </div>
        <p v-else class="mb-4 text-xs text-gray-400">还没有配置出口线路；未指定 egress 参数时走默认入口与原有出口逻辑。</p>

        <div class="rounded-lg border border-gray-200 p-3">
          <div class="flex items-center justify-between mb-3">
            <p class="text-sm font-medium text-gray-800">{{ editingEgressKey ? `编辑出口：${editingEgressKey}` : '新增出口线路' }}</p>
            <UiButton v-if="editingEgressKey" size="sm" variant="ghost" @click="resetEgressForm">取消编辑</UiButton>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label class="block">
              <span class="block text-xs text-gray-500 mb-1">出口标识 key（URL 参数值，创建后不可改）</span>
              <input
                v-model="egressForm.key"
                :disabled="Boolean(editingEgressKey)"
                placeholder="例如 proxy-1 / line-a"
                class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono disabled:bg-gray-100"
              />
            </label>
            <label class="block">
              <span class="block text-xs text-gray-500 mb-1">名称（仅展示）</span>
              <input
                v-model="egressForm.name"
                placeholder="例如 线路一"
                class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <label class="block sm:col-span-2">
              <span class="block text-xs text-gray-500 mb-1">代理地址（留空表示直连）</span>
              <input
                v-model="egressForm.proxyUrl"
                placeholder="http://user:password@1.13.184.137:10801"
                class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label class="block">
              <span class="block text-xs text-gray-500 mb-1">期望出口公网 IP（用于检测）</span>
              <input
                v-model="egressForm.expectedIp"
                placeholder="例如 1.13.184.137"
                class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <div class="flex items-center gap-2 pt-5">
              <UiSwitch v-model="egressForm.enabled" />
              <span class="text-sm text-gray-700">启用</span>
            </div>
          </div>
          <p v-if="egressError" class="mt-2 text-xs text-red-600">{{ egressError }}</p>
          <div class="mt-3 flex justify-end">
            <UiButton size="sm" :loading="egressSaving" @click="saveEgress">
              {{ editingEgressKey ? '保存修改' : '新增出口' }}
            </UiButton>
          </div>
        </div>
      </div>
    </UiCard>

    <!-- 使用说明 -->
    <div class="mt-6 p-4 bg-blue-50 rounded-lg">
      <h4 class="text-sm font-medium text-blue-800 mb-2">如何开始使用？</h4>
      <ol class="text-sm text-blue-700 list-decimal list-inside space-y-1">
        <li>用抓包工具（如 Charles）捕获一手 App 或小程序的任意一条 POST 请求</li>
        <li>到「账号管理」新增账号，把整条请求粘进「粘贴抓包请求」并点识别，公共参数会自动填好</li>
        <li>回到本页把它设为当前账号；小程序与 App 两种抓包内容都支持</li>
      </ol>
    </div>
  </div>
</template>

<script setup lang="ts">
import { accountDisplayName } from '@/utils/accountName'
import type { ApiResponse, EgressRouteView } from '@core/contract'

definePageMeta({
  title: '系统配置',
})

const {
  formData,
  isSaving,
  accountList,
  selectedAccountId,
  isLoadingAccounts,
  activeAccount: rawActiveAccount,
  saveConfig,
  resetConfig,
  initFormData,
} = useConfig()

const configStore = useConfigStore()
const toast = useToast()

/** 出口线路管理（独立于当前账号表单，单独保存） */
const egressRoutes = ref<EgressRouteView[]>([])
const egressLoading = ref(false)
const egressSaving = ref(false)
const egressChecking = ref('')
const egressError = ref('')
const editingEgressKey = ref('')
const egressCheckResults = reactive<Record<string, string>>({})
const emptyEgressForm = () => ({ key: '', name: '', proxyUrl: '', expectedIp: '', enabled: true })
const egressForm = ref(emptyEgressForm())

const fetchEgressRoutes = async (): Promise<void> => {
  egressLoading.value = true
  try {
    const response = await $fetch<ApiResponse<{ routes: EgressRouteView[] }>>('/api/egress/list')
    if (response.success && response.data) {
      egressRoutes.value = response.data.routes
    } else {
      egressError.value = response.error?.message || '加载出口线路失败'
    }
  } catch (error) {
    egressError.value = error instanceof Error ? error.message : '加载出口线路失败'
  } finally {
    egressLoading.value = false
  }
}

const resetEgressForm = () => {
  editingEgressKey.value = ''
  egressError.value = ''
  egressForm.value = emptyEgressForm()
}

const editEgress = (route: EgressRouteView) => {
  editingEgressKey.value = route.key
  egressError.value = ''
  egressForm.value = {
    key: route.key,
    name: route.name,
    proxyUrl: route.proxyUrl,
    expectedIp: route.expectedIp,
    enabled: route.enabled,
  }
}

const saveEgress = async () => {
  egressError.value = ''
  const key = egressForm.value.key.trim()
  if (!key) {
    egressError.value = '请填写出口标识 key'
    return
  }
  egressSaving.value = true
  try {
    const response = await $fetch<ApiResponse<{ route: EgressRouteView }>>('/api/egress/save', {
      method: 'POST',
      body: {
        key,
        name: egressForm.value.name.trim(),
        proxyUrl: egressForm.value.proxyUrl.trim(),
        expectedIp: egressForm.value.expectedIp.trim(),
        enabled: egressForm.value.enabled,
      },
    })
    if (!response.success) {
      egressError.value = response.error?.message || '保存失败'
      return
    }
    await fetchEgressRoutes()
    resetEgressForm()
    toast.success('出口线路已保存')
  } catch (error) {
    egressError.value = error instanceof Error ? error.message : '保存失败'
  } finally {
    egressSaving.value = false
  }
}

const removeEgress = async (key: string) => {
  if (!window.confirm(`确定删除出口线路 ${key}？`)) return
  egressError.value = ''
  try {
    const response = await $fetch<ApiResponse<{ key: string }>>('/api/egress/delete', {
      method: 'POST',
      body: { key },
    })
    if (!response.success) {
      egressError.value = response.error?.message || '删除失败'
      return
    }
    await fetchEgressRoutes()
    if (editingEgressKey.value === key) resetEgressForm()
    toast.success('已删除出口线路')
  } catch (error) {
    egressError.value = error instanceof Error ? error.message : '删除失败'
  }
}

const checkEgress = async (key: string) => {
  egressChecking.value = key
  delete egressCheckResults[key]
  try {
    const response = await $fetch<ApiResponse<{ key: string; actualIp: string; expectedIp: string; consistent: boolean }>>(
      '/api/egress/check',
      { method: 'POST', body: { key } }
    )
    if (!response.success || !response.data) {
      egressCheckResults[key] = `检测失败：${response.error?.message || '未知错误'}`
      return
    }
    const { actualIp, expectedIp, consistent } = response.data
    egressCheckResults[key] = `实际出口 IP：${actualIp || '未知'}${expectedIp ? `（期望 ${expectedIp}，${consistent ? '一致' : '不一致'}）` : ''}`
  } catch (error) {
    egressCheckResults[key] = `检测失败：${error instanceof Error ? error.message : '未知错误'}`
  } finally {
    egressChecking.value = ''
  }
}

onMounted(() => {
  fetchEgressRoutes()
})

/** 账号被其他入口占用时禁止选择：一个账号只能服务一个入口 */
const isBoundElsewhere = (item: { boundIngress?: string }): boolean =>
  Boolean(item.boundIngress) && item.boundIngress !== configStore.ingress.publicIp

/** 下拉项：带上占用说明，避免选了之后才被服务端拒绝 */
const accountOptionOf = (item: {
  id: string
  phone: string
  title?: string
  uin: string
  hasRequestProfile: boolean
  requestChannel: 'wx' | 'app' | null
  requestParamCount: number
  boundIngress?: string
  boundRole?: 'active' | 'collection'
}) => ({
  value: item.id,
  label:
    accountDisplayName(item) +
    (item.uin ? ' · ' + item.uin : '') +
    (item.requestChannel ? ' · ' + (item.requestChannel === 'app' ? 'App' : '小程序') : '') +
    (item.hasRequestProfile ? '' : ' · 无抓包信息'),
  ...(item.boundIngress
    ? {
        description: isBoundElsewhere(item)
          ? `已是 ${item.boundIngress} 的${item.boundRole === 'collection' ? '收藏夹账号' : '当前账号'}，请先在该入口换用其他账号`
          : '已在本入口使用',
      }
    : {}),
  disabled: isBoundElsewhere(item),
})

/** 账号下拉选项：第一项是「不使用账号（匿名模式）」 */
const accountOptions = computed(() => [
  { value: '', label: '不使用账号（匿名模式）' },
  ...accountList.value.map(accountOptionOf),
])

/** 收藏夹专用账号下拉：含「不指定」+ 带登录态的账号（无凭证的禁用提示） */
const collectionAccountOptions = computed(() => [
  { value: '', label: '不指定（收藏夹通道不可用）' },
  ...accountList.value.map(accountOptionOf),
])

// 服务端状态是否已拉回：未完成前不下「没选账号」的结论，避免刷新时闪一下
// 当前账号来自服务端，SSR 阶段尚未拉取；挂载后再展示，避免水合不一致
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})
const EMPTY_ACTIVE_ACCOUNT = {
  id: '',
  phone: '',
  title: '',
  uin: '',
  channel: null as 'wx' | 'app' | null,
  hasCredential: false,
  hasRequestProfile: false,
  requestParamCount: 0,
}

const activeAccount = computed(() =>
  mounted.value && configStore.isInitialized && rawActiveAccount.value
    ? rawActiveAccount.value
    : EMPTY_ACTIVE_ACCOUNT
)

/**
 * 下拉里选了、但还没保存的账号
 *
 * 当前账号改成随「保存配置」一起提交后，概览卡片展示的仍是已生效的账号，
 * 这里明确提示「保存后会切成谁」，避免以为选完就已经生效。
 */
const pendingActiveLabel = computed(() => {
  const savedId = configStore.activeAccount?.id || ''
  const pickedId = selectedAccountId.value || ''
  if (pickedId === savedId) return ''
  if (!pickedId) return '匿名模式'
  const target = accountList.value.find(item => item.id === pickedId)
  return target ? `「${accountDisplayName(target)}」` : '所选账号'
})

const router = useRouter()
const route = useRoute()

/** 秒 → 毫秒，与提交时的换算保持一致，用于比较「表单值」和「已保存值」 */
const toMs = (sec: number): number => Math.round((Number(sec) || 0) * 1000)

/** 已生效的配置快照：当前账号、代理、收藏夹账号、闸门 */
const savedSignature = computed(() =>
  JSON.stringify({
    proxyUrl: (configStore.proxyUrl || '').trim(),
    proxyEnabled: Boolean(configStore.proxyEnabled),
    activeAccountId: configStore.activeAccount?.id || '',
    collectionAccountId: configStore.collectionAccountId || '',
    gateIp: configStore.gateIpIntervalMs,
    gateUid: configStore.gateUidIntervalMs,
    windows: (configStore.gateWindows || []).map(w => [
      w.start,
      w.end,
      w.ipMs,
      w.uidMs,
      w.enabled !== false,
    ]),
  })
)

/** 表单当前值快照：字段顺序与上面一致，直接比较字符串 */
const formSignature = computed(() =>
  JSON.stringify({
    proxyUrl: formData.value.proxyUrl.trim(),
    proxyEnabled: Boolean(formData.value.proxyEnabled),
    activeAccountId: selectedAccountId.value || '',
    collectionAccountId: formData.value.collectionAccountId || '',
    gateIp: toMs(formData.value.gateIpSeconds),
    gateUid: toMs(formData.value.gateUidSeconds),
    windows: formData.value.gateWindows.map(w => [
      w.start,
      w.end,
      toMs(w.ipSeconds),
      toMs(w.uidSeconds),
      w.enabled !== false,
    ]),
  })
)

/** 有未保存修改：账号下拉现在也随保存提交，离开前提醒一次 */
const hasUnsavedChanges = computed(() => formSignature.value !== savedSignature.value)

const skipLeaveGuard = ref(false)

onBeforeRouteLeave(() => {
  if (skipLeaveGuard.value || !hasUnsavedChanges.value) return true
  return confirm('有未保存的修改，确定离开吗？')
})

const handleBeforeUnload = (event: BeforeUnloadEvent) => {
  if (!hasUnsavedChanges.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => window.addEventListener('beforeunload', handleBeforeUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', handleBeforeUnload))

const handleSubmit = async () => {
  const success = await saveConfig()
  if (success) {
    const redirect = route.query.redirect as string
    if (redirect) {
      skipLeaveGuard.value = true
      router.push(redirect)
    }
  }
}

const handleReset = async () => {
  if (confirm('确定要重置所有配置吗？当前账号选择也会被清除。')) {
    await resetConfig()
  }
}

const handleCancel = () => {
  skipLeaveGuard.value = true
  initFormData()
  router.back()
}

/** 新增一个默认夜间时段（22:00→08:00，间隔取默认值的 3 倍） */
const addGateWindow = () => {
  formData.value.gateWindows.push({
    start: '22:00',
    end: '08:00',
    ipSeconds: Math.max(2, Math.round(formData.value.gateIpSeconds * 3)),
    uidSeconds: Math.max(2, Math.round(formData.value.gateUidSeconds * 3)),
    enabled: true,
  })
}

const removeGateWindow = (index: number) => {
  formData.value.gateWindows.splice(index, 1)
}
</script>
