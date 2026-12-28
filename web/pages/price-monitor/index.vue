<template>
  <div class="max-w-6xl mx-auto">
    <TaskListHeader
      v-model="statusFilter"
      v-model:account-filter="accountFilter"
      v-model:search-query="searchQuery"
      v-model:egress-filter="egressFilter"
      :egress-options="egressOptions"
      v-model:bulk-mode="selectionMode"
      :show-egress-filter="egressFilterEnabled"
      title="价格监控"
      description="监控登录态下的商品拿货价，价格与优惠券变化时发送邮件提醒；任务在商品详情页创建"
      :is-loading="isLoading"
      :total="tasks.length"
      :counts="statusCounts"
      :account-options="accountOptions"
      :allow-restart-running="true"
      :visible-count="filteredTasks.length"
      :running-count="runningInView.length"
      :stopped-count="stoppedInView.length"
      :deletable-count="terminalInView.length"
      :batch-busy="isBulkStopping || isBulkRestarting || isBulkRestartingStopped"
      @refresh="fetchTasks()"
      @stop-running="handleStopAll"
      @restart-stopped="handleRestartStoppedAll"
      @restart-running="handleRestartAll"
    />

    <div v-if="isLoading && tasks.length === 0" class="space-y-4">
      <div v-for="i in 3" :key="i" class="bg-white rounded-lg border border-gray-200 p-6">
        <UiSkeleton variant="text" width="200" height="24" class="mb-4" />
        <UiSkeleton variant="text" width="400" height="16" class="mb-2" />
        <UiSkeleton variant="text" width="300" height="16" />
      </div>
    </div>

    <div v-else-if="error && tasks.length === 0" class="bg-white rounded-lg border border-red-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <h3 class="text-lg font-medium text-gray-900 mb-2">加载失败</h3>
        <p class="text-gray-500 mb-4">{{ error }}</p>
        <UiButton variant="outline" @click="fetchTasks()">重新加载</UiButton>
      </div>
    </div>

    <!-- 完全没有任务 -->
    <div v-else-if="tasks.length === 0" class="bg-white rounded-lg border border-gray-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <div class="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
          <svg class="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">还没有价格监控任务</h3>
        <p class="text-gray-500 max-w-sm mb-4">
          价格监控任务请在商品详情页创建：从库存查询或收藏夹进入商品，点击「价格监控」后设置参数即可
        </p>
        <NuxtLink to="/stock/check">
          <UiButton variant="outline">去库存查询</UiButton>
        </NuxtLink>
      </div>
    </div>

    <!-- 有任务但当前状态下没有（筛选后无结果） -->
    <div v-else-if="filteredTasks.length === 0" class="bg-white rounded-lg border border-gray-200">
      <UiEmptyState
        type="search"
        title="当前筛选下暂无任务"
        description="换个状态或账号看看，或点「查看全部」清除筛选。"
        action-text="查看全部"
        action-variant="outline"
        @action="resetFilters()"
      />
    </div>

    <!-- 任务列表 -->
    <div v-else class="space-y-4">
      <TaskCard
        v-for="task in filteredTasks"
        :key="task.id"
        :task="task"
        :busy="busyId === task.id"
        :selectable="selectionMode"
        :selected="isSelected(task.id)"
        @select="toggleSelect(task.id)"
        @stop="handleStop"
        @restart="handleRestart"
        @delete="handleDelete"
      />
    </div>

    <TaskBulkBar
      v-if="selectionMode"
      :selected="selectedCount"
      :completed-count="completedInView.length"
      :all-completed-selected="allCompletedSelected"
      :loading="isBulkRemoving"
      @toggle-all="toggleSelectAllCompleted"
      @cancel="exitSelection"
      @remove="handleBulkDelete"
    />

    <div class="mt-6 p-4 bg-blue-50 rounded-lg">
      <h4 class="text-sm font-medium text-blue-800 mb-2">使用说明</h4>
      <ul class="text-sm text-blue-700 list-disc list-inside space-y-1">
        <li>价格监控只对比登录态（uid + token）下的拿货价，未配置登录态无法使用</li>
        <li>检测节奏由全局请求闸门自动控制（IP 层与账号层均约 1 秒一次），无需设置间隔；一个任务只监控一个商品，多个商品请分别创建任务</li>
        <li>首次检测只建立基线，不会发送通知</li>
        <li>卡片上的「有货 / 无货」取自最近一轮检测（与价格同一次商品详情响应），不是实时库存；无货时即便到价也不会自动下单</li>
        <li>价格或优惠券变化会通过邮件通知，每轮检测最多一封</li>
        <li>开启「价格到点自动下单」后，拿货价 ≤ 目标价（或折扣 ≤ 目标折扣）时会自动创建待付款订单；下单成功后任务自动结束，货款仍需手动支付</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { taskEndpoint } from '@/utils/taskApi'
import type { TaskSummary } from '@core/contract'

definePageMeta({ title: '价格监控', keepalive: true })

const { tasks, isLoading, error, busyId, statusFilter, accountFilter, searchQuery, accountOptions, filteredTasks, statusCounts, fetchTasks, remove, stop, restart,
  selectionMode, selectedCount, completedInView, allCompletedSelected, isBulkRemoving,
  isSelected, toggleSelect, toggleSelectAllCompleted, exitSelection, removeSelected,
  stopAllRunning, restartAllRunning, restartAllStopped,
  runningInView, stoppedInView, terminalInView,
  isBulkStopping, isBulkRestarting, isBulkRestartingStopped,
  egressFilter, egressOptions, egressFilterEnabled, resetFilters } =
  useTaskList(taskEndpoint('price'), { withEgressFilter: true })

const { danger: confirmDelete, warning: confirmWarning } = useConfirmDialog()

const handleStop = async (task: TaskSummary) => {
  const confirmed = await confirmWarning('确定要停止此价格监控任务吗？任务会保留在列表中，可随时重新发起。', '停止任务')
  if (confirmed) await stop(task)
}

/** 一键重发：把当前列表里运行中的任务全部重新发起 */
const handleRestartAll = async () => {
  const count = runningInView.value.length
  if (count === 0) return
  const confirmed = await confirmWarning(
    `确定重新发起当前列表的 ${count} 个运行中任务吗？任务会按当前激活账号重新开始，监控进度与记录会重置。`,
    '重发运行中任务'
  )
  if (confirmed) await restartAllRunning()
}

const handleDelete = async (task: TaskSummary) => {
  const confirmed = await confirmDelete(
    `确定要删除「${task.target.name}」的价格监控任务吗？`
  )
  if (confirmed) await remove(task)
}

const handleRestart = async (task: TaskSummary) => {
  await restart(task)
}

/** 批量删除：只处理已结束的任务，确认后一次请求删完 */
const handleBulkDelete = async () => {
  const confirmed = await confirmDelete(
    `确定删除所选的 ${selectedCount.value} 个任务吗？删除后无法恢复。`,
    '批量删除任务'
  )
  if (confirmed) await removeSelected()
}

/** 批量停止：只处理当前筛选结果里的运行中任务 */
const handleStopAll = async () => {
  const count = runningInView.value.length
  if (count === 0) return
  const confirmed = await confirmWarning(
    `确定停止当前筛选结果里的 ${count} 个运行中任务吗？任务会保留在列表中，可随时重新启动。`,
    '停止运行中任务'
  )
  if (confirmed) await stopAllRunning()
}

/** 批量重新启动：只处理当前筛选结果里的已停止任务 */
const handleRestartStoppedAll = async () => {
  const count = stoppedInView.value.length
  if (count === 0) return
  const confirmed = await confirmWarning(
    `确定重新启动当前筛选结果里的 ${count} 个已停止任务吗？任务会按当前激活账号重新开始，监控进度与记录会重置。`,
    '重新启动已停止任务'
  )
  if (confirmed) await restartAllStopped()
}

onMounted(fetchTasks)

// keepalive 页面从详情页等切回时不会重新 onMounted，激活时补拉一次保持列表新鲜。
// 首次挂载时 onActivated 紧跟 onMounted 触发，跳过以免重复请求。
let isFirstActivation = true
onActivated(() => {
  if (isFirstActivation) {
    isFirstActivation = false
    return
  }
  fetchTasks()
})
</script>
