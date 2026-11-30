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
            <h3 class="text-lg font-medium text-gray-900 mb-1">当前使用账号</h3>
            <p class="text-xs text-gray-500 mb-4">
              设备与登录信息保存在「账号管理」，这里只决定本浏览器当前用哪个账号发请求。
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
            <div class="flex flex-col sm:flex-row gap-2">
              <UiSelect
                v-model="selectedAccountId"
                :options="accountOptions"
                :disabled="isLoadingAccounts || isSwitchingAccount"
              />
              <UiButton
                type="button"
                variant="outline"
                :loading="isSwitchingAccount"
                :disabled="isLoadingAccounts || isSwitchingAccount"
                @click="selectAccount"
              >
                设为当前账号
              </UiButton>
            </div>
            <div class="mt-2 flex items-center gap-3">
              <NuxtLink to="/accounts" class="text-xs text-blue-600 hover:text-blue-700">
                去账号管理新增 / 粘贴抓包 →
              </NuxtLink>
              <button
                v-if="activeAccount.id"
                type="button"
                class="text-xs text-gray-400 hover:text-gray-600"
                @click="clearActiveAccount"
              >
                恢复匿名模式
              </button>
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

          <!-- 收藏夹监控专用账号 -->
          <div>
            <h3 class="text-lg font-medium text-gray-900 mb-1">收藏夹监控专用账号</h3>
            <p class="text-xs text-gray-500 mb-4">
              收藏夹通道的到货 / 价格监控会共用一个循环，用这个账号的收藏夹存放被监控商品。
              该账号的收藏夹应初始为空、且不要手动添加商品——创建任务时自动加入、任务结束自动移除，其余商品会被当作脏数据清理。
              该账号只负责监控；自动下单使用创建任务时的当前账号。
            </p>
            <label class="block text-sm font-medium text-gray-700 mb-1">专用账号</label>
            <UiSelect
              v-model="formData.collectionAccountId"
              :options="collectionAccountOptions"
              :disabled="isLoadingAccounts"
            />
            <p v-if="formData.collectionAccountId" class="mt-2 text-xs text-amber-600">
              请勿在此账号的收藏夹里手动添加商品，否则会被监控循环自动清理。
            </p>

            <!-- 按公网 IP 分配收藏夹账号 -->
            <div class="mt-4 rounded-lg border border-gray-200 p-3">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-medium text-gray-700">按公网 IP 分配（可选）</span>
                <button
                  type="button"
                  class="text-xs text-blue-600 hover:text-blue-700 disabled:text-gray-400"
                  :disabled="isLoadingAddresses"
                  @click="fetchServerAddresses(true)"
                >
                  {{ isLoadingAddresses ? '刷新中…' : '刷新网卡' }}
                </button>
              </div>
              <p class="mt-1 text-xs text-gray-500">
                用户从哪个公网 IP 访问，就用该 IP 绑定的收藏夹账号；未单独配置的 IP 回退上面的默认账号。
                选择后会自动把该账号的出口网卡设成对应 IP。
              </p>
              <p v-if="configStore.ingress.publicIp" class="mt-1 text-xs text-blue-600">
                当前入口：{{ configStore.ingress.publicIp }}
              </p>
              <div v-if="publicAddresses.length" class="mt-3 space-y-2">
                <div
                  v-for="addr in publicAddresses"
                  :key="addr.address"
                  class="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                >
                  <span class="flex items-center gap-1.5 text-xs text-gray-600 sm:w-56 sm:shrink-0">
                    <span class="font-mono">{{ addr.publicIp }}</span>
                    <span
                      v-if="addr.publicIp === configStore.ingress.publicIp"
                      class="rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-700"
                    >当前</span>
                    <span class="text-gray-400">{{ addr.name }}</span>
                  </span>
                  <UiSelect
                    v-model="formData.collectionAccounts[addr.publicIp]"
                    :options="collectionAccountOptions"
                    size="sm"
                    class="min-w-0 flex-1"
                  />
                </div>
              </div>
              <p v-else-if="!isLoadingAddresses" class="mt-2 text-xs text-gray-400">
                没识别到公网 IP（本地环境或云 metadata 不可用），只使用默认账号。
              </p>
            </div>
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

            <div class="flex space-x-3">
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

definePageMeta({
  title: '系统配置',
})

const {
  formData,
  isSaving,
  accountList,
  serverAddresses,
  isLoadingAddresses,
  fetchServerAddresses,
  selectedAccountId,
  isLoadingAccounts,
  isSwitchingAccount,
  activeAccount: rawActiveAccount,
  selectAccount,
  clearActiveAccount,
  saveConfig,
  resetConfig,
  initFormData,
} = useConfig()

/** 账号下拉选项：第一项是「不使用账号（匿名模式）」 */
const accountOptions = computed(() => [
  { value: '', label: '不使用账号（匿名模式）' },
  ...accountList.value.map(item => ({
    value: item.id,
    label:
      accountDisplayName(item) +
      (item.uin ? ' · ' + item.uin : '') +
      (item.requestChannel ? ' · ' + (item.requestChannel === 'app' ? 'App' : '小程序') : '') +
      (item.hasRequestProfile ? '' : ' · 无抓包信息'),
  })),
])

/** 有公网 IP 的网卡：每个公网 IP 配一个收藏夹账号 */
const publicAddresses = computed(() => serverAddresses.value.filter(item => Boolean(item.publicIp)))

/** 收藏夹专用账号下拉：含「不指定」+ 带登录态的账号（无凭证的禁用提示） */
const collectionAccountOptions = computed(() => [
  { value: '', label: '不指定（收藏夹通道不可用）' },
  ...accountList.value.map(item => ({
    value: item.id,
    label:
      accountDisplayName(item) +
      (item.uin ? ' · ' + item.uin : '') +
      (item.hasRequestProfile ? '' : ' · 无抓包信息'),
  })),
])

// 服务端状态是否已拉回：未完成前不下「没选账号」的结论，避免刷新时闪一下
const configStore = useConfigStore()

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

const router = useRouter()
const route = useRoute()

const handleSubmit = async () => {
  const success = await saveConfig()
  if (success) {
    const redirect = route.query.redirect as string
    if (redirect) {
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
