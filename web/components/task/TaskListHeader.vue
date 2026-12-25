<template>
  <LayoutPageHeader :title="title" :description="description">
    <template #actions>
      <!-- 搜索：前端本地过滤，匹配商品名 / 货号 / 任务 ID / 账号 / 订单号 -->
      <div v-if="total > 0" class="w-44 sm:w-56">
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
      <!-- 状态筛选：下拉形式，与刷新等操作按钮同一行 -->
      <UiSelect
        v-if="total > 0"
        v-model="statusFilterModel"
        :options="filterOptions"
        size="sm"
        :block="false"
        max-width="9rem"
        aria-label="按状态筛选任务"
      />
      <!-- 账号筛选：按任务绑定的账号过滤，选项由列表数据聚合 -->
      <UiSelect
        v-if="total > 0"
        v-model="accountFilterModel"
        :options="accountFilterOptions"
        size="sm"
        :block="false"
        max-width="9rem"
        aria-label="按账号筛选任务"
      />
      <!-- 只看当前出口：按任务实际出口（出口线路 key / 旧网卡地址）过滤 -->
      <UiButton
        v-if="showEgressFilter && total > 0 && currentEgressLabel"
        class="shrink-0"
        :variant="onlyCurrentEgress ? 'primary' : 'outline'"
        size="sm"
        :title="`只看当前出口（${currentEgressLabel}）的任务`"
        @click="emit('update:onlyCurrentEgress', !onlyCurrentEgress)"
      >
        只看当前出口
      </UiButton>
      <UiButton class="shrink-0" variant="outline" size="sm" :disabled="isLoading" @click="emit('refresh')">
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
      <!-- 一键重发：把当前列表里运行中的任务全部重新发起，服务端逐个复核状态 -->
      <UiButton
        v-if="total > 0 && allowRestartRunning"
        class="shrink-0"
        variant="outline"
        size="sm"
        :disabled="isLoading || !restartableCount"
        :loading="restarting"
        :title="
          !restartableCount
            ? '当前列表没有运行中的任务'
            : `重新发起当前列表 ${restartableCount} 个运行中的任务`
        "
        @click="emit('restartRunning')"
      >
        重发运行中<template v-if="restartableCount">（{{ restartableCount }}）</template>
      </UiButton>
      <!-- 批量删除入口：只在有任务时出现，进入后可勾选已结束的任务 -->
      <UiButton
        v-if="total > 0"
        class="shrink-0"
        :variant="bulkMode ? 'primary' : 'outline'"
        size="sm"
        :disabled="isLoading || counts.completed + counts.stopped === 0"
        :title="counts.completed + counts.stopped === 0 ? '没有可删除的已结束任务' : '批量删除已结束的任务'"
        @click="emit('update:bulkMode', !bulkMode)"
      >
        {{ bulkMode ? '退出批量' : '批量删除' }}
      </UiButton>
      <slot name="actions" />
    </template>
  </LayoutPageHeader>
</template>

<script setup lang="ts">
/**
 * 任务列表页统一头部：标题 + 状态筛选下拉 + 统一刷新按钮
 *
 * 五个任务列表页（到货 / 价格 / Tab / 续期 / 定时下单）共用，保证按钮样式与筛选交互一致。
 * 各页特有的操作按钮（新增监控 / 新建任务）通过 actions 插槽追加。
 */
import {
  TASK_STATUS_VALUES,
  type TaskStatusCounts,
  type TaskStatusFilter,
  type TaskAccountFilter,
  type TaskAccountOption,
} from '@core/utils/task-filter'
import { getStatusText } from '@/utils/taskFormat'
import { useConfigStore } from '@/stores/config'

const props = defineProps<{
  title: string
  description?: string
  isLoading: boolean
  /** 任务总数（未筛选） */
  total: number
  counts: TaskStatusCounts
  modelValue: TaskStatusFilter
  /** 账号筛选项（由列表数据聚合） */
  accountOptions: TaskAccountOption[]
  accountFilter: TaskAccountFilter
  /** 关键词搜索（前端本地过滤） */
  searchQuery: string
  /** 是否处于批量删除模式 */
  bulkMode: boolean
  /** 是否支持「一键重发运行中」（仅原地重建语义的任务类型开启） */
  allowRestartRunning?: boolean
  /** 当前筛选结果里运行中的任务数 */
  restartableCount?: number
  /** 批量重发进行中 */
  restarting?: boolean
  /** 是否显示「只看当前出口」筛选（价格监控 / 到货监控开启） */
  showEgressFilter?: boolean
  /** 是否只看当前出口 */
  onlyCurrentEgress?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: TaskStatusFilter]
  'update:accountFilter': [value: TaskAccountFilter]
  'update:searchQuery': [value: string]
  'update:bulkMode': [value: boolean]
  'update:onlyCurrentEgress': [value: boolean]
  refresh: []
  restartRunning: []
}>()

const configStore = useConfigStore()
/** 当前入口的出口标识：出口线路 key 优先，其次旧网卡地址 */
const currentEgressLabel = computed(
  () =>
    String(configStore.ingress?.egressKey || '').trim() ||
    String(configStore.ingress?.localAddress || '').trim()
)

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
</script>
