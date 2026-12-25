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
  countTasksByStatus,
  filterTasksByStatus,
  collectAccountOptions,
  filterTasksByAccount,
  filterTasksByQuery,
  filterTasksByCurrentEgress,
  resolveCurrentEgressKey,
  resolveCurrentLocalAddress,
  type TaskStatusFilter,
  type TaskStatusCounts,
  type TaskAccountFilter,
} from '@core/utils/task-filter'
import { useConfigStore } from '@/stores/config'
import { useToast } from '@/composables/useToast'

export interface TaskListOptions {
  /** 是否启用「只看当前出口」筛选（价格监控 / 到货监控使用） */
  egressFilter?: boolean
}

export const useTaskList = (baseUrl: string, options: TaskListOptions = {}) => {
  const toast = useToast()
  const configStore = useConfigStore()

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
  /** 只看当前出口：按任务实际出口（出口线路 key / 旧网卡地址）过滤 */
  const onlyCurrentEgress = ref(false)
  const currentEgressLabel = computed(
    () =>
      resolveCurrentEgressKey(configStore.ingress) ||
      resolveCurrentLocalAddress(configStore.ingress)
  )
  /** 当前入口识别不到出口时，筛选按钮不显示 */
  const egressFilterEnabled = computed(
    () => options.egressFilter === true && Boolean(currentEgressLabel.value)
  )
  /** 出口筛选后的范围：后续状态、账号、搜索都在此范围上继续过滤 */
  const egressScopedTasks = computed(() =>
    onlyCurrentEgress.value && egressFilterEnabled.value
      ? filterTasksByCurrentEgress(tasks.value, configStore.ingress)
      : tasks.value
  )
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

  /** 当前筛选结果里运行中的任务：一键重发的作用范围就是用户看到的这一批 */
  const runningInView = computed(() => filteredTasks.value.filter(task => task.status === 'running'))
  const isBulkRestarting = ref(false)

  /**
   * 一键重新发起当前列表里所有运行中的任务
   *
   * 与批量删除同一模式：一次请求交给服务端逐个重发，服务端复核所有权与状态；
   * 未在运行的任务回传原因，前端刷新列表并提示「部分未重发」。
   */
  const restartAllRunning = async (): Promise<boolean> => {
    const ids = runningInView.value.map(task => task.id)
    if (ids.length === 0) return false
    isBulkRestarting.value = true
    try {
      const response = await $fetch<
        ApiResponse<{
          restarted: string[]
          failed: Array<{ taskId: string; message: string }>
          message: string
        }>
      >(`${baseUrl}/restart-batch`, { method: 'POST', body: { taskIds: ids } })

      if (!response.success || !response.data) {
        toast.error(response.error?.message || '批量重新发起失败')
        return false
      }

      // 重发会重建任务（新 id），直接重拉列表而不是本地替换
      await fetchTasks()
      const failed = response.data.failed ?? []
      if (failed.length > 0) {
        toast.warning(
          `已重新发起 ${response.data.restarted.length} 个任务，${failed.length} 个未重发：${failed[0].message}`
        )
      } else {
        toast.success(`已重新发起 ${response.data.restarted.length} 个运行中任务`)
      }
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '网络请求失败')
      return false
    } finally {
      isBulkRestarting.value = false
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
    restartAllRunning,
    runningInView,
    isBulkRestarting,
    stop,
    restart,
    statusFilter,
    accountFilter,
    searchQuery,
    onlyCurrentEgress,
    egressFilterEnabled,
    currentEgressLabel,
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
