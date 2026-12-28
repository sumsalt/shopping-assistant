<template>
  <div class="max-w-6xl mx-auto">
    <TaskListHeader
      v-model="statusFilter"
      v-model:account-filter="accountFilter"
      v-model:search-query="searchQuery"
      v-model:egress-filter="egressFilter"
      :egress-options="egressOptions"
      :show-egress-filter="egressFilterEnabled"
      v-model:bulk-mode="selectionMode"
      title="定时下单"
      description="在商品详情页指定时间点，到点自动下单；没货 / 下架时每 30 秒重试一次（最多 120 次），成功或最终失败都会发邮件通知"
      :is-loading="isLoading"
      :total="tasks.length"
      :counts="statusCounts"
      :account-options="accountOptions"
      :visible-count="filteredTasks.length"
      :running-count="runningInView.length"
      :stopped-count="stoppedInView.length"
      :deletable-count="terminalInView.length"
      :batch-busy="isBulkStopping || isBulkRestarting || isBulkRestartingStopped"
      @refresh="fetchTasks()"
      @stop-running="handleStopAll"
      @restart-stopped="handleRestartStoppedAll"
    >
      <template #actions>
        <UiButton size="sm" @click="navigateTo('/stock/check')">
          <svg class="w-4 h-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
          去选商品
        </UiButton>
      </template>
    </TaskListHeader>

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
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">还没有定时下单任务</h3>
        <p class="text-gray-500 max-w-md mb-4">
          搜索商品并打开商品详情页，点「定时下单」选择执行时间、件数、规格与收货地址即可创建。
        </p>
        <UiButton @click="navigateTo('/stock/check')">去选商品</UiButton>
      </div>
    </div>

    <!-- 有任务但当前筛选下没有 -->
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
        <li>到点后完整走一遍「加购 → 结算 → 建单」，通常需要几秒；建单成功即锁定库存，款项仍需到一手 App 手动支付</li>
        <li>没货、刚被抢完、商品下架等暂时买不到的情况，到点后每 30 秒重试一次，最多 120 次（约 1 小时）；登录态失效、建单结果未知等错误不重试</li>
        <li>重试 120 次仍未成功会发邮件说明失败阶段与尝试次数，请到 App 核对后再手动下单</li>
        <li>计划时间最多提前 30 天；创建时校验账号登录态与收货地址，避免到点才发现下不了单</li>
        <li>服务器在计划时间停机、恢复时已晚超过 1 分钟的任务会标记「已错过」并发邮件，不会补下</li>
        <li>同一商品同一分钟内只允许一个定时任务；删除任务不会影响已创建的订单</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { taskEndpoint } from '@/utils/taskApi'
import type { TaskSummary } from '@core/contract'

definePageMeta({ title: '定时下单' })

const {
  tasks,
  isLoading,
  error,
  busyId,
  statusFilter,
  accountFilter,
  searchQuery,
  accountOptions,
  filteredTasks,
  statusCounts,
  fetchTasks,
  remove,
  stop,
  restart,
  selectionMode,
  selectedCount,
  completedInView,
  allCompletedSelected,
  isBulkRemoving,
  isSelected,
  toggleSelect,
  toggleSelectAllCompleted,
  exitSelection,
  removeSelected,
  stopAllRunning,
  restartAllStopped,
  runningInView,
  stoppedInView,
  terminalInView,
  isBulkStopping,
  isBulkRestarting,
  isBulkRestartingStopped,
  egressFilter, egressOptions, egressFilterEnabled, resetFilters,
} = useTaskList(taskEndpoint('timed-order'), { withEgressFilter: true, defaultEgress: 'all' })

const confirmDialog = useConfirmDialog()

const handleStop = async (task: TaskSummary) => {
  const confirmed = await confirmDialog.confirm({
    title: '停止定时下单任务',
    message: `确定要停止「${task.target.name}」的定时下单任务吗？停止后到点不会自动下单，任务保留在列表中可重新发起。`,
    confirmText: '停止',
    cancelText: '取消',
  })
  if (confirmed) await stop(task)
}

const handleRestart = async (task: TaskSummary) => {
  const confirmed = await confirmDialog.confirm({
    title: '重新发起定时下单',
    message: `将以「${task.target.name}」的相同配置新建任务。原计划时间已过的话会自动顺延到 5 分钟后，可在新任务里查看计划时间。`,
    confirmText: '重新发起',
    cancelText: '取消',
  })
  if (confirmed) await restart(task)
}

const handleDelete = async (task: TaskSummary) => {
  const confirmed = await confirmDialog.confirm({
    title: '删除定时下单任务',
    message: `确定要删除「${task.target.name}」的定时下单任务吗？已创建的订单不受影响。`,
    confirmText: '删除',
    cancelText: '取消',
  })
  if (confirmed) await remove(task)
}

/** 批量删除：只处理已结束的任务，确认后一次请求删完 */
const handleBulkDelete = async () => {
  const confirmed = await confirmDialog.confirm({
    title: '批量删除任务',
    message: `确定删除所选的 ${selectedCount.value} 个任务吗？删除后无法恢复。`,
    confirmText: '删除',
    cancelText: '取消',
  })
  if (confirmed) await removeSelected()
}

/** 批量停止：只处理当前筛选结果里的运行中任务 */
const handleStopAll = async () => {
  const count = runningInView.value.length
  if (count === 0) return
  const confirmed = await confirmDialog.confirm({
    title: '停止运行中任务',
    message: `确定停止当前筛选结果里的 ${count} 个运行中任务吗？任务会保留在列表中，可随时重新启动。`,
    confirmText: '停止',
    cancelText: '取消',
  })
  if (confirmed) await stopAllRunning()
}

/** 批量重新启动：只处理当前筛选结果里的已停止任务 */
const handleRestartStoppedAll = async () => {
  const count = stoppedInView.value.length
  if (count === 0) return
  const confirmed = await confirmDialog.confirm({
    title: '重新启动已停止任务',
    message: `确定重新启动当前筛选结果里的 ${count} 个已停止任务吗？计划时间已过的会自动顺延到 5 分钟后。`,
    confirmText: '重新启动',
    cancelText: '取消',
  })
  if (confirmed) await restartAllStopped()
}

onMounted(fetchTasks)
</script>
