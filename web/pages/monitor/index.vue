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
      title="监控任务"
      description="管理商品到货监控任务"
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

    <!-- 加载状态 -->
    <div v-if="isLoading && tasks.length === 0" class="space-y-4">
      <div v-for="i in 3" :key="i" class="bg-white rounded-lg border border-gray-200 p-6">
        <UiSkeleton variant="text" width="200" height="24" class="mb-4" />
        <UiSkeleton variant="text" width="400" height="16" class="mb-2" />
        <UiSkeleton variant="text" width="300" height="16" />
      </div>
    </div>

    <!-- 错误状态 -->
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
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">暂无监控任务</h3>
        <p class="text-gray-500 max-w-sm mb-4">
          到货监控任务请在商品详情页创建：从库存查询或收藏夹进入商品，点击「到货监控」即可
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
  </div>
</template>

<script setup lang="ts">
import { taskEndpoint } from '@/utils/taskApi'
import type { TaskSummary } from '@core/contract'

definePageMeta({ title: '监控任务', keepalive: true })

const { tasks, isLoading, error, busyId, statusFilter, accountFilter, searchQuery, accountOptions, filteredTasks, statusCounts, fetchTasks, remove, stop, restart,
  selectionMode, selectedCount, completedInView, allCompletedSelected, isBulkRemoving,
  isSelected, toggleSelect, toggleSelectAllCompleted, exitSelection, removeSelected,
  stopAllRunning, restartAllRunning, restartAllStopped,
  runningInView, stoppedInView, terminalInView,
  isBulkStopping, isBulkRestarting, isBulkRestartingStopped,
  egressFilter, egressOptions, egressFilterEnabled, resetFilters } =
  useTaskList(taskEndpoint('stock'), { withEgressFilter: true })

const { danger: confirmDelete, warning: confirmRestart } = useConfirmDialog()

const handleStop = async (task: TaskSummary) => {
  const confirmed = await confirmRestart('确定要停止此监控任务吗？任务会保留在列表中，可随时重新发起。', '停止任务')
  if (confirmed) await stop(task)
}

const handleDelete = async (task: TaskSummary) => {
  const confirmed = await confirmDelete('确定要删除此监控任务吗？删除后无法恢复。')
  if (confirmed) await remove(task)
}

const handleRestart = async (task: TaskSummary) => {
  const confirmed = await confirmRestart('确定要重新发起此监控任务吗？将创建新的监控任务。')
  if (confirmed) await restart(task)
}

/** 批量删除：只处理已结束的任务，确认后一次请求删完 */
const handleBulkDelete = async () => {
  const confirmed = await confirmDelete(
    `确定删除所选的 ${selectedCount.value} 个任务吗？删除后无法恢复。`,
    '批量删除任务'
  )
  if (confirmed) await removeSelected()
}

/** 一键重发：把当前列表里运行中的任务全部重新发起 */
const handleRestartAll = async () => {
  const count = runningInView.value.length
  if (count === 0) return
  const confirmed = await confirmRestart(
    `确定重新发起当前列表的 ${count} 个运行中任务吗？任务会按当前激活账号重新开始，监控进度与记录会重置。`,
    '重发运行中任务'
  )
  if (confirmed) await restartAllRunning()
}

/** 批量停止：只处理当前筛选结果里的运行中任务 */
const handleStopAll = async () => {
  const count = runningInView.value.length
  if (count === 0) return
  const confirmed = await confirmRestart(
    `确定停止当前筛选结果里的 ${count} 个运行中任务吗？任务会保留在列表中，可随时重新启动。`,
    '停止运行中任务'
  )
  if (confirmed) await stopAllRunning()
}

/** 批量重新启动：只处理当前筛选结果里的已停止任务 */
const handleRestartStoppedAll = async () => {
  const count = stoppedInView.value.length
  if (count === 0) return
  const confirmed = await confirmRestart(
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
