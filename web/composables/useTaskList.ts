/**
 * 任务列表的通用逻辑
 *
 * 五类任务的列表接口形状完全一致：
 *   GET    {base}/list    -> { tasks: TaskSummary[], total }
 *   DELETE {base}/delete  -> { taskId, message }
 *   POST   {base}/stop    -> { task }
 *   POST   {base}/restart -> { taskId, task, message }
 *
 * 页面只关心「拿到的统一视图」，不再各自手写 DTO。
 * 列表不做自动刷新，用户点「刷新」或完成操作后再拉。
 */

import type { ApiResponse, TaskListPayload, TaskSummary } from '@core/contract'
import {
  ALL_EGRESS_FILTER,
  countTasksByStatus,
  filterTasksByStatus,
  collectAccountOptions,
  collectEgressOptions,
  filterTasksByAccount,
  filterTasksByQuery,
  filterTasksByEgress,
  type TaskStatusFilter,
  type TaskStatusCounts,
  type TaskAccountFilter,
  type TaskEgressFilter,
  type TaskEgressOption,
} from '@core/utils/task-filter'
import { useToast } from '@/composables/useToast'

export interface TaskListOptions {
  /** 是否启用出口筛选（全部任务列表页使用） */
  withEgressFilter?: boolean
  /** 出口筛选默认值：'current' 默认选中当前出口（价格 / 到货监控），'all' 默认全部出口，缺省 'current' */
  defaultEgress?: 'current' | 'all'
}

export const useTaskList = (baseUrl: string, options: TaskListOptions = {}) => {
  const toast = useToast()

  const tasks = ref<TaskSummary[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  /** 正在操作的任务 id（停止 / 删除 / 重启） */
  const busyId = ref('')

  /** 状态筛选：四个任务列表页共用，切页不影响各自状态 */
  const statusFilter = ref<TaskStatusFilter>('all')
  /** 账号筛选：从列表任务聚合，切页不影响各自状态 */
  const accountFilter = ref<TaskAccountFilter>('all')
  /** 关键词搜索：商品名 / 货号 / 任务 ID / 账号 / 订单号，前端本地过滤，不发请求 */
  const searchQuery = ref('')
  /** 是否显示出口下拉（价格监控 / 到货监控） */
  const egressFilterEnabled = computed(() => options.withEgressFilter === true)
  /** 本次请求入口的当前账号出口 IP，来自列表接口，与创建查重同源 */
  const currentEgressIp = ref('')
  /** 出口筛选：'' 表示尚未初始化，首次拉到列表后默认选中当前出口；'all' 表示全部出口 */
  const egressFilter = ref<TaskEgressFilter>(
    options.withEgressFilter && options.defaultEgress === 'all' ? ALL_EGRESS_FILTER : ''
  )
  /** 出口筛选后的范围：后续状态、账号、搜索都在此范围上继续过滤 */
  const egressScopedTasks = computed(() =>
    egressFilterEnabled.value ? filterTasksByEgress(tasks.value, egressFilter.value) : tasks.value
  )
  /**
   * 出口选项：受状态、账号、搜索影响，但不受出口筛选自身影响
   * （选中某出口后，下拉里仍能看到其他出口及各自条数，便于直接切换）
   */
  const egressOptions = computed<TaskEgressOption[]>(() => {
    const scoped = filterTasksByQuery(
      filterTasksByAccount(
        filterTasksByStatus(tasks.value, statusFilter.value),
        accountFilter.value
      ),
      searchQuery.value
    )
    const options = collectEgressOptions(scoped).map(option => ({
      ...option,
      label: option.value === currentEgressIp.value ? `${option.label} · 当前` : option.label,
    }))
    return options.sort((a, b) => {
      if (a.value === currentEgressIp.value) return -1
      if (b.value === currentEgressIp.value) return 1
      return 0
    })
  })
  /**
   * 账号选项：受出口、状态、搜索影响，但不受账号筛选自身影响
   * （选中某账号后，下拉里仍能看到其他账号及各自条数，便于直接切换）
   */
  const accountOptions = computed(() =>
    collectAccountOptions(
      filterTasksByQuery(filterTasksByStatus(egressScopedTasks.value, statusFilter.value), searchQuery.value)
    )
  )
  const filteredTasks = computed(() =>
    filterTasksByQuery(
      filterTasksByAccount(
        filterTasksByStatus(egressScopedTasks.value, statusFilter.value),
        accountFilter.value
      ),
      searchQuery.value
    )
  )
  /**
   * 状态计数：受出口、账号、搜索影响，但不受状态筛选自身影响
   * （与其他筛选项联动：选了账号/出口/关键词后，状态下拉只统计这批任务）
   */
  const statusCounts = computed<TaskStatusCounts>(() =>
    countTasksByStatus(
      filterTasksByQuery(
        filterTasksByAccount(egressScopedTasks.value, accountFilter.value),
        searchQuery.value
      )
    )
  )

  /** 清空全部筛选条件；出口筛选回到页面默认值（默认当前出口或全部出口） */
  const resetFilters = (): void => {
    statusFilter.value = 'all'
    accountFilter.value = 'all'
    searchQuery.value = ''
    egressFilter.value =
      options.defaultEgress === 'all'
        ? ALL_EGRESS_FILTER
        : currentEgressIp.value || ALL_EGRESS_FILTER
  }

  /** 批量删除：只允许操作已结束（完成 / 停止）的任务，运行中的不参与勾选 */
  const selectionMode = ref(false)
  const selectedIds = ref<string[]>([])
  const isBulkRemoving = ref(false)
  /** 当前筛选结果里可以勾选的任务 */
  const selectableTasks = computed(() => filteredTasks.value.filter(task => task.status !== 'running'))
  const selectedCount = computed(() => selectedIds.value.length)

  const isSelected = (taskId: string): boolean => selectedIds.value.includes(taskId)

  const toggleSelect = (taskId: string): void => {
    selectedIds.value = isSelected(taskId)
      ? selectedIds.value.filter(id => id !== taskId)
      : [...selectedIds.value, taskId]
  }

  /** 全选只覆盖「已完成」：停止的任务可能还要重发，不跟着一起选 */
  const completedInView = computed(() => filteredTasks.value.filter(task => task.status === 'completed'))
  const allCompletedSelected = computed(
    () =>
      completedInView.value.length > 0 &&
      completedInView.value.every(task => selectedIds.value.includes(task.id))
  )

  const toggleSelectAllCompleted = (): void => {
    if (allCompletedSelected.value) {
      const ids = new Set(completedInView.value.map(task => task.id))
      selectedIds.value = selectedIds.value.filter(id => !ids.has(id))
      return
    }
    const merged = new Set([...selectedIds.value, ...completedInView.value.map(task => task.id)])
    selectedIds.value = [...merged]
  }

  const enterSelection = (): void => {
    selectionMode.value = true
  }

  const exitSelection = (): void => {
    selectionMode.value = false
    selectedIds.value = []
  }

  const toggleSelectionMode = (): void => {
    if (selectionMode.value) exitSelection()
    else enterSelection()
  }

  const fetchTasks = async (): Promise<void> => {
    isLoading.value = true
    error.value = null

    try {
      const response = await $fetch<ApiResponse<TaskListPayload>>(`${baseUrl}/list`)
      if (response.success && response.data) {
        tasks.value = response.data.tasks
        currentEgressIp.value = response.data.currentEgressIp || ''
        // 仅首次加载时自动选中当前出口；用户手动切到「全部出口」或其它出口后不被覆盖
        if (egressFilterEnabled.value && !egressFilter.value && currentEgressIp.value) {
          egressFilter.value = currentEgressIp.value
        }
        return
      }
      const message = response.error?.message || '加载失败'
      error.value = message
      toast.error(message)
    } catch (err) {
      const message = err instanceof Error ? err.message : '网络请求失败'
      error.value = message
      toast.error(message)
    } finally {
      isLoading.value = false
    }
  }

  const remove = async (task: TaskSummary): Promise<boolean> => {
    busyId.value = task.id
    try {
      const response = await $fetch<ApiResponse<{ taskId: string; message: string }>>(
        `${baseUrl}/delete`,
        { method: 'DELETE', query: { taskId: task.id } }
      )
      if (!response.success) {
        toast.error(response.error?.message || '删除失败')
        return false
      }
      tasks.value = tasks.value.filter(item => item.id !== task.id)
      toast.success('任务已删除')
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      return false
    } finally {
      busyId.value = ''
    }
  }

  /**
   * 批量删除已结束的任务
   *
   * 一次请求交给服务端逐个删除：服务端会复核所有权与状态，运行中的任务留在列表里
   * 并在 failed 里回传原因，前端据此提示「部分未删除」。
   */
  const removeSelected = async (): Promise<boolean> => {
    const ids = [...selectedIds.value]
    if (ids.length === 0) return false
    isBulkRemoving.value = true
    try {
      const response = await $fetch<
        ApiResponse<{
          removed: string[]
          failed: Array<{ taskId: string; message: string }>
          message: string
        }>
      >(`${baseUrl}/delete-batch`, { method: 'POST', body: { taskIds: ids } })

      if (!response.success || !response.data) {
        toast.error(response.error?.message || '批量删除失败')
        return false
      }

      const removed = new Set(response.data.removed)
      tasks.value = tasks.value.filter(task => !removed.has(task.id))
      selectedIds.value = selectedIds.value.filter(id => !removed.has(id))

      const failed = response.data.failed ?? []
      if (failed.length > 0) {
        toast.warning(`已删除 ${removed.size} 个任务，${failed.length} 个未删除：${failed[0].message}`)
      } else {
        toast.success(`已删除 ${removed.size} 个任务`)
      }
      if (selectedIds.value.length === 0) selectionMode.value = false
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      return false
    } finally {
      isBulkRemoving.value = false
    }
  }

  /** 批量接口单次最多 200 个任务，前端按 100 个一批串行提交，避免超限 */
  const BULK_CHUNK_SIZE = 100
  const chunkIds = (ids: string[]): string[][] => {
    const batches: string[][] = []
    for (let index = 0; index < ids.length; index += BULK_CHUNK_SIZE) {
      batches.push(ids.slice(index, index + BULK_CHUNK_SIZE))
    }
    return batches
  }

  type BulkFailure = { taskId: string; message: string }

  /** 当前筛选结果里运行中的任务：批量停止 / 重发的作用范围 */
  const runningInView = computed(() =>
    filteredTasks.value.filter(task => task.status === 'running')
  )
  /** 当前筛选结果里已停止的任务：批量重新启动的作用范围 */
  const stoppedInView = computed(() =>
    filteredTasks.value.filter(task => task.status === 'stopped')
  )
  /** 当前筛选结果里可删除（非运行中）的任务：批量删除入口的启用条件 */
  const terminalInView = computed(() =>
    filteredTasks.value.filter(task => task.status !== 'running')
  )

  const isBulkStopping = ref(false)
  const isBulkRestarting = ref(false)
  const isBulkRestartingStopped = ref(false)

  /**
   * 批量重发公共实现
   *
   * 一次请求交给服务端逐个重发，服务端复核所有权与状态；分片提交避免单次超限。
   * 重发会重建任务（新 id），完成后直接重拉列表而不是本地替换。
   */
  const restartBulk = async (
    path: 'restart-batch' | 'restart-stopped-batch',
    ids: string[],
    mode: 'running' | 'stopped'
  ): Promise<boolean> => {
    const action = mode === 'running' ? '重新发起' : '重新启动'
    const successNoun = mode === 'running' ? '运行中任务' : '已停止任务'
    try {
      let restartedCount = 0
      const failures: BulkFailure[] = []
      for (const batch of chunkIds(ids)) {
        const response = await $fetch<
          ApiResponse<{ restarted: string[]; failed: BulkFailure[]; message: string }>
        >(`${baseUrl}/${path}`, { method: 'POST', body: { taskIds: batch } })
        if (!response.success || !response.data) {
          toast.error(response.error?.message || `批量${action}失败`)
          await fetchTasks()
          return false
        }
        restartedCount += response.data.restarted.length
        failures.push(...(response.data.failed ?? []))
      }
      await fetchTasks()
      if (failures.length > 0) {
        toast.warning(
          `已${action} ${restartedCount} 个任务，${failures.length} 个未${action}：${failures[0].message}`
        )
      } else {
        toast.success(`已${action} ${restartedCount} 个${successNoun}`)
      }
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      await fetchTasks()
      return false
    }
  }

  /** 批量重新发起当前筛选结果里运行中的任务 */
  const restartAllRunning = async (): Promise<boolean> => {
    const ids = runningInView.value.map(task => task.id)
    if (ids.length === 0) return false
    isBulkRestarting.value = true
    try {
      return await restartBulk('restart-batch', ids, 'running')
    } finally {
      isBulkRestarting.value = false
    }
  }

  /** 批量重新启动当前筛选结果里已停止的任务 */
  const restartAllStopped = async (): Promise<boolean> => {
    const ids = stoppedInView.value.map(task => task.id)
    if (ids.length === 0) return false
    isBulkRestartingStopped.value = true
    try {
      return await restartBulk('restart-stopped-batch', ids, 'stopped')
    } finally {
      isBulkRestartingStopped.value = false
    }
  }

  /** 批量停止当前筛选结果里运行中的任务 */
  const stopAllRunning = async (): Promise<boolean> => {
    const ids = runningInView.value.map(task => task.id)
    if (ids.length === 0) return false
    isBulkStopping.value = true
    try {
      let stoppedCount = 0
      const failures: BulkFailure[] = []
      for (const batch of chunkIds(ids)) {
        const response = await $fetch<
          ApiResponse<{ stopped: string[]; failed: BulkFailure[]; message: string }>
        >(`${baseUrl}/stop-batch`, { method: 'POST', body: { taskIds: batch } })
        if (!response.success || !response.data) {
          toast.error(response.error?.message || '批量停止失败')
          await fetchTasks()
          return false
        }
        stoppedCount += response.data.stopped.length
        failures.push(...(response.data.failed ?? []))
      }
      await fetchTasks()
      if (failures.length > 0) {
        toast.warning(
          `已停止 ${stoppedCount} 个运行中任务，${failures.length} 个未停止：${failures[0].message}`
        )
      } else {
        toast.success(`已停止 ${stoppedCount} 个运行中任务`)
      }
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      await fetchTasks()
      return false
    } finally {
      isBulkStopping.value = false
    }
  }

  const stop = async (task: TaskSummary): Promise<boolean> => {
    busyId.value = task.id
    try {
      const response = await $fetch<ApiResponse<{ task: TaskSummary }>>(`${baseUrl}/stop`, {
        method: 'POST',
        body: { taskId: task.id },
      })
      if (!response.success) {
        toast.error(response.error?.message || '停止失败')
        return false
      }
      await fetchTasks()
      toast.success('任务已停止')
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      return false
    } finally {
      busyId.value = ''
    }
  }

  const restart = async (task: TaskSummary): Promise<boolean> => {
    busyId.value = task.id
    try {
      const response = await $fetch<ApiResponse<{ taskId: string }>>(`${baseUrl}/restart`, {
        method: 'POST',
        body: { taskId: task.id },
      })
      if (!response.success) {
        toast.error(response.error?.message || '重新发起失败')
        return false
      }
      await fetchTasks()
      toast.success('任务已重新发起')
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      return false
    } finally {
      busyId.value = ''
    }
  }

  return {
    tasks,
    isLoading,
    error,
    busyId,
    fetchTasks,
    remove,
    removeSelected,
    stopAllRunning,
    restartAllRunning,
    restartAllStopped,
    runningInView,
    stoppedInView,
    terminalInView,
    isBulkStopping,
    isBulkRestarting,
    isBulkRestartingStopped,
    stop,
    restart,
    resetFilters,
    statusFilter,
    accountFilter,
    searchQuery,
    egressFilter,
    egressOptions,
    egressFilterEnabled,
    currentEgressIp,
    accountOptions,
    filteredTasks,
    statusCounts,
    // 批量删除
    selectionMode,
    selectedIds,
    selectedCount,
    selectableTasks,
    isBulkRemoving,
    allCompletedSelected,
    completedInView,
    isSelected,
    toggleSelect,
    toggleSelectAllCompleted,
    toggleSelectionMode,
    exitSelection,
  }
}
