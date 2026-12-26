<template>
  <div
    :class="[
      'bg-white rounded-lg border border-gray-200 overflow-hidden hover:shadow-md transition-shadow',
      href && !selectable ? 'cursor-pointer hover:border-blue-300 transition-colors' : '',
      selectable && task.status !== 'running' ? 'cursor-pointer' : '',
      selected ? 'ring-2 ring-blue-300 border-blue-300' : '',
    ]"
    :title="href ? '点击卡片查看商品详情' : undefined"
    :tabindex="href ? 0 : undefined"
    :aria-label="href ? `查看商品详情：${task.target.name}` : undefined"
    @click="handleCardClick"
    @keydown.enter="handleCardActivate"
  >
    <div class="p-4 sm:p-5">
      <!-- 批量选择：只有非运行中的任务可以勾选 -->
      <label
        v-if="selectable"
        class="-m-1 mb-3 inline-flex items-center gap-2 rounded-lg px-1 py-1 text-sm text-gray-600 cursor-pointer select-none"
        @click.stop
      >
        <input
          type="checkbox"
          class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          :checked="selected"
          :disabled="task.status === 'running'"
          :title="task.status === 'running' ? '运行中的任务不能批量删除，请先停止' : '选择此任务'"
          @change="emit('select', task)"
        />
        <span :class="task.status === 'running' ? 'text-gray-400' : ''">
          {{ task.status === 'running' ? '运行中，不可选择' : '选择' }}
        </span>
      </label>

      <!-- 状态 + 类型 + 策略徽标；通道、创建时间、账号等次要信息收在「详情」里 -->
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
        <div class="flex flex-wrap items-center gap-2 min-w-0">
          <UiBadge :variant="statusVariant">
            {{ getStatusText(task.status) }}
          </UiBadge>
          <span class="text-xs text-gray-400">{{ kindLabel }}</span>
        </div>

        <div v-if="task.badges.length" class="flex flex-wrap items-center gap-1.5 text-xs">
          <span
            v-for="badge in task.badges"
            :key="badge.text"
            :class="['px-2 py-0.5 rounded-md border', badgeClass(badge.tone)]"
          >
            {{ badge.text }}
          </span>
        </div>
      </div>

      <!-- 目标 -->
      <TaskTarget :target="task.target" />

      <!-- 指标 -->
      <div v-if="task.stats.length" class="flex flex-wrap items-center gap-2 mt-3 text-sm">
        <div
          v-for="stat in task.stats"
          :key="stat.key"
          :class="['flex items-center gap-1.5 px-3 py-1.5 rounded-lg border', statClass(stat.tone)]"
        >
          <span class="font-medium">{{ stat.value }}</span>
          <span class="opacity-80">{{ stat.label }}</span>
        </div>
      </div>

      <!-- 详情：通道、创建时间、账号与运行节奏默认收起 -->
      <div
        v-if="detailsOpen"
        class="mt-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2.5 text-xs text-gray-500"
      >
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span>创建：{{ formatTime(task.createdAt) }}</span>
          <span v-if="channelLabel" :title="channelTitle">通道：{{ channelLabel }}</span>
          <span
            v-if="account"
            :class="account.missing ? 'text-red-600' : account.active ? '' : 'text-amber-600'"
            :title="accountTitle"
          >
            账号：{{ accountText }}
          </span>
        </div>
        <div v-if="configChips.length" class="mt-2 flex flex-wrap items-center gap-1.5">
          <span
            v-for="chip in configChips"
            :key="chip"
            class="rounded border border-gray-200 bg-white px-2 py-0.5 text-gray-600"
          >
            {{ chip }}
          </span>
        </div>
      </div>

      <!-- 错误 -->
      <div v-if="task.lastError" class="mt-3 p-3 bg-red-50 border border-red-100 rounded-lg text-sm text-red-700">
        {{ task.lastError }}
      </div>

      <!-- 提示（等待规格 / 到价无货 / 下单失败） -->
      <div
        v-if="task.notice"
        :class="['mt-3 p-3 rounded-lg border text-sm', noticeClass]"
      >
        <p class="font-medium">{{ task.notice.title }}</p>
        <p v-if="task.notice.detail" class="mt-1 text-xs opacity-90">{{ task.notice.detail }}</p>
      </div>

      <!-- 订单 -->
      <div v-if="task.order" class="mt-3 p-3 rounded-lg bg-green-50 border border-green-100 text-sm text-green-800">
        <p class="font-medium">✓ 已自动创建订单</p>
        <div class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <span>订单号：<strong class="tabular-nums">{{ task.order.orderSn }}</strong></span>
          <span v-if="task.order.amount !== undefined">金额：{{ formatAmount(task.order.amount) }}</span>
          <span v-if="task.order.items?.length">
            规格：{{ task.order.items.map(item => `${item.skuLabel} × ${item.num}`).join('、') }}
          </span>
          <span v-else-if="task.order.skuLabel">
            规格：{{ task.order.skuLabel }}<template v-if="task.order.num"> × {{ task.order.num }}</template>
          </span>
          <span v-if="task.order.expireAt">付款截止：{{ formatExpire(task.order.expireAt) }}</span>
        </div>
        <p class="mt-2 text-xs text-green-700">
          订单已锁库存但尚未付款，请到一手 App「我的 → 待付款」完成支付，超时会自动关闭。
        </p>
      </div>

      <!-- 最近事件：默认只显示最新一条，其余可展开 -->
      <div v-if="task.events.length" class="mt-3 pt-3 border-t border-gray-100">
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <p class="text-sm font-medium text-gray-700">最近记录</p>
          <button
            v-if="task.events.length > 1"
            type="button"
            class="text-xs text-blue-600 hover:text-blue-700 hover:underline"
            :aria-expanded="eventsExpanded"
            @click="eventsExpanded = !eventsExpanded"
          >
            {{ eventsExpanded ? '收起' : `展开全部 ${task.events.length} 条` }}
          </button>
        </div>
        <TaskEventList :events="visibleEvents" />
      </div>

      <!-- 操作：按钮多时（如 Tab 监控的「累计商品」）自动换行，避免溢出卡片 -->
      <div class="flex flex-wrap items-center gap-2 pt-3 mt-3 border-t border-gray-100 [&>*]:shrink-0">
        <UiButton
          v-if="task.status === 'running'"
          variant="outline"
          size="sm"
          class="text-amber-600 border-amber-200 hover:bg-amber-50 hover:border-amber-300"
          :disabled="busy"
          @click="emit('stop', task)"
        >
          停止
        </UiButton>
        <UiButton
          variant="outline"
          size="sm"
          class="text-blue-600 border-blue-200 hover:bg-blue-50 hover:border-blue-300"
          :disabled="busy"
          @click="emit('restart', task)"
        >
          重新发起
        </UiButton>
        <UiButton
          variant="outline"
          size="sm"
          class="text-red-600 border-red-200 hover:bg-red-50 hover:border-red-300"
          :disabled="busy"
          @click="emit('delete', task)"
        >
          删除
        </UiButton>
        <slot name="actions" :task="task" />
        <UiButton
          variant="outline"
          size="sm"
          class="ml-auto text-gray-500"
          :aria-expanded="detailsOpen"
          :title="detailsOpen ? '收起通道、账号与运行节奏' : '查看通道、账号与运行节奏'"
          @click="detailsOpen = !detailsOpen"
        >
          {{ detailsOpen ? '收起详情' : '详情' }}
          <svg
            class="ml-1 h-3.5 w-3.5 transition-transform"
            :class="detailsOpen ? 'rotate-180' : ''"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
          </svg>
        </UiButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { TaskKind, TaskSummary, Tone } from '@core/contract'
import {
  formatAmount,
  formatDuration,
  formatExpire,
  formatTime,
  getStatusColor,
  getStatusText,
} from '@/utils/taskFormat'

const props = defineProps<{
  task: TaskSummary
  busy?: boolean
  /** 批量删除模式：卡片左上角出现勾选框，点击卡片本身不再跳转详情 */
  selectable?: boolean
  selected?: boolean
}>()

const emit = defineEmits<{
  stop: [task: TaskSummary]
  restart: [task: TaskSummary]
  delete: [task: TaskSummary]
  select: [task: TaskSummary]
}>()

const KIND_LABEL: Record<TaskKind, string> = {
  stock: '到货监控',
  price: '价格监控',
  tab: 'Tab 监控',
  renew: '订单续期',
  'timed-order': '定时下单',
}

const kindLabel = computed(() => KIND_LABEL[props.task.kind])

/** 到货 / 价格任务的监控通道标签；其他 kind 不展示 */
const channelLabel = computed(() => {
  if (props.task.kind !== 'stock' && props.task.kind !== 'price') return ''
  return props.task.config.channel === 'collection' ? '收藏夹' : '普通'
})

/** 通道标签的说明文案 */
const channelTitle = computed(() =>
  props.task.config.channel === 'collection'
    ? '收藏夹通道：由共享收藏夹引擎托管轮询，不依赖本任务的登录态'
    : '普通通道：该任务使用自己的账号凭证独立轮询'
)

/** 详情区（通道、创建时间、账号、运行节奏）默认收起，避免卡片过长 */
const detailsOpen = ref(false)
/** 最近记录默认只展示最新一条，点击后展开全部（列表接口最多返回 5 条） */
const eventsExpanded = ref(false)
const visibleEvents = computed(() =>
  eventsExpanded.value ? props.task.events : props.task.events.slice(0, 1)
)

/** 任务创建时固化的请求账号（切换当前账号不会改变运行中的任务） */
const account = computed(() => props.task.account ?? null)

const accountText = computed(() => {
  const current = account.value
  if (!current) return ''
  return current.missing || current.active ? current.label : `${current.label}·非当前`
})

const accountTitle = computed(() => {
  const current = account.value
  if (!current) return ''
  if (current.missing) return '该账号已从账号管理删除，任务仍在使用创建时的凭证，可能已失效'
  if (current.active) return '任务使用该账号的登录态（创建任务时固化）'
  return '任务使用的是创建时的账号凭证，与当前激活账号不同；需要换号请重新发起任务'
})

const statusVariant = computed(() => getStatusColor(props.task.status))

/** 商品目标按 goods_id 跳详情（与 App 详情页一致）；非商品目标整卡不可点 */
const href = computed(() =>
  props.task.target.type === 'product' && props.task.target.id
    ? `/stock/${encodeURIComponent(props.task.target.id)}`
    : ''
)

/** 卡片内的按钮、输入框、链接等交互元素不触发整卡跳转 */
const isInteractiveTarget = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  !!target.closest('a, button, input, select, textarea, label, [role="button"], [role="link"]')

const handleCardClick = (event: MouseEvent) => {
  // 批量模式下整卡点击都是「选中 / 取消」，避免用户误跳详情
  if (props.selectable) {
    if (isInteractiveTarget(event.target)) return
    if (props.task.status !== 'running') emit('select', props.task)
    return
  }
  if (!href.value || isInteractiveTarget(event.target)) return
  navigateTo(href.value)
}

const handleCardActivate = (event: KeyboardEvent) => {
  if (props.selectable) {
    if (props.task.status !== 'running') emit('select', props.task)
    return
  }
  if (!href.value || isInteractiveTarget(event.target)) return
  navigateTo(href.value)
}

const badgeClass = (tone: Tone): string =>
  ({
    neutral: 'bg-gray-50 text-gray-600 border-gray-100',
    info: 'bg-blue-50 text-blue-600 border-blue-100',
    success: 'bg-green-50 text-green-600 border-green-100',
    warning: 'bg-orange-50 text-orange-600 border-orange-100',
    danger: 'bg-red-50 text-red-600 border-red-100',
    up: 'bg-red-50 text-red-600 border-red-100',
    down: 'bg-green-50 text-green-600 border-green-100',
  })[tone]

const statClass = (tone?: Tone): string =>
  ({
    neutral: 'bg-gray-50 border-gray-100 text-gray-600',
    info: 'bg-blue-50 border-blue-100 text-blue-600',
    success: 'bg-green-50 border-green-100 text-green-700',
    warning: 'bg-amber-50 border-amber-100 text-amber-700',
    danger: 'bg-red-50 border-red-100 text-red-700',
    up: 'bg-red-50 border-red-100 text-red-600',
    down: 'bg-green-50 border-green-100 text-green-600',
  })[tone ?? 'neutral']

const noticeClass = computed(() => {
  const tone = props.task.notice?.tone
  return tone === 'danger'
    ? 'bg-red-50 border-red-100 text-red-700'
    : 'bg-amber-50 border-amber-100 text-amber-800'
})

/** 配置信息：只放「运行节奏」，策略类信息在 badges 里 */
const configChips = computed(() => {
  const config = props.task.config
  const chips: string[] = []
  if (config.interval) chips.push(`每 ${config.interval} 秒`)
  if (config.duration) chips.push(`最多 ${formatDuration(config.duration)}`)
  if (config.fullScanEvery) chips.push(`每 ${config.fullScanEvery} 次首页全量`)
  return chips
})
</script>
