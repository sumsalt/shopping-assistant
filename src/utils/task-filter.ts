/**
 * 任务列表的状态筛选（纯函数，供 composable / 单测复用）
 *
 * 各任务的列表页都按同一套状态筛选，逻辑收敛在这里，避免每个页面各写一遍。
 * 状态文案由展示层（taskFormat.getStatusText）提供，这里只负责取值与过滤。
 */

import { DEFAULT_EGRESS_IP, type TaskStatus, type TaskSummary } from '../contract/task'

/** 账号筛选项：'all'=全部；'__none__'=未绑定账号；其余为账号记录 ID */
export const NO_ACCOUNT_FILTER = '__none__'
export type TaskAccountFilter = string

/** 账号筛选下拉的一个选项 */
export interface TaskAccountOption {
  value: TaskAccountFilter
  label: string
  count: number
}

/** 筛选项：'all' 表示不过滤 */
export type TaskStatusFilter = 'all' | TaskStatus

/** 筛选条上的状态顺序（与卡片状态一致） */
export const TASK_STATUS_VALUES: readonly TaskStatus[] = ['running', 'stopped', 'completed']

/** 各状态任务数量，'all' 为总数 */
export type TaskStatusCounts = Record<TaskStatusFilter, number>

/** 统计各状态数量；未知状态只计入 all，避免脏数据把筛选计数写坏 */
export const countTasksByStatus = (tasks: TaskSummary[]): TaskStatusCounts => {
  const counts: TaskStatusCounts = {
    all: tasks.length,
    running: 0,
    stopped: 0,
    completed: 0,
  }
  for (const task of tasks) {
    if (task.status === 'running' || task.status === 'stopped' || task.status === 'completed') {
      counts[task.status] += 1
    }
  }
  return counts
}

/** 按状态过滤；'all' 直接返回原数组 */
export const filterTasksByStatus = (
  tasks: TaskSummary[],
  filter: TaskStatusFilter
): TaskSummary[] => (filter === 'all' ? tasks : tasks.filter(task => task.status === filter))

/**
 * 从任务列表聚合账号筛选项
 *
 * 只统计当前列表里出现的账号（零额外请求）；账号被删除的任务按 label 原样成项，
 * 未绑定账号的任务归入 "__none__"。按任务数降序，便于常用账号排在前面。
 */
export const collectAccountOptions = (tasks: TaskSummary[]): TaskAccountOption[] => {
  const counter = new Map<string, { label: string; count: number }>()
  for (const task of tasks) {
    const id = task.account?.id || NO_ACCOUNT_FILTER
    const label = task.account?.label ?? '未绑定账号'
    const entry = counter.get(id)
    if (entry) entry.count += 1
    else counter.set(id, { label, count: 1 })
  }
  return [...counter.entries()]
    .map(([value, { label, count }]) => ({ value, label, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
}

/** 按账号过滤；'all' 直接返回原数组，'__none__' 匹配未绑定账号的任务 */
export const filterTasksByAccount = (
  tasks: TaskSummary[],
  filter: TaskAccountFilter
): TaskSummary[] => {
  if (filter === 'all') return tasks
  if (filter === NO_ACCOUNT_FILTER) return tasks.filter(task => !task.account?.id)
  return tasks.filter(task => task.account?.id === filter)
}

/**
 * 搜索关键词：空格分隔，多个关键词需要全部命中（AND）。
 *
 * 大小写不敏感——商品名里有英文品牌，货号和订单号都是数字，统一转小写比较。
 */
export const parseTaskQuery = (query: string): string[] =>
  String(query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

/** 一个任务的可搜索文本：商品名 / 货号 / 商品 ID / 任务 ID / 账号 / 订单号 */
export const taskSearchText = (task: TaskSummary): string => {
  const parts: Array<string | undefined> = [
    task.target?.name,
    task.target?.productNo,
    task.target?.subtitle,
    task.id,
    task.account?.label,
    task.order?.orderSn,
    ...(task.orders ?? []).map(order => order.orderSn),
  ]
  return parts.filter(Boolean).join(' ').toLowerCase()
}

/** 按关键词过滤；空查询直接返回原数组（引用相同，避免无谓重渲染） */
export const filterTasksByQuery = (tasks: TaskSummary[], query: string): TaskSummary[] => {
  const keywords = parseTaskQuery(query)
  if (keywords.length === 0) return tasks
  return tasks.filter(task => {
    const text = taskSearchText(task)
    return keywords.every(keyword => text.includes(keyword))
  })
}

/** 出口筛选：'all' 表示全部出口；其余为任务账号的出口 IP 标识 */
export const ALL_EGRESS_FILTER = 'all'
export type TaskEgressFilter = string

/** 出口筛选下拉的一个选项 */
export interface TaskEgressOption {
  value: TaskEgressFilter
  label: string
  count: number
}

/** 出口展示文案：默认出口单独展示，避免把 default 暴露给用户；其余回退 IP */
export const egressIpLabel = (ip?: string): string => {
  const value = String(ip || '').trim()
  return !value || value === DEFAULT_EGRESS_IP ? '默认出口' : value
}

/** 任务所属出口 IP（缺失时归到默认出口，与服务端查重口径一致） */
export const taskEgressIp = (task: TaskSummary): string =>
  String(task.egressIp || '').trim() || DEFAULT_EGRESS_IP

/** 任务所属出口的展示名：优先用服务端给出的线路名称，缺失时回退出口 IP 文案 */
export const taskEgressLabel = (task: TaskSummary): string => {
  const label = String(task.egressLabel || '').trim()
  return label || egressIpLabel(taskEgressIp(task))
}

/** 从任务列表聚合出口筛选项，按任务数降序；选项展示出口线路名称 */
export const collectEgressOptions = (tasks: TaskSummary[]): TaskEgressOption[] => {
  const counter = new Map<string, { label: string; count: number }>()
  for (const task of tasks) {
    const ip = taskEgressIp(task)
    const entry = counter.get(ip)
    if (entry) entry.count += 1
    else counter.set(ip, { label: taskEgressLabel(task), count: 1 })
  }
  return [...counter.entries()]
    .map(([value, { label, count }]) => ({ value, label, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
}

/** 按出口筛选；空值或 'all' 直接返回原数组 */
export const filterTasksByEgress = (
  tasks: TaskSummary[],
  filter: TaskEgressFilter
): TaskSummary[] =>
  !filter || filter === ALL_EGRESS_FILTER
    ? tasks
    : tasks.filter(task => taskEgressIp(task) === filter)
