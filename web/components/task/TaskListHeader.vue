<template>
  <LayoutPageHeader :title="title" :description="description">
    <template #actions>
      <UiButton
        class="shrink-0"
        variant="outline"
        size="sm"
        :disabled="isLoading"
        @click="emit('refresh')"
      >
        <svg class="w-4 h-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
          />
        </svg>
        刷新
      </UiButton>
      <slot name="actions" />
    </template>
  </LayoutPageHeader>

  <!-- 筛选 + 批量操作工具栏：标题区只保留刷新与页面主操作，避免按钮堆叠 -->
  <div
    v-if="total > 0"
    class="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 shadow-sm"
  >
    <!-- 搜索：前端本地过滤，匹配商品名 / 货号 / 任务 ID / 账号 / 订单号 -->
    <div class="min-w-[9rem] flex-1 sm:max-w-60">
      <UiInput
        :model-value="searchQuery"
        type="search"
        size="sm"
        placeholder="搜索商品 / 货号 / 订单号"
        clearable
        aria-label="搜索任务"
        @update:model-value="emit('update:searchQuery', $event)"
      />
    </div>

    <!-- 状态筛选：数量按其他筛选条件联动统计 -->
    <UiSelect
      v-model="statusFilterModel"
      :options="filterOptions"
      size="sm"
      :block="false"
      max-width="9rem"
      aria-label="按状态筛选任务"
    />

    <!-- 账号筛选：按任务绑定的账号过滤，选项由列表数据聚合 -->
    <UiSelect
      v-model="accountFilterModel"
      :options="accountFilterOptions"
      size="sm"
      :block="false"
      max-width="9rem"
      aria-label="按账号筛选任务"
    />

    <!-- 出口筛选：价格/到货监控默认选中当前出口，可切换全部或其他出口 -->
    <UiSelect
      v-if="showEgressFilter && egressOptions.length > 0"
      :model-value="egressFilter"
      :options="egressSelectOptions"
      size="sm"
      :block="false"
      max-width="10rem"
      aria-label="按出口筛选任务"
      @update:model-value="emit('update:egressFilter', String($event))"
    />

    <div class="ml-auto flex shrink-0 items-center gap-2">
      <span class="hidden text-xs text-gray-400 tabular-nums md:inline">
        当前 {{ visibleCount }} 个
      </span>
      <TaskBatchMenu
        :running-count="runningCount"
        :stopped-count="stoppedCount"
        :deletable-count="deletableCount"
        :allow-restart-running="allowRestartRunning"
        :bulk-mode="bulkMode"
        :busy="batchBusy"
        @stop-running="emit('stopRunning')"
        @restart-stopped="emit('restartStopped')"
        @restart-running="emit('restartRunning')"
        @toggle-bulk="emit('update:bulkMode', !bulkMode)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 任务列表页统一头部
 *
 * 五个任务列表页（到货 / 价格 / Tab / 续期 / 定时下单）共用：
 * - 标题区：标题 + 说明，右侧只放刷新与各页主操作（actions 插槽）
 * - 工具栏：搜索 / 状态 / 账号 / 出口筛选，以及收进菜单的批量操作
 * 批量动作只作用于当前筛选结果，具体范围由页面的筛选后列表决定。
 */
import {
  ALL_EGRESS_FILTER,
  TASK_STATUS_VALUES,
  type TaskStatusCounts,
  type TaskStatusFilter,
  type TaskAccountFilter,
  type TaskAccountOption,
  type TaskEgressFilter,
  type TaskEgressOption,
} from '@core/utils/task-filter'
import { getStatusText } from '@/utils/taskFormat'

const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    isLoading: boolean
    /** 任务总数（未筛选） */
    total: number
    /** 当前筛选结果任务数 */
    visibleCount?: number
    counts: TaskStatusCounts
    modelValue: TaskStatusFilter
    /** 账号筛选项（由列表数据聚合） */
    accountOptions: TaskAccountOption[]
    accountFilter: TaskAccountFilter
    /** 关键词搜索（前端本地过滤） */
    searchQuery: string
    /** 是否处于批量删除模式 */
    bulkMode: boolean
    /** 是否支持「重发运行中」（仅原地重建语义的任务类型开启） */
    allowRestartRunning?: boolean
    /** 当前筛选结果里运行中的任务数（批量停止/重发范围） */
    runningCount?: number
    /** 当前筛选结果里已停止的任务数（批量重新启动范围） */
    stoppedCount?: number
    /** 当前筛选结果里可删除（非运行中）的任务数 */
    deletableCount?: number
    /** 批量请求进行中 */
    batchBusy?: boolean
    /** 是否显示出口筛选（价格监控 / 到货监控开启） */
    showEgressFilter?: boolean
    /** 出口筛选值：'all' 全部出口，其余为出口 IP 标识 */
    egressFilter?: TaskEgressFilter
    /** 出口筛选项（由列表数据聚合） */
    egressOptions?: TaskEgressOption[]
  }>(),
  {
    visibleCount: 0,
    allowRestartRunning: false,
    runningCount: 0,
    stoppedCount: 0,
    deletableCount: 0,
    batchBusy: false,
    showEgressFilter: false,
    egressFilter: ALL_EGRESS_FILTER,
    egressOptions: () => [],
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: TaskStatusFilter]
  'update:accountFilter': [value: TaskAccountFilter]
  'update:searchQuery': [value: string]
  'update:bulkMode': [value: boolean]
  'update:egressFilter': [value: TaskEgressFilter]
  refresh: []
  stopRunning: []
  restartStopped: []
  restartRunning: []
}>()

const options = computed(() => [
  { value: 'all' as TaskStatusFilter, label: '全部', count: props.counts.all },
  ...TASK_STATUS_VALUES.map(value => ({
    value: value as TaskStatusFilter,
    label: getStatusText(value),
    count: props.counts[value],
  })),
])

/** 下拉选项：数量直接拼进文案，避免额外的角标样式 */
const filterOptions = computed(() =>
  options.value.map(option => ({
    value: option.value,
    label: `${option.label}（${option.count}）`,
  }))
)

const statusFilterModel = computed({
  get: () => props.modelValue,
  set: (value: string | number) => emit('update:modelValue', value as TaskStatusFilter),
})

/** 账号下拉：前置"全部账号"，数量按当前其他筛选条件（出口/状态/搜索）统计 */
const accountFilterOptions = computed(() => {
  const scopedTotal = props.accountOptions.reduce((sum, option) => sum + option.count, 0)
  return [
    { value: 'all' as TaskAccountFilter, label: `全部账号（${scopedTotal}）` },
    ...props.accountOptions.map(option => ({
      value: option.value,
      label: `${option.label}（${option.count}）`,
    })),
  ]
})

const accountFilterModel = computed({
  get: () => props.accountFilter,
  set: (value: string | number) => emit('update:accountFilter', String(value) as TaskAccountFilter),
})

/** 出口下拉：前置「全部出口」，数量按当前其他筛选条件（状态/账号/搜索）统计 */
const egressSelectOptions = computed(() => {
  const scopedTotal = props.egressOptions.reduce((sum, option) => sum + option.count, 0)
  return [
    { value: ALL_EGRESS_FILTER, label: `全部出口（${scopedTotal}）` },
    ...props.egressOptions.map(option => ({
      value: option.value,
      label: `${option.label}（${option.count}）`,
    })),
  ]
})
</script>
