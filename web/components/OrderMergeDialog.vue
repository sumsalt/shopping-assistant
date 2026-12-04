<template>
  <UiDialog
    :open="open"
    title="合并待支付订单"
    size="md"
    @update:open="handleOpenChange"
  >
    <div class="space-y-4">
      <!-- 危险提示：edit 会真实关闭原订单 -->
      <div class="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
        <svg class="w-4 h-4 mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77.333.192 3 1.732 3z" />
        </svg>
        <span>
          将关闭选中的 {{ orders.length }} 笔原订单，把它们包含的商品合并为一笔新订单；新订单需在一手 App 内重新支付。
        </span>
      </div>

      <!-- SKU 冲突：同款同规格合并会丢件，禁止提交 -->
      <div
        v-if="conflicts.length > 0"
        class="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700"
      >
        <p class="font-medium">所选订单含相同商品规格，无法合并</p>
        <ul class="mt-1 space-y-0.5">
          <li v-for="(conflict, index) in conflicts.slice(0, 3)" :key="index">
            {{ conflict.label }}：{{ conflict.orderSns.join('、') }}
          </li>
        </ul>
        <p v-if="conflicts.length > 3" class="mt-1">另有 {{ conflicts.length - 3 }} 处冲突</p>
        <p class="mt-1">合并会导致商品丢失，请先调整其中一笔的规格或数量后再试。</p>
      </div>

      <!-- 待合并订单明细 -->
      <div class="space-y-2">
        <div
          v-for="order in orders"
          :key="order.orderSn"
          class="rounded-lg border border-gray-200 px-3 py-2"
        >
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-mono text-gray-700">{{ order.orderSn }}</span>
            <span class="text-gray-900">¥{{ formatAmount(order.orderAmount) }}</span>
          </div>
          <div class="mt-1 text-[11px] text-gray-500 leading-4">
            {{ order.items.map(i => `${i.goodsName || '商品'} ${specOf(i)} ×${i.num}`).join('、') }}
          </div>
        </div>
      </div>

      <!-- 合计 -->
      <div class="flex items-center justify-between border-t border-gray-100 pt-3 text-sm">
        <span class="text-gray-500">{{ orders.length }} 笔订单合计</span>
        <strong class="text-base text-red-600">¥{{ formatAmount(totalAmount) }}</strong>
      </div>
      <p class="text-[11px] text-gray-400">
        实际应付金额以新订单结算为准（合并后运费/优惠可能变化）。
      </p>

      <!-- 支付方式 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-1">支付方式</label>
        <UiSelect v-model="payTool" :options="PAY_TOOL_OPTIONS" :disabled="isSubmitting" />
        <p class="mt-1 text-[11px] text-gray-400">若该账号不支持所选方式，将自动回落到可用方式。</p>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-3">
        <UiButton variant="outline" class="flex-1" :disabled="isSubmitting" @click="close">
          取消
        </UiButton>
        <UiButton class="flex-1" :loading="isSubmitting" :disabled="isSubmitting || conflicts.length > 0" @click="submit">
          确认合并
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import type { OrderListItem } from '@core'
// 纯函数模块，避免从 @core 根入口带入 email 等 Node-only 依赖
import { findMergeSkuConflicts } from '@core/merge-sku'

const props = defineProps<{
  open: boolean
  /** 选中的待支付订单 */
  orders: OrderListItem[]
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  merged: [orderSn: string]
}>()

const toast = useToast()
const payTool = ref<'1' | '4'>('4')
const isSubmitting = ref(false)

const totalAmount = computed(() =>
  props.orders.reduce((sum, order) => sum + (order.orderAmount ?? 0), 0)
)

/**
 * 同款同规格冲突：一手退回购物车时同 SKU 会互相覆盖，第二笔订单被关闭但商品丢失。
 * 检测到冲突即禁止合并，必须由用户先调整规格/数量。
 */
const conflicts = computed(() =>
  findMergeSkuConflicts(
    props.orders.map(order => ({ orderSn: order.orderSn, items: order.items }))
  )
)

/** 规格展示：优先结构化 SKU 键，回退 specText（去掉件数） */
const specOf = (item: OrderListItem['items'][number]): string => {
  if (item.specKeys && item.specKeys.length > 0) {
    return item.specKeys.map(key => key.replace('|', ' ').trim()).join(' / ')
  }
  return (item.specText || '').replace(/\s*×\s*\d+\s*/g, ' ').trim()
}

const formatAmount = (value?: number): string => (value ?? 0).toFixed(2)

const close = () => {
  if (isSubmitting.value) return
  emit('update:open', false)
}

const handleOpenChange = (value: boolean) => {
  if (!value) close()
}

const submit = async () => {
  if (isSubmitting.value) return
  if (props.orders.length < 2) {
    toast.error('请至少选择两笔待支付订单')
    return
  }
  if (conflicts.value.length > 0) {
    toast.error('所选订单含相同商品规格，无法合并')
    return
  }
  isSubmitting.value = true
  try {
    const response = await $fetch<{
      success: boolean
      data?: {
        success: boolean
        orderSn?: string
        message?: string
        editedSns?: string[]
        skippedSns?: string[]
      }
      error?: { message?: string }
    }>('/api/order/merge', {
      method: 'POST',
      body: {
        orderSns: props.orders.map(o => o.orderSn),
        payTool: payTool.value,
      },
    })

    const payload = response.data
    if (response.success && payload?.success && payload.orderSn) {
      const skipped = payload.skippedSns ?? []
      const base = `合并成功，新订单 ${payload.orderSn}，请到一手 App 付款`
      if (skipped.length > 0) {
        // 有订单 edit 失败被跳过：仍保持原状（待支付/已关闭），提醒用户
        toast.warning(
          `${base}。${skipped.length} 笔订单（${skipped.join('、')}）编辑失败被跳过，仍待支付，可能残留在购物车`,
          { duration: 8000 }
        )
      } else {
        toast.success(base)
      }
      emit('merged', payload.orderSn)
      emit('update:open', false)
      return
    }
    const message = payload?.message || response.error?.message || '合并失败'
    toast.error(message.length > 160 ? message.slice(0, 160) + '…' : message)
  } catch (err) {
    const message =
      (err as { data?: { error?: { message?: string } } })?.data?.error?.message ||
      (err instanceof Error ? err.message : '合并请求失败')
    toast.error(message)
  } finally {
    isSubmitting.value = false
  }
}
</script>
