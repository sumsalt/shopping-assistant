<template>
  <UiDialog
    :open="open"
    title="批量创建价格监控"
    size="lg"
    @update:open="handleOpenChange"
  >
    <div class="space-y-4">
      <!-- 功能说明 -->
      <div class="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-800">
        按勾选的待付款订单商品创建价格监控任务：每个商品一个任务，目标价取订单里的商品单价
        （同一商品出现在多笔订单取最低价）。当前拿货价 ≤ 目标价时自动下单，买够订单件数后任务结束。
        <p class="mt-1 text-blue-700">
          若当前拿货价已经不高于目标价，任务首轮检测就会触发自动下单。
        </p>
      </div>

      <!-- 账号口径 -->
      <div
        v-if="!hasCredential"
        class="rounded-lg border border-yellow-200 bg-yellow-50 px-3 py-2.5 text-xs text-yellow-800"
      >
        价格监控与自动下单都需要一手登录态，请先在
        <NuxtLink to="/accounts" class="font-medium underline">账号管理</NuxtLink>
        中选择带登录态的账号并设为当前账号。
      </div>
      <div
        v-else
        class="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs text-gray-600"
      >
        监控与下单账号：<strong class="text-gray-900">{{ activeAccountLabel }}</strong>
        <span v-if="viewingAccountId" class="mt-1 block text-amber-700">
          正在查看指定账号的订单；任务仍使用当前激活账号创建与下单。
        </span>
      </div>

      <!-- 待创建商品 -->
      <div v-if="drafts.length === 0" class="rounded-lg border border-gray-200 px-3 py-6 text-center text-sm text-gray-500">
        所选订单里没有可创建价格监控的商品（缺少商品 ID 或单价）。
      </div>
      <div v-else class="space-y-2">
        <div class="flex items-center justify-between text-xs text-gray-500">
          <span>共 {{ drafts.length }} 个商品任务</span>
          <span v-if="skippedCount > 0" class="text-amber-600">
            已跳过 {{ skippedCount }} 条缺少商品信息或单价的明细
          </span>
        </div>
        <div class="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-gray-200 p-2">
          <div
            v-for="draft in drafts"
            :key="draft.productId"
            class="rounded-lg border border-gray-100 bg-white px-3 py-2"
          >
            <div class="flex gap-2.5">
              <img
                v-if="draft.productImage"
                :src="draft.productImage"
                :alt="draft.productName"
                class="h-10 w-10 shrink-0 rounded border border-gray-200 object-cover bg-gray-50"
                loading="lazy"
              >
              <div v-else class="h-10 w-10 shrink-0 rounded border border-gray-200 bg-gray-100" />
              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-2">
                  <p class="line-clamp-2 text-sm text-gray-900" :title="draft.productName">
                    {{ draft.productName || draft.productId }}
                  </p>
                  <UiBadge
                    v-if="resultOf(draft.productId)"
                    :variant="resultOf(draft.productId)?.status === 'success' ? 'success' : 'danger'"
                    size="sm"
                    class="shrink-0"
                  >
                    {{ resultOf(draft.productId)?.status === 'success' ? '已创建' : '失败' }}
                  </UiBadge>
                </div>
                <div class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500">
                  <span>目标价 ¥{{ draft.targetPrice.toFixed(2) }}</span>
                  <span>购买 {{ draft.num }} 件</span>
                  <span v-if="draft.specs.length > 0">规格：{{ draft.specs.join('、') }}</span>
                </div>
                <p class="mt-0.5 truncate text-[11px] text-gray-400">
                  订单：{{ draft.orderSns.join('、') }} · 商品 ID：{{ draft.productId }}
                </p>
                <p
                  v-if="resultOf(draft.productId)?.status === 'failed'"
                  class="mt-1 break-all text-[11px] text-red-600"
                >
                  {{ resultOf(draft.productId)?.message }}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 创建参数 -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label class="mb-1 block text-sm font-medium text-gray-700">监控时长</label>
          <UiSelect v-model="duration" :options="TASK_DURATION_OPTIONS" :disabled="isSubmitting" />
        </div>
        <div>
          <label class="mb-1 block text-sm font-medium text-gray-700">检测通道</label>
          <UiSelect v-model="channel" :options="channelOptions" :disabled="isSubmitting" />
        </div>
        <div>
          <label class="mb-1 block text-sm font-medium text-gray-700">支付方式</label>
          <UiSelect v-model="payTool" :options="PAY_TOOL_OPTIONS" :disabled="isSubmitting" />
        </div>
      </div>
      <p class="text-xs text-gray-400">
        收藏夹通道由共享循环批量检测，只支持按目标价下单；普通通道每个任务各自检测。
        自动下单将使用账号默认收货地址；订单里的规格仅作展示，不限定下单规格（与现有价格监控一致）。
      </p>
      <p
        v-if="channel === 'collection' && missingProductNoCount > 0"
        class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
      >
        收藏夹通道需要商品货号，有 {{ missingProductNoCount }} 个商品缺少货号，将创建失败。
      </p>
      <p v-if="isSubmitting" class="text-xs text-blue-600">
        正在创建 {{ progress.done }}/{{ progress.total }}…
      </p>
    </div>

    <template #footer>
      <div class="flex gap-3">
        <UiButton variant="outline" class="flex-1" :disabled="isSubmitting" @click="handleClose">
          取消
        </UiButton>
        <UiButton
          class="flex-1"
          :loading="isSubmitting"
          :disabled="isSubmitting || !hasCredential || pendingDrafts.length === 0"
          @click="submit"
        >
          {{ submitLabel }}
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import type { ApiResponse } from '@core/contract'
import type { OrderListItem } from '@core'
// 纯函数模块放 @core 子路径，避免带入 Node-only 依赖
import { buildOrderPriceMonitorDrafts } from '@core/order-price-monitor'
import { DEFAULT_PRICE_MONITOR_DURATION } from '~/composables/usePriceMonitor'
import { PAY_TOOL_OPTIONS, TASK_DURATION_OPTIONS } from '@/utils/selectOptions'

type DraftStatus = 'success' | 'failed'
interface DraftResult {
  status: DraftStatus
  message?: string
}

const props = defineProps<{
  open: boolean
  /** 勾选的待付款订单 */
  orders: OrderListItem[]
  /** 正在查看指定账号的订单（任务仍使用当前激活账号） */
  viewingAccountId?: string | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  created: [payload: { created: number; failed: number }]
}>()

const toast = useToast()
const configStore = useConfigStore()
const { confirmMonitorEgress } = useEgressConfirm()

const draftResult = computed(() => buildOrderPriceMonitorDrafts(props.orders))
const drafts = computed(() => draftResult.value.drafts)
const skippedCount = computed(() => draftResult.value.skipped)

const channel = ref<'normal' | 'collection'>('collection')
const duration = ref(DEFAULT_PRICE_MONITOR_DURATION)
const payTool = ref<'1' | '4'>('4')

const channelOptions = [
  { value: 'normal' as const, label: '普通通道' },
  { value: 'collection' as const, label: '收藏夹通道' },
]

const results = ref<Record<string, DraftResult>>({})
const isSubmitting = ref(false)
const progress = ref({ done: 0, total: 0 })
/** 本次弹窗已确认的出口：undefined 未确认 / '' 当前出口 / key 主服务器出口 */
const chosenEgressKey = ref<string | undefined>(undefined)

/** 是否带登录态：只有当前激活账号才真正执行监控与下单 */
const hasCredential = computed(() => Boolean(configStore.activeAccount?.hasCredential))

const activeAccountLabel = computed(() => {
  const account = configStore.activeAccount
  if (!account) return '未选择当前账号'
  return account.title || account.phone || account.uin || '当前账号'
})

const missingProductNoCount = computed(
  () => drafts.value.filter(draft => !draft.productNo).length
)

const resultOf = (productId: string): DraftResult | undefined => results.value[productId]

/** 待提交项：首次为全部；部分失败后重试时跳过已成功的 */
const pendingDrafts = computed(() =>
  drafts.value.filter(draft => results.value[draft.productId]?.status !== 'success')
)

const submitLabel = computed(() => {
  if (drafts.value.length === 0) return '创建任务'
  if (isSubmitting.value) return '创建中'
  const hasSuccess = Object.values(results.value).some(item => item.status === 'success')
  if (hasSuccess) return `重试失败项（${pendingDrafts.value.length}）`
  return `创建 ${pendingDrafts.value.length} 个价格监控任务`
})

const handleClose = () => {
  if (isSubmitting.value) return
  emit('update:open', false)
}

const handleOpenChange = (value: boolean) => {
  if (!value) handleClose()
}

/** 从接口错误里提取可读文案 */
const errorMessageOf = (err: unknown): string => {
  const data = (err as { data?: { error?: { message?: string }; message?: string } })?.data
  return data?.error?.message || data?.message || (err instanceof Error ? err.message : '创建失败')
}

/** 单个商品创建任务，失败只记录原因不抛出，避免影响同批其他商品 */
const createOne = async (draft: (typeof drafts.value)[number]): Promise<void> => {
  try {
    const response = await $fetch<ApiResponse<{ taskId: string }>>('/api/price-monitor/create', {
      method: 'POST',
      ...(chosenEgressKey.value ? { headers: { 'x-egress': chosenEgressKey.value } } : {}),
      body: {
        product: {
          productId: draft.productId,
          productName: draft.productName,
          ...(draft.productImage ? { productImage: draft.productImage } : {}),
          ...(draft.productNo ? { productNo: draft.productNo } : {}),
        },
        config: {
          interval: 0,
          duration: duration.value,
          notifyOn: 'any',
          minPriceDelta: 0.01,
          channel: channel.value,
          autoOrder: {
            enabled: true,
            triggerMode: 'price',
            targetPrice: draft.targetPrice,
            num: draft.num,
            payTool: payTool.value,
            // 买够订单件数才结束；库存不足时后续命中继续补买
            requireFullNum: true,
          },
        },
      },
    })
    if (!response.success || !response.data?.taskId) {
      throw new Error(response.error?.message || '创建失败')
    }
    results.value = {
      ...results.value,
      [draft.productId]: { status: 'success' },
    }
  } catch (err) {
    results.value = {
      ...results.value,
      [draft.productId]: { status: 'failed', message: errorMessageOf(err) },
    }
  }
}

/** 提交：按固定并发逐个创建，避免一次打太多请求把请求闸门排满 */
const submit = async () => {
  if (isSubmitting.value) return
  const pending = pendingDrafts.value
  if (pending.length === 0) return

  // 首次提交前先做出口确认（代理出口入口二次确认），失败重试沿用第一次的选择
  if (chosenEgressKey.value === undefined) {
    const choice = await confirmMonitorEgress({
      taskLabel: '价格监控',
      channel: channel.value,
    })
    if (!choice) return
    chosenEgressKey.value = choice.egressKey ?? ''
  }

  isSubmitting.value = true
  progress.value = { done: 0, total: pending.length }
  try {
    let cursor = 0
    const workerCount = Math.min(3, pending.length)
    const worker = async () => {
      while (cursor < pending.length) {
        const draft = pending[cursor++]
        await createOne(draft)
        progress.value = { ...progress.value, done: progress.value.done + 1 }
      }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    const created = drafts.value.filter(
      draft => results.value[draft.productId]?.status === 'success'
    ).length
    const failed = drafts.value.length - created

    if (failed === 0) {
      toast.success(
        `已创建 ${created} 个价格监控任务${
          chosenEgressKey.value ? '（主服务器出口）' : ''
        }，到目标价会自动下单`
      )
      isSubmitting.value = false
      emit('created', { created, failed: 0 })
      emit('update:open', false)
      return
    }
    toast.warning(`已创建 ${created} 个，${failed} 个未创建，请查看失败原因后重试`)
  } finally {
    isSubmitting.value = false
  }
}

// 每次打开时复位参数与结果，并按是否配置收藏夹账号选择默认通道
watch(
  () => props.open,
  async open => {
    if (!open) return
    duration.value = DEFAULT_PRICE_MONITOR_DURATION
    payTool.value = '4'
    results.value = {}
    progress.value = { done: 0, total: 0 }
    chosenEgressKey.value = undefined

    await configStore.load()
    channel.value =
      configStore.effectiveCollectionAccountId || configStore.collectionAccountId
        ? 'collection'
        : 'normal'
  }
)
</script>
