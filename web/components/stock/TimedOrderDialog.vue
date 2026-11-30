<template>
  <UiDialog :open="open" title="定时下单" @update:open="handleOpenChange">
    <div class="space-y-5">
      <!-- 商品摘要 -->
      <div v-if="product" class="flex items-center gap-3 p-2 bg-gray-50 rounded-lg">
        <div class="w-10 h-10 flex-shrink-0 rounded overflow-hidden bg-gray-100">
          <img
            v-if="product.productImage"
            :src="product.productImage"
            :alt="product.productName"
            class="w-full h-full object-cover"
          >
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium text-gray-900 truncate">
            {{ product.productName || product.productId }}
          </p>
          <p class="text-xs text-gray-500">货号：{{ product.productNo || '-' }}</p>
        </div>
      </div>

      <div
        v-if="!hasCredential"
        class="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800"
      >
        定时下单需要使用登录态，请先在
        <NuxtLink to="/accounts" class="underline font-medium">账号管理</NuxtLink>
        中选择带登录态的账号并设为当前账号。
      </div>

      <!-- 计划时间 -->
      <div class="min-w-0">
        <label class="block text-sm font-medium text-gray-700 mb-1">计划执行时间</label>
        <!-- iOS Safari 对 datetime-local 有原生固有最小宽度，会撑破弹窗（同设置页 time 框的坑）：
             box-border + w-full + min-w-0 压住宽度，appearance-none 去掉原生固有尺寸；
             桌面端 sm 以上还原原生外观，保留日历图标 -->
        <input
          v-model="planAt"
          type="datetime-local"
          step="60"
          :min="minPlanAt"
          :disabled="isLoading"
          class="box-border block w-full min-w-0 max-w-full appearance-none rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent sm:appearance-auto sm:px-3"
        >
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <button
            v-for="preset in planPresets"
            :key="preset.label"
            type="button"
            class="px-2 py-1 text-xs rounded border border-gray-200 text-gray-600 hover:border-blue-300 hover:text-blue-600 disabled:text-gray-300"
            :disabled="isLoading"
            @click="planAt = preset.value"
          >
            {{ preset.label }}
          </button>
        </div>
        <p v-if="planError" class="mt-1 text-xs text-red-600">{{ planError }}</p>
        <p v-else-if="planPreview" class="mt-1 text-xs text-gray-500">{{ planPreview }}</p>
      </div>

      <!-- 件数 + 支付方式 -->
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">购买件数</label>
          <input
            v-model.number="num"
            type="number"
            min="1"
            max="99"
            :disabled="isLoading"
            class="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          >
          <p class="mt-1 text-xs text-gray-500">库存不足时按实际可买数量下单</p>
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">支付方式</label>
          <UiSelect v-model="payTool" :options="PAY_TOOL_OPTIONS" :disabled="isLoading" />
        </div>
      </div>

      <!-- 规格：不选表示到点自动挑有货规格 -->
      <div>
        <div class="flex items-center justify-between mb-1">
          <label class="block text-sm font-medium text-gray-700">
            指定规格
            <span class="ml-1 text-xs font-normal text-gray-400">不选则自动挑有货规格</span>
          </label>
          <div class="flex items-center gap-2 text-xs">
            <button
              type="button"
              class="text-blue-600 hover:underline disabled:text-gray-300"
              :disabled="isLoadingSkus || skus.length === 0"
              @click="selectAllSkus"
            >
              全选
            </button>
            <button
              type="button"
              class="text-gray-500 hover:underline disabled:text-gray-300"
              :disabled="selectedSkus.length === 0"
              @click="selectedSkus = []"
            >
              清空
            </button>
          </div>
        </div>

        <div v-if="isLoadingSkus" class="py-2 text-xs text-gray-500">加载规格中…</div>
        <div v-else-if="skuError" class="py-2 text-xs text-amber-600">
          {{ skuError }}（将自动挑有货规格）
        </div>
        <div v-else-if="skus.length === 0" class="py-2 text-xs text-gray-500">
          暂未读取到规格，到点将自动挑有货规格
        </div>
        <div
          v-else
          class="max-h-40 overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-100"
        >
          <label
            v-for="sku in skus"
            :key="sku.skuId"
            class="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-gray-50"
          >
            <input
              v-model="selectedSkus"
              type="checkbox"
              :value="sku.skuId"
              class="rounded border-gray-300"
            >
            <span class="text-gray-800">{{ sku.label }}</span>
            <span
              class="ml-auto text-xs"
              :class="sku.saleStock > 0 ? 'text-green-600' : 'text-gray-400'"
            >
              {{ sku.saleStock > 0 ? `有货 ${sku.saleStock}` : '无货' }}
            </span>
          </label>
        </div>
        <p v-if="selectedSkus.length > 0" class="mt-1 text-xs text-blue-600">
          只在选中的 {{ selectedSkus.length }} 个规格里下单，多个规格有货会合并成一单
        </p>
      </div>

      <!-- 收货地址 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-1">
          收货地址
          <button
            type="button"
            class="ml-2 text-xs text-blue-600 hover:underline"
            :disabled="isLoadingAddress"
            @click="loadAddresses"
          >
            {{ isLoadingAddress ? '加载中…' : '刷新' }}
          </button>
        </label>
        <UiSelect
          v-if="addresses.length > 0"
          v-model="addressId"
          :options="addressOptions"
          :disabled="isLoading"
        />
        <p v-else class="text-xs text-gray-500 py-2">
          {{ addressError || '暂未读取到地址，将使用一手账号默认地址' }}
        </p>
      </div>

      <!-- 预检结果 -->
      <div
        v-if="precheck"
        class="p-3 rounded-lg text-sm"
        :class="precheck.success ? 'bg-green-50 border border-green-200 text-green-800' : 'bg-red-50 border border-red-200 text-red-700'"
      >
        <template v-if="precheck.success">
          <p class="font-medium">
            链路可用：<template v-if="precheck.items?.length">{{ precheck.items.map(item => `${item.skuLabel} × ${item.num}`).join('、') }}</template><template v-else>{{ precheck.skuLabel }} × {{ precheck.num }}</template>
          </p>
          <p v-if="precheck.numReduced" class="mt-1 text-xs">
            当前库存只有 {{ precheck.num }} 件，将按实际可买数量下单（你设置的是 {{ precheck.requestedNum }} 件）
          </p>
          <p class="mt-1">
            商品 ¥{{ precheck.goodsAmount?.toFixed(2) ?? '-' }} + 运费 ¥{{ precheck.shippingFee?.toFixed(2) ?? '-' }}
          </p>
          <p class="mt-1 text-xs">预检已清理购物车，未生成订单</p>
        </template>
        <template v-else>
          <p class="font-medium">预检失败（{{ precheck.stage ? stageText(precheck.stage) : '未知环节' }}）</p>
          <p class="mt-1">{{ precheck.message }}</p>
        </template>
      </div>

      <!-- 风险说明 -->
      <div class="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800 space-y-1">
        <p class="font-medium">到点会自动建单，没货会每 30 秒重试</p>
        <p class="text-xs">
          到时间后系统会加购、结算并<strong>创建待付款订单</strong>，锁住库存并邮件通知你；
          不会自动扣款，待付款订单约 <strong>20 分钟</strong>内有效，请及时到一手 App 付款。
          没货 / 下架会每 30 秒重试一次（最多 120 次），最终仍失败会发邮件说明原因。
        </p>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2 w-full">
        <UiButton variant="outline" class="flex-1" :disabled="isLoading" @click="handleClose">
          取消
        </UiButton>
        <UiButton
          variant="outline"
          class="flex-1"
          :loading="isChecking"
          :disabled="isLoading || isChecking || !canSubmit"
          @click="handlePrecheck"
        >
          预检
        </UiButton>
        <UiButton
          variant="primary"
          class="flex-1"
          :loading="isLoading"
          :disabled="!canSubmit"
          @click="handleSubmit"
        >
          {{ isLoading ? '创建中' : '创建定时任务' }}
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import { PAY_TOOL_OPTIONS } from '@/utils/selectOptions'
import { maskMobile, stageText } from '@/utils/autoOrder'

interface TimedOrderProduct {
  productId: string
  productName?: string
  productImage?: string
  productNo?: string
}

const props = withDefaults(
  defineProps<{ open: boolean; product?: TimedOrderProduct | null }>(),
  { product: null }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  created: [taskId: string]
}>()

const toast = useToast()
const { isLoading, submit } = useTaskSubmit()

/** 与到货 / 价格弹窗共用同一份下单表单：件数、支付方式、地址、规格、预检 */
const {
  hasCredential,
  num,
  payTool,
  addresses,
  addressId,
  isLoadingAddress,
  addressError,
  skus,
  selectedSkus,
  isLoadingSkus,
  skuError,
  isChecking,
  precheck,
  loadAddresses,
  selectAllSkus,
  handlePrecheck,
  reset: resetAutoOrder,
  onProductChange,
} = useAutoOrderForm({
  resolveProductNo: () => props.product?.productNo || '',
  resolveProductId: () => props.product?.productId,
  // 定时下单只有下单这一种用途，打开就要能选规格
  skusOnOpen: true,
  defaultNum: 5,
  // 用「自动下单开关」驱动地址 / 规格预取，界面不展示这个开关
  defaultEnabled: true,
  isActive: () => props.open,
})

/** 计划时间（datetime-local 的本地时间字符串，精确到分钟） */
const planAt = ref('')
const MIN_LEAD_MS = 5_000
const MAX_LEAD_MS = 30 * 24 * 60 * 60 * 1000

const pad = (value: number) => String(value).padStart(2, '0')

const toInputMinute = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`

/**
 * 向上取整到整分
 *
 * 输入框只精确到分钟（带秒会让原生控件宽出一大截，移动端撑破弹窗），
 * 所以默认值、min、快捷项都按整分给出，避免出现「差几秒」的非法值。
 */
const ceilToMinute = (ms: number): Date => {
  const date = new Date(ms)
  if (date.getSeconds() > 0 || date.getMilliseconds() > 0) {
    date.setSeconds(0, 0)
    date.setMinutes(date.getMinutes() + 1)
  } else {
    date.setSeconds(0, 0)
  }
  return date
}

/** 默认时间：5 分钟后（取整分），下单链路本身要几秒，不建议贴着当前时间 */
const defaultPlanAt = (): string => toInputMinute(ceilToMinute(Date.now() + 5 * 60_000))

const minPlanAt = computed(() => toInputMinute(ceilToMinute(Date.now() + MIN_LEAD_MS)))

const planAtMs = computed(() => {
  if (!planAt.value) return Number.NaN
  return new Date(planAt.value).getTime()
})

/** 快捷时间：加分钟 / 今晚 20:00 / 明早 08:00（都以整分为基准，分钟精度下不会出现差几秒的非法值） */
const planPresets = computed(() => {
  const now = Date.now()
  const base = ceilToMinute(now).getTime()
  const presets: Array<{ label: string; value: string }> = [
    { label: '+1 分钟', value: toInputMinute(new Date(base + 60_000)) },
    { label: '+5 分钟', value: toInputMinute(new Date(base + 5 * 60_000)) },
    { label: '+30 分钟', value: toInputMinute(new Date(base + 30 * 60_000)) },
  ]

  const tonight = new Date()
  tonight.setHours(20, 0, 0, 0)
  if (tonight.getTime() <= now) tonight.setDate(tonight.getDate() + 1)
  presets.push({ label: `${tonight.getDate() === new Date().getDate() ? '今晚' : '明晚'} 20:00`, value: toInputMinute(tonight) })

  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowEarly = new Date(tomorrow)
  tomorrowEarly.setHours(7, 5, 0, 0)
  presets.push({ label: '明早 07:05', value: toInputMinute(tomorrowEarly) })
  tomorrow.setHours(8, 0, 0, 0)
  presets.push({ label: '明早 08:00', value: toInputMinute(tomorrow) })

  return presets
})

const formatRemaining = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total < 60) return `${total} 秒`
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分`
}

const planError = computed(() => {
  if (!planAt.value) return '请选择计划执行时间'
  if (!Number.isFinite(planAtMs.value)) return '时间格式不正确'
  const diff = planAtMs.value - Date.now()
  if (diff < MIN_LEAD_MS) return '计划时间至少要在 1 分钟之后'
  if (diff > MAX_LEAD_MS) return '最多提前 30 天'
  return ''
})

const planPreview = computed(() => {
  if (planError.value || !Number.isFinite(planAtMs.value)) return ''
  const date = new Date(planAtMs.value)
  const text = `${date.toLocaleString('zh-CN', { hour12: false })}`
  return `将在 ${text} 执行（约 ${formatRemaining(planAtMs.value - Date.now())}后）`
})

/** 收货地址下拉选项 */
const addressOptions = computed(() =>
  addresses.value.map(item => ({
    value: item.addressId,
    label: `${item.consignee} ${maskMobile(item.mobile)} · ${item.area} ${item.address}`,
  }))
)

const canSubmit = computed(
  () =>
    !isLoading.value &&
    hasCredential.value &&
    Boolean(props.product?.productNo) &&
    !planError.value
)

const handleSubmit = async () => {
  if (!props.product || planError.value) {
    if (planError.value) toast.warning(planError.value)
    return
  }

  const data = await submit<{ taskId: string }>(
    '/api/timed-order/create',
    {
      product: {
        productId: props.product.productId,
        productName: props.product.productName || '',
        ...(props.product.productImage ? { productImage: props.product.productImage } : {}),
        productNo: props.product.productNo || '',
      },
      config: {
        orderAt: planAtMs.value,
        num: Math.max(1, Math.floor(Number(num.value) || 1)),
        payTool: payTool.value,
        ...(addressId.value ? { addressId: addressId.value } : {}),
        ...(selectedSkus.value.length ? { skus: selectedSkus.value } : {}),
      },
    },
    {
      successMessage: '定时下单任务已创建，到点会自动下单',
      failureMessage: '创建定时下单任务失败',
    }
  )

  if (data?.taskId) {
    emit('created', data.taskId)
    emit('update:open', false)
  }
}

const handleClose = () => emit('update:open', false)
const handleOpenChange = (value: boolean) => emit('update:open', value)

// 每次打开都复位：时间回到 5 分钟后，规格与地址重新按当前账号拉取
watch(
  () => props.open,
  open => {
    if (!open) return
    resetAutoOrder()
    planAt.value = defaultPlanAt()
  }
)

watch(
  () => props.product?.productId,
  () => {
    if (props.open) onProductChange()
  }
)
</script>
