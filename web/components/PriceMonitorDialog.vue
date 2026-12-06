<template>
  <UiDialog
    :open="open"
    title="价格监控"
    @update:open="handleOpenChange"
  >
    <!-- 设置参数 -->
    <div class="space-y-5">
      <!-- 商品摘要（一个任务只监控一个商品） -->
      <div v-if="displayProduct" class="flex items-center gap-3 p-2 bg-gray-50 rounded-lg">
        <div class="w-10 h-10 flex-shrink-0 rounded overflow-hidden bg-gray-100">
          <img
            v-if="displayProduct.productImage"
            :src="displayProduct.productImage"
            :alt="displayProduct.productName"
            class="w-full h-full object-cover"
          >
          <div v-else class="w-full h-full flex items-center justify-center">
            <svg class="w-5 h-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium text-gray-900 truncate">
            {{ displayProduct.productName || displayProduct.productId }}
          </p>
          <p class="text-xs text-gray-500">ID：{{ displayProduct.productId }}</p>
        </div>
      </div>

      <!-- 登录态提示 -->
      <div
        v-if="!hasCredential"
        class="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800"
      >
        价格监控只监控登录态下的拿货价，请先在
        <NuxtLink to="/accounts" class="underline font-medium">账号管理</NuxtLink>
        中选择带登录态的账号并设为当前账号。
      </div>

      <!-- 检测通道 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-1">检测通道</label>
        <UiSelect v-model="channel" :options="channelOptions" :disabled="isLoading" />
        <p class="mt-1 text-xs text-gray-400">
          收藏夹通道由单个共享循环批量监控（需在系统配置里指定专用账号），只支持按指定价格下单，不支持折扣 / 优惠券计算
        </p>
        <p v-if="channel === 'collection'" class="mt-1 text-xs text-blue-600">
          监控账号：系统配置里的收藏夹专用账号 · 下单账号：{{ orderAccountLabel }}
        </p>
      </div>

      <!-- 监控时长 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-1">监控时长</label>
        <UiSelect v-model="duration" :options="TASK_DURATION_OPTIONS" :disabled="isLoading" />
      </div>

      <!-- 通知条件 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-1">通知条件</label>
        <div class="grid grid-cols-3 gap-2">
          <button
            v-for="option in notifyOptions"
            :key="option.value"
            type="button"
            :disabled="isLoading"
            :class="[
              'px-2 py-2 text-sm rounded-lg border transition-colors whitespace-nowrap',
              notifyOn === option.value
                ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                : 'border-gray-300 text-gray-600 hover:bg-gray-50',
            ]"
            @click="notifyOn = option.value"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <!-- 最小变动 -->
      <UiInput
        v-model="minPriceDeltaInput"
        type="number"
        label="最小变动金额（元）"
        hint="低于该金额的变动不通知"
        :disabled="isLoading"
      />

      <!-- 价格到点自动下单 -->
      <div
        class="rounded-lg border p-3 transition-colors"
        :class="autoOrderEnabled ? 'border-orange-200 bg-orange-50/40' : 'border-gray-200'"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-sm font-medium text-gray-900">价格到点自动下单</p>
            <p class="mt-0.5 text-xs text-gray-500">
              拿货价低于或等于目标价（或折扣低于目标折扣）时自动创建待付款订单，否则只发邮件提醒
            </p>
          </div>
          <UiSwitch
            :model-value="autoOrderEnabled"
            @update:model-value="(v) => (autoOrderEnabled = toBoolean(v))"
          />
        </div>
      </div>

      <template v-if="autoOrderEnabled">
        <!-- 触发方式 -->
        <div class="flex items-center gap-2">
          <label class="text-sm font-medium text-gray-700">触发方式</label>
          <label class="flex items-center gap-1 text-sm text-gray-700 cursor-pointer">
            <input v-model="autoOrderMode" type="radio" value="price" :disabled="isLoading" class="rounded border-gray-300">
            目标价
          </label>
          <label
            class="flex items-center gap-1 text-sm cursor-pointer"
            :class="channel === 'collection' ? 'text-gray-400 cursor-not-allowed' : 'text-gray-700'"
          >
            <input
              v-model="autoOrderMode"
              type="radio"
              value="discount"
              :disabled="isLoading || channel === 'collection'"
              class="rounded border-gray-300"
            >
            折扣<span v-if="channel === 'collection'" class="text-xs">（收藏夹通道不支持）</span>
          </label>
        </div>
        <div
          v-if="!hasCredential"
          class="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800"
        >
          自动下单必须使用登录态，请先在
          <NuxtLink to="/accounts" class="underline font-medium">账号管理</NuxtLink>
          中选择带登录态的账号并设为当前账号。也可以关掉开关，只做价格提醒。
        </div>

        <template v-else>
          <UiInput
            v-if="autoOrderMode === 'price'"
            v-model="targetPriceInput"
            type="number"
            label="目标价（元）"
            hint="拿货价低于或等于该价格时自动下单"
            :error="targetPriceError"
            :disabled="isLoading"
          />
          <UiInput
            v-else
            v-model="targetDiscountInput"
            type="number"
            label="目标折扣（折）"
            hint="当前折扣低于或等于该折扣时自动下单，例如 2.4 表示 2.4 折"
            :error="targetDiscountError"
            :disabled="isLoading"
          />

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
              <p class="mt-1 text-xs text-gray-500">库存不足时按实际可买数量下单；多个规格都有货时合并成一单</p>
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 mb-1">支付方式</label>
              <UiSelect v-model="payTool" :options="PAY_TOOL_OPTIONS" :disabled="isLoading" />
            </div>
          </div>

          <!-- 买够件数才结束 -->
          <div class="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2.5">
            <div class="min-w-0">
              <p class="text-sm font-medium text-gray-900">买够 {{ num }} 件才结束任务</p>
              <p class="mt-0.5 text-xs text-gray-500">
                开启后每轮按剩余件数下单，累计买够设定件数才结束；默认关闭时下一单成功即结束
              </p>
            </div>
            <UiSwitch
              :model-value="requireFullNum"
              @update:model-value="(v) => (requireFullNum = toBoolean(v))"
            />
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

          <!-- 规格 -->
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="block text-sm font-medium text-gray-700">指定规格</label>
              <div v-if="skus.length > 0" class="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  class="text-blue-600 hover:underline"
                  @click="selectAllSkus"
                >
                  全选
                </button>
                <button
                  type="button"
                  class="text-gray-500 hover:underline"
                  :disabled="selectedSkus.length === 0"
                  @click="selectedSkus = []"
                >
                  清空
                </button>
              </div>
            </div>

            <div v-if="isLoadingSkus" class="py-2 text-xs text-gray-500">加载规格中…</div>
            <div v-else-if="skuError" class="py-2 text-xs text-amber-600">
              {{ skuError }}（将下单全部规格）
            </div>
            <div v-else-if="skus.length === 0" class="py-2 text-xs text-gray-500">
              暂未读取到规格，将下单全部有货规格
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
              <p class="mt-1 text-xs">购物车已清理，未生成订单</p>
            </template>
            <template v-else>
              <p class="font-medium">预检失败（{{ precheck.stage ? stageText(precheck.stage) : '未知环节' }}）</p>
              <p class="mt-1">{{ precheck.message }}</p>
            </template>
          </div>
        </template>
      </template>

      <!-- 检测节奏说明 -->
      <div class="p-3 bg-blue-50 rounded-lg text-sm text-blue-700">
        检测节奏由全局双层请求闸门自动控制，无需设置间隔。
        <p class="mt-1 text-xs text-blue-600">
          IP 层与账号层均约 1 秒放行一次（风控验证分支）；监控时长到期后自动结束。
        </p>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <UiButton
          variant="outline"
          class="flex-1"
          :disabled="isLoading"
          @click="handleClose"
        >
          取消
        </UiButton>
        <UiButton
          v-if="autoOrderEnabled && hasCredential"
          variant="outline"
          class="flex-1"
          :loading="isChecking"
          :disabled="isLoading || isChecking || !product?.productNo"
          @click="handlePrecheck"
        >
          预检
        </UiButton>
        <UiButton
          variant="primary"
          class="flex-1"
          :loading="isLoading"
          :disabled="isLoading || !hasCredential || (autoOrderEnabled && !product?.productNo)"
          @click="handleSubmit"
        >
          {{ isLoading ? '创建中' : '开始监控' }}
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import {
  DEFAULT_PRICE_MONITOR_DURATION,
  type PriceMonitorProduct,
  type PriceAutoOrderOptions,
  type PriceNotifyOn,
} from '~/composables/usePriceMonitor'

import { toBoolean, maskMobile, stageText } from '@/utils/autoOrder'

// 组件属性
interface Props {
  open: boolean
  /** 要监控的商品，只能从商品详情页打开 */
  product?: PriceMonitorProduct | null
}

const props = withDefaults(defineProps<Props>(), {
  product: null,
})

// 定义事件
const emit = defineEmits<{
  'update:open': [value: boolean]
  created: [taskId: string]
}>()

const toast = useToast()
const { createPriceMonitorTask, isLoading } = usePriceMonitor()
const { checkStock } = useStock()

// 检测通道（有配置收藏夹账号时打开默认收藏夹，见下方 open watch）
const channel = ref<'normal' | 'collection'>('normal')
// 收藏夹通道：监控走系统配置里的专用账号，下单走「当前账号」
const configStore = useConfigStore()
const orderAccountLabel = computed(() => {
  const account = configStore.activeAccount
  if (!account) return '当前未选账号'
  return account.title || account.uin || account.phone || '当前账号'
})
const channelOptions = [
  { value: 'normal' as const, label: '普通通道（每个任务独立检测）' },
  { value: 'collection' as const, label: '收藏夹通道（共享循环批量检测）' },
]
// 监控时长（默认 14 天，档位见 TASK_DURATION_OPTIONS）
const duration = ref(DEFAULT_PRICE_MONITOR_DURATION)
// 通知条件
const notifyOn = ref<PriceNotifyOn>('any')
// 最小变动金额
const minPriceDeltaInput = ref('0.01')

/**
 * 商品货号
 *
 * 价格监控本身不需要货号，只有自动下单与预检要用，所以按需查一次并缓存。
 */
const productNoCache = ref('')
const resolveProductNo = async (): Promise<string> => {
  if (productNoCache.value) {
    return productNoCache.value
  }
  if (props.product?.productNo) {
    productNoCache.value = props.product.productNo
    return productNoCache.value
  }

  const productId = props.product?.productId
  if (!productId) {
    return ''
  }

  const result = await checkStock(productId)
  productNoCache.value = result?.productNo || ''
  return productNoCache.value
}

/** 自动下单的共享表单逻辑（与到货监控同一份） */
const {
  hasCredential,
  autoOrderEnabled,
  autoOrderMode,
  targetPriceInput,
  targetPriceError,
  targetDiscountInput,
  targetDiscountError,
  num,
  payTool,
  requireFullNum,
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
  validateTrigger,
  selection,
  reset: resetAutoOrder,
} = useAutoOrderForm({
  resolveProductNo,
  resolveProductId: () => displayProduct.value?.productId,
  withTrigger: true,
  // 价格监控自动下单默认 5 件（与「一键下单」上限一致）
  defaultNum: 5,
  // 默认就打开自动下单，按折扣触发，预填 2.1 折
  defaultEnabled: true,
  defaultMode: 'discount',
  defaultTargetDiscount: '2.1',
  // 弹窗关闭时不要在后台预取地址 / 规格
  isActive: () => props.open,
})

/** 收货地址下拉选项 */
const addressOptions = computed(() =>
  addresses.value.map(item => ({
    value: item.addressId,
    label: `${item.consignee} ${maskMobile(item.mobile)} · ${item.area} ${item.address}`,
  }))
)

const notifyOptions: Array<{ value: PriceNotifyOn; label: string }> = [
  { value: 'any', label: '涨跌都通知' },
  { value: 'drop', label: '仅降价' },
  { value: 'rise', label: '仅涨价' },
]

// 实际要监控的商品（一个任务只监控一个商品）
const displayProduct = computed(() => props.product)

// 关闭弹窗
const handleClose = () => {
  emit('update:open', false)
}

// 外部控制开关
const handleOpenChange = (value: boolean) => {
  emit('update:open', value)
}

// 提交
const handleSubmit = async () => {
  if (!displayProduct.value) {
    toast.warning('缺少商品信息，请从商品详情页重新打开')
    return
  }

  const minPriceDelta = Number(minPriceDeltaInput.value)

  /** 价格到点自动下单配置 */
  let autoOrder: PriceAutoOrderOptions | undefined

  if (autoOrderEnabled.value) {
    if (!hasCredential.value) {
      toast.warning('自动下单需要一手登录态，请先在账号管理中选择账号')
      return
    }

    const no = await resolveProductNo()
    if (!no) {
      toast.warning('缺少商品货号，无法自动下单')
      return
    }

    // 收藏夹通道不支持折扣，强制按指定价格触发
    if (channel.value === 'collection') autoOrderMode.value = 'price'

    const trigger = validateTrigger()
    if (!trigger) {
      return
    }
    if (channel.value === 'collection' && trigger.mode !== 'price') {
      toast.warning('收藏夹通道只支持指定价格下单')
      return
    }

    autoOrder = {
      enabled: true,
      triggerMode: trigger.mode,
      ...(trigger.targetPrice !== undefined ? { targetPrice: trigger.targetPrice } : {}),
      ...(trigger.targetDiscount !== undefined ? { targetDiscount: trigger.targetDiscount } : {}),
      ...selection(),
    }
  }

  const taskId = await createPriceMonitorTask(displayProduct.value, {
    duration: duration.value,
    notifyOn: notifyOn.value,
    minPriceDelta: Number.isFinite(minPriceDelta) && minPriceDelta > 0 ? minPriceDelta : 0.01,
    ...(autoOrder ? { autoOrder } : {}),
    channel: channel.value,
  })

  if (taskId) {
    emit('created', taskId)
    handleClose()
  }
}

// 收藏夹通道不支持折扣计算：一旦选中，触发模式强制切「目标价」，
// 折扣单选项在模板里已 disabled；这里再兜底保证数据一致（含默认选中/手动切换两条路径）
watch(channel, value => {
  if (value === 'collection') autoOrderMode.value = 'price'
})

// 每次打开时重置状态（自动下单部分交给共享表单复位）
watch(
  () => props.open,
  async open => {
    if (!open) {
      return
    }

    duration.value = DEFAULT_PRICE_MONITOR_DURATION
    notifyOn.value = 'any'
    minPriceDeltaInput.value = '0.01'
    productNoCache.value = props.product?.productNo || ''
    resetAutoOrder()

    // 先确保服务端配置已加载：插件是异步 load，弹窗若抢在前面打开会拿到空值误判
    await configStore.load()
    // 有配置收藏夹账号才默认收藏夹；watch(channel) 会同步把触发模式切到目标价
    channel.value = (configStore.effectiveCollectionAccountId || configStore.collectionAccountId) ? 'collection' : 'normal'
  }
)
</script>
