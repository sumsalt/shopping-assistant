<template>
  <div class="max-w-4xl mx-auto">
    <LayoutPageHeader
      title="订单详情"
      :description="orderSn ? `订单号 ${orderSn}` : '查看订单的收货信息、优惠、运费与物流'"
    >
      <template #actions>
        <UiButton variant="outline" size="sm" @click="backToList">
          返回列表
        </UiButton>
        <UiButton size="sm" :loading="isLoading" :disabled="isLoading" @click="refresh">
          刷新
        </UiButton>
      </template>
    </LayoutPageHeader>

    <!-- 加载骨架 -->
    <div v-if="isLoading && !detail" class="space-y-4">
      <div v-for="i in 3" :key="i" class="bg-white rounded-lg border border-gray-200 p-4 space-y-3">
        <UiSkeleton variant="text" width="180" height="18" />
        <UiSkeleton variant="text" width="70%" height="14" />
        <UiSkeleton variant="text" width="50%" height="14" />
      </div>
    </div>

    <!-- 错误 -->
    <div v-else-if="error" class="bg-white rounded-lg border border-red-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <div class="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
          <svg class="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">订单详情加载失败</h3>
        <p class="text-gray-500 mb-4 break-all">{{ error }}</p>
        <UiButton variant="outline" @click="refresh">重新加载</UiButton>
      </div>
    </div>

    <div v-else-if="detail" class="space-y-4">
      <!-- 概览 -->
      <section class="bg-white rounded-lg border border-gray-200 p-4">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span class="font-mono text-sm text-gray-700">{{ detail.orderSn }}</span>
          <UiBadge :variant="statusVariant(detail.statusName)" size="sm">
            {{ detail.statusName || '未知状态' }}
          </UiBadge>
          <span class="ml-auto text-xs text-gray-500">{{ detail.addTime }}</span>
        </div>
        <div class="mt-3 flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <p class="text-xs text-gray-500">实付金额</p>
            <p class="text-xl font-semibold text-red-600">¥{{ formatAmount(detail.orderAmount) }}</p>
          </div>
          <div v-if="detail.payWay" class="min-w-0">
            <p class="text-xs text-gray-500">支付方式</p>
            <p class="text-sm text-gray-700 whitespace-pre-line">{{ detail.payWay.trim() }}</p>
          </div>
          <div v-if="detail.cancelExpireAt && isWaitPay" class="text-xs text-amber-600">
            支付截止 {{ formatDateTime(detail.cancelExpireAt) }}
          </div>
          <div v-if="detail.deliveryOptionName" class="text-xs text-gray-500">
            {{ detail.deliveryOptionName }}
          </div>
        </div>
      </section>

      <!-- 物流信息 -->
      <section class="bg-white rounded-lg border border-gray-200">
        <header class="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
          <h2 class="text-sm font-medium text-gray-900">物流信息</h2>
          <span v-if="detail.progress" class="ml-auto text-xs text-gray-500">
            已发 {{ detail.progress.shippedNum }} / {{ detail.progress.buyNum }} 件
            <template v-if="detail.progress.signedNum > 0">· 已签收 {{ detail.progress.signedNum }} 件</template>
            <template v-if="detail.progress.stockoutNum > 0">· 缺货 {{ detail.progress.stockoutNum }} 件</template>
          </span>
        </header>

        <div v-if="detail.parcels.length > 0" class="divide-y divide-gray-100">
          <div v-for="(parcel, index) in detail.parcels" :key="`${parcel.trackingNo}-${index}`" class="px-4 py-3">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span class="text-sm font-medium text-gray-900">{{ parcel.company || '快递' }}</span>
              <span class="font-mono text-sm text-blue-700 select-all">{{ parcel.trackingNo || '—' }}</span>
              <button
                v-if="parcel.trackingNo"
                type="button"
                class="text-xs text-blue-600 hover:text-blue-700"
                @click="copyTrackingNo(parcel.trackingNo)"
              >
                复制
              </button>
              <UiBadge v-if="parcel.completed" variant="success" size="sm">已签收</UiBadge>
              <span class="ml-auto text-xs text-gray-500">{{ parcel.shippingTime }}</span>
            </div>
            <p class="mt-1 text-xs text-gray-500">
              <template v-if="parcel.originName">{{ parcel.originName }}</template>
              <template v-if="parcel.buyNum > 0"> · 本包裹 {{ parcel.buyNum }} 件</template>
              <template v-if="parcel.weight !== undefined"> · {{ parcel.weight }}kg</template>
              <template v-if="parcel.fee !== undefined"> · 运费 ¥{{ formatAmount(parcel.fee) }}</template>
              <template v-if="parcel.phone"> · 客服 {{ parcel.phone }}</template>
            </p>
          </div>
        </div>

        <p v-else class="px-4 py-5 text-sm text-gray-500">
          {{ isClosed ? '订单已关闭，没有物流信息。' : '还没有物流单号，发货后可在这里查看快递公司与运单号。' }}
        </p>
      </section>

      <!-- 收货地址 -->
      <section class="bg-white rounded-lg border border-gray-200 p-4">
        <div class="flex items-center gap-2 mb-2">
          <h2 class="text-sm font-medium text-gray-900">收货信息</h2>
          <span class="ml-auto text-xs text-gray-400">下单时的收货地址快照</span>
        </div>
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span class="text-sm font-medium text-gray-900">{{ detail.address.consignee || '—' }}</span>
          <span class="text-sm text-gray-600 tabular-nums">{{ detail.address.mobile }}</span>
        </div>
        <p class="mt-1 text-sm text-gray-700 break-all">{{ detail.address.address || '—' }}</p>
      </section>

      <!-- 商品明细 -->
      <section class="bg-white rounded-lg border border-gray-200">
        <header class="flex items-center px-4 py-3 border-b border-gray-100">
          <h2 class="text-sm font-medium text-gray-900">商品明细</h2>
          <span class="ml-auto text-xs text-gray-500">共 {{ totalNum }} 件</span>
        </header>
        <div class="divide-y divide-gray-100">
          <component
            :is="item.goodsId ? 'button' : 'div'"
            v-for="(item, index) in detail.items"
            :key="`${item.goodsId}-${index}`"
            :type="item.goodsId ? 'button' : undefined"
            class="w-full flex gap-3 px-4 py-3 text-left"
            :class="item.goodsId ? 'hover:bg-gray-50 transition-colors' : ''"
            @click="item.goodsId && goToProduct(item.goodsId)"
          >
            <img
              v-if="item.goodsImage"
              :src="item.goodsImage"
              :alt="item.goodsName"
              class="w-14 h-14 rounded-md border border-gray-200 object-cover shrink-0 bg-gray-50"
              loading="lazy"
            >
            <div v-else class="w-14 h-14 rounded-md border border-gray-200 bg-gray-100 shrink-0" />

            <div class="min-w-0 flex-1">
              <p class="text-sm text-gray-900 line-clamp-2" :title="item.goodsName">
                {{ item.goodsName || '未知商品' }}
              </p>
              <p v-if="item.originName" class="mt-0.5 text-xs text-gray-400">{{ item.originName }}</p>
              <div class="mt-1 flex items-center justify-between gap-2 text-sm">
                <span class="text-gray-500">
                  ¥{{ formatAmount(item.price) }} × {{ item.num }}
                  <span v-if="item.shippedNum > 0" class="ml-1 text-xs text-gray-400">
                    （已发 {{ item.shippedNum }}）
                  </span>
                </span>
                <span v-if="item.num > 1" class="font-medium text-gray-900">
                  ¥{{ formatAmount(item.price * item.num) }}
                </span>
              </div>
            </div>
          </component>
        </div>
      </section>

      <!-- 费用与优惠 -->
      <section class="bg-white rounded-lg border border-gray-200">
        <header class="px-4 py-3 border-b border-gray-100">
          <h2 class="text-sm font-medium text-gray-900">费用与优惠</h2>
        </header>

        <div class="px-4 py-3 text-sm">
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-gray-600">商品金额</span>
              <span class="text-gray-900 tabular-nums">¥{{ formatAmount(detail.goodsAmount) }}</span>
            </div>

            <div class="flex items-center justify-between">
              <span class="text-gray-600">
                运费
                <span v-if="detail.shipping.freeShipping" class="ml-1 text-xs text-emerald-600">包邮</span>
              </span>
              <span class="text-gray-900 tabular-nums">¥{{ formatAmount(detail.shippingFee) }}</span>
            </div>

            <div
              v-for="discount in detail.discounts"
              :key="discount.title + discount.desc"
              class="flex items-center justify-between"
            >
              <span class="text-gray-600">{{ discount.title }}</span>
              <span class="text-emerald-600 tabular-nums">{{ discount.desc || `-¥${formatAmount(discountAmountOf(discount.desc))}` }}</span>
            </div>
          </div>

          <!-- 运费明细：一手按预估重量预收、按实际重量结算，差额多退少不补 -->
          <div
            v-if="!detail.shipping.freeShipping && hasShippingDetail"
            class="mt-3 rounded-md bg-gray-50 px-3 py-2.5 text-xs text-gray-600 space-y-1"
          >
            <p class="font-medium text-gray-700">运费明细</p>
            <p v-if="detail.shipping.prepaidFee !== undefined">
              预付运费 ¥{{ formatAmount(detail.shipping.prepaidFee) }}
              <template v-if="detail.shipping.weight !== undefined">（预估重量 {{ detail.shipping.weight }}kg）</template>
            </p>
            <p v-if="(detail.shipping.realFee ?? 0) > 0">
              实际运费 ¥{{ formatAmount(detail.shipping.realFee) }}
            </p>
            <p v-if="(detail.shipping.refundFee ?? 0) > 0" class="text-emerald-600">
              多退 ¥{{ formatAmount(detail.shipping.refundFee) }}
            </p>
            <p v-if="detail.shipping.tips" class="text-gray-500">{{ detail.shipping.tips }}</p>
          </div>

          <div class="mt-3 flex items-center justify-between pt-2 border-t border-gray-100">
            <span class="text-gray-700">实付</span>
            <span class="text-base font-semibold text-red-600 tabular-nums">¥{{ formatAmount(detail.orderAmount) }}</span>
          </div>
        </div>
      </section>

      <!-- 备注 -->
      <section v-if="detail.note" class="bg-white rounded-lg border border-gray-200 p-4">
        <h2 class="text-sm font-medium text-gray-900 mb-1">买家备注</h2>
        <p class="text-sm text-gray-700 whitespace-pre-line break-all">{{ detail.note }}</p>
      </section>
    </div>

    <!-- 空状态：订单号缺失 -->
    <div v-else class="bg-white rounded-lg border border-gray-200 p-8 text-center text-gray-500">
      缺少订单号，无法加载详情。
    </div>
  </div>
</template>

<script setup lang="ts">
import { useOrderDetail } from '@/composables/useOrderDetail'
import { copyText } from '@/composables/useClipboard'

definePageMeta({
  title: '订单详情',
})

const route = useRoute()
const toast = useToast()

const orderSn = computed(() => String(route.params.orderSn ?? ''))
const accountId = computed<string | null>(() => {
  const value = route.query.accountId
  return typeof value === 'string' && value.trim() ? value.trim() : null
})

const { detail, isLoading, error, refresh } = useOrderDetail(orderSn, accountId)

/** 待付款：用于决定是否展示支付截止时间 */
const isWaitPay = computed(() => {
  const item = detail.value
  if (!item) return false
  return item.status === 'wait_pay' || /待付款|待支付|等待付款/.test(item.statusName || '')
})

/** 已关闭 / 退款：物流区空态文案要区分，避免提示「发货后可查看」 */
const isClosed = computed(() =>
  /关闭|取消|退款|售后/.test(detail.value?.statusName || '')
)

/** 商品总件数 */
const totalNum = computed(() =>
  (detail.value?.items ?? []).reduce((sum, item) => sum + item.num, 0)
)

/** 是否展示运费明细块：任一拆分字段存在才展示，避免只显示一个 0 */
const hasShippingDetail = computed(() => {
  const shipping = detail.value?.shipping
  if (!shipping) return false
  return (
    shipping.prepaidFee !== undefined ||
    shipping.realFee !== undefined ||
    (shipping.refundFee ?? 0) > 0 ||
    Boolean(shipping.tips)
  )
})

/** 金额统一两位小数，缺值显示 0.00 */
const formatAmount = (value?: number): string => (value ?? 0).toFixed(2)

/** 毫秒时间戳 → 本地「MM-DD HH:mm」 */
const formatDateTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 从「-¥5.00」里取金额，用于没有现成文案时兜底 */
const discountAmountOf = (desc: string): number => {
  const match = /(\d+(?:\.\d+)?)/.exec(desc ?? '')
  return match ? Number(match[1]) : 0
}

/** 状态配色：与订单列表页保持同一套规则 */
const statusVariant = (name: string): 'default' | 'success' | 'warning' | 'danger' | 'info' => {
  if (/退款|售后|失败/.test(name)) return 'danger'
  if (/待付款|待支付|待确认/.test(name)) return 'warning'
  if (/待发货|待收货|已发货|配送|运输|待自提/.test(name)) return 'info'
  if (/完成|已收货|交易成功/.test(name)) return 'success'
  return 'default'
}

/** 返回订单列表，保留「指定账号」上下文 */
const backToList = () => {
  navigateTo(
    accountId.value
      ? { path: '/orders', query: { accountId: accountId.value } }
      : '/orders'
  )
}

/** 商品行跳站内商品详情 */
const goToProduct = (productId: string) => {
  navigateTo(`/stock/${productId}`)
}

/** 复制运单号 */
const copyTrackingNo = async (trackingNo: string) => {
  const copied = await copyText(trackingNo)
  if (copied) {
    toast.success('运单号已复制')
  } else {
    toast.error('复制失败，请长按单号手动复制')
  }
}

onMounted(refresh)

// 订单号或查看账号变化时重拉（同一页面切换订单）
watch([orderSn, accountId], () => {
  detail.value = null
  refresh()
})
</script>
