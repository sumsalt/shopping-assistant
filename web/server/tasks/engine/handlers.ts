/**
 * 通用任务 HTTP 处理器
 *
 * 5 个动作 × N 类任务共用这一份实现：
 *   - 鉴权、所有权、错误映射
 *   - 请求/响应编解码
 * 路由文件退化成一行声明。
 */

import { defineEventHandler, getQuery, readBody, type H3Event } from 'h3'
import type { TaskCreatedPayload, TaskDetailPayload, TaskListPayload } from '@core/contract'
import { createErrorResponse, createSuccessResponse, ErrorCode } from '../../utils/response'
import { getCurrentUser } from '../../utils/session'
import { ingressKeyOf, resolveIngress } from '../../utils/networkAddresses'
import { activeAccountIdForIngress, collectionAccountIdForIngress } from '../../utils/accountBindings'
import { resolveCurrentTaskAccount } from '../../utils/taskAccount'
import { egressIpOfAccountId } from '../../utils/taskEgressIp'
import type { TaskService } from './service'
import { TaskApiError } from './types'

type Handler = (event: H3Event) => Promise<unknown>

/** 本次请求的入口与入口当前账号：project 用它给任务账号打「当前」标记 */
const requestIngress = async (event: H3Event) => {
  const ingress = await resolveIngress(event)
  return { ingress, activeAccountId: activeAccountIdForIngress(ingressKeyOf(ingress.publicIp)) }
}

const safeHandler = (label: string, run: Handler) =>
  defineEventHandler(async (event: H3Event) => {
    try {
      return await run(event)
    } catch (error) {
      if (error instanceof TaskApiError) {
        return createErrorResponse(error.code, error.message)
      }
      console.error(`${label}失败:`, error)
      return createErrorResponse(
        ErrorCode.UNKNOWN_ERROR,
        error instanceof Error ? error.message : '未知错误'
      )
    }
  })

const requireUser = (event: H3Event) => getCurrentUser(event)

export const createTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`创建${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const { ingress, activeAccountId } = await requestIngress(event)
    const record = await service.create({ body, user, ingress })
    const payload: TaskCreatedPayload = {
      taskId: record.id,
      task: service.project(record, { full: true, activeAccountId }),
      message: `${service.definition.label}任务已启动`,
    }
    return createSuccessResponse(payload)
  })

/** 创建前查重：同出口 / 其他出口是否有同商品运行中任务 */
export const checkDuplicatesHandler = <S>(service: TaskService<S>) =>
  safeHandler(`检查${service.definition.label}重复任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const { ingress } = await requestIngress(event)
    return createSuccessResponse(service.checkDuplicates({ body, user, ingress }))
  })

export const listTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`查询${service.definition.label}任务列表`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const { ingress, activeAccountId } = await requestIngress(event)
    const tasks = service.list(user.username, { activeAccountId })
    // 与创建查重同源：按当前入口的关联账号算出口 IP，供前端默认筛选当前出口
    // 价格 / 到货监控默认走收藏夹通道，取该入口的收藏夹账号；其余取当前激活账号
    const ingressKey = ingressKeyOf(ingress.publicIp)
    const currentAccountId = resolveCurrentTaskAccount(
      user.username,
      'normal',
      ingressKey
    ).accountId
    const isCollectionPreferred =
      service.definition.kind === 'price' || service.definition.kind === 'stock'
    const egressAccountId = isCollectionPreferred
      ? collectionAccountIdForIngress(ingressKey) || currentAccountId
      : currentAccountId
    const payload: TaskListPayload = {
      tasks,
      total: tasks.length,
      currentEgressIp: egressIpOfAccountId(egressAccountId),
    }
    return createSuccessResponse(payload)
  })

export const statusTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`查询${service.definition.label}任务状态`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const taskId = getQuery(event).taskId as string
    if (!taskId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '缺少任务 ID')

    const { activeAccountId } = await requestIngress(event)
    const payload: TaskDetailPayload = {
      task: service.status(user.username, taskId, { activeAccountId }),
    }
    return createSuccessResponse(payload)
  })

export const deleteTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`删除${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const taskId = getQuery(event).taskId as string
    if (!taskId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '缺少任务 ID')

    await service.remove(user.username, taskId)
    return createSuccessResponse({ message: '任务已删除', taskId })
  })

export const stopTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`停止${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const taskId = body?.taskId as string
    if (!taskId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '缺少任务 ID')

    const { activeAccountId } = await requestIngress(event)
    const record = service.stop(user.username, taskId)
    const payload: TaskDetailPayload = {
      task: service.project(record, { full: true, activeAccountId }),
    }
    return createSuccessResponse(payload)
  })

export const restartTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`重新发起${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const taskId = body?.taskId as string
    if (!taskId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '缺少任务 ID')

    const { ingress, activeAccountId } = await requestIngress(event)
    const record = await service.restart(user.username, taskId, ingress)
    const payload: TaskCreatedPayload = {
      taskId: record.id,
      task: service.project(record, { full: true, activeAccountId }),
      message: `${service.definition.label}任务已重新发起`,
    }
    return createSuccessResponse(payload)
  })

/** 批量接口的 taskId 入参清洗：去空、去重，保持请求顺序 */
const normalizeBatchTaskIds = (body: any): string[] => {
  const raw: unknown[] = Array.isArray(body?.taskIds) ? body.taskIds : []
  return [
    ...new Set(
      raw
        .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
        .map(id => id.trim())
    ),
  ]
}

/**
 * 批量停止运行中的任务
 *
 * 只停 status=running 的任务：已结束的任务跳过并回传原因；
 * 逐个停止，单个失败不影响其余任务。
 */
export const stopTasksHandler = <S>(service: TaskService<S>) =>
  safeHandler(`批量停止${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const taskIds = normalizeBatchTaskIds(await readBody(event))
    if (taskIds.length === 0) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '请选择要停止的任务')
    if (taskIds.length > 200) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '一次最多停止 200 个任务')
    }

    const { stopped, failed } = service.stopMany(user.username, taskIds)
    return createSuccessResponse({
      stopped,
      failed,
      message:
        failed.length > 0
          ? `已停止 ${stopped.length} 个任务，${failed.length} 个未停止`
          : `已停止 ${stopped.length} 个任务`,
    })
  })

/**
 * 批量重新启动已停止的任务
 *
 * 只处理 status=stopped 的任务：运行中 / 已完成的任务跳过并回传原因。
 * 逐个重发，单个失败（唯一性冲突、凭证失效等）不影响其余任务。
 */
export const restartStoppedTasksHandler = <S>(service: TaskService<S>) =>
  safeHandler(`批量重新启动${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const taskIds = normalizeBatchTaskIds(await readBody(event))
    if (taskIds.length === 0) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '请选择要重新启动的任务')
    }
    if (taskIds.length > 200) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '一次最多重新启动 200 个任务')
    }

    const { ingress } = await requestIngress(event)
    const { restarted, failed } = await service.restartStoppedMany(user.username, taskIds, ingress)

    return createSuccessResponse({
      restarted,
      failed,
      message:
        failed.length > 0
          ? `已重新启动 ${restarted.length} 个任务，${failed.length} 个未重新启动`
          : `已重新启动 ${restarted.length} 个任务`,
    })
  })

/**
 * 批量删除已结束的任务
 *
 * 只删「完成 / 停止」的任务：运行中的一律跳过并回传原因，避免前端勾选状态过期
 * 或并发操作导致正在跑的任务被误删。逐个删除，单个失败不影响其余。
 */
export const deleteTasksHandler = <S>(service: TaskService<S>) =>
  safeHandler(`批量删除${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const raw: unknown[] = Array.isArray(body?.taskIds) ? body.taskIds : []
    const taskIds = [
      ...new Set(
        raw
          .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
          .map(id => id.trim())
      ),
    ]
    if (taskIds.length === 0) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '请选择要删除的任务')
    if (taskIds.length > 200) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '一次最多删除 200 个任务')
    }

    const removed: string[] = []
    const failed: Array<{ taskId: string; message: string }> = []

    for (const taskId of taskIds) {
      try {
        const record = service.requireOwned(user.username, taskId, '删除')
        if (record.status === 'running') {
          failed.push({ taskId, message: '任务运行中，请先停止' })
          continue
        }
        await service.remove(user.username, taskId)
        removed.push(taskId)
      } catch (error) {
        failed.push({
          taskId,
          message: error instanceof Error ? error.message : '删除失败',
        })
      }
    }

    return createSuccessResponse({
      removed,
      failed,
      message:
        failed.length > 0
          ? `已删除 ${removed.length} 个任务，${failed.length} 个未删除`
          : `已删除 ${removed.length} 个任务`,
    })
  })

/**
 * 批量重新发起运行中的任务
 *
 * 只重发 status=running 的任务：已结束的跳过并回传原因，避免误重发历史任务。
 * 逐个重发，单个失败（唯一性冲突、凭证失效等）不影响其余。
 */
export const restartTasksHandler = <S>(service: TaskService<S>) =>
  safeHandler(`批量重新发起${service.definition.label}任务`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const raw: unknown[] = Array.isArray(body?.taskIds) ? body.taskIds : []
    const taskIds = [
      ...new Set(
        raw
          .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
          .map(id => id.trim())
      ),
    ]
    if (taskIds.length === 0) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '请选择要重新发起的任务')
    }
    if (taskIds.length > 200) {
      throw new TaskApiError(ErrorCode.INVALID_PARAMS, '一次最多重新发起 200 个任务')
    }

    const { ingress } = await requestIngress(event)
    const { restarted, failed } = await service.restartMany(user.username, taskIds, ingress)

    return createSuccessResponse({
      restarted,
      failed,
      message:
        failed.length > 0
          ? `已重新发起 ${restarted.length} 个任务，${failed.length} 个未重发`
          : `已重新发起 ${restarted.length} 个任务`,
    })
  })

/**
 * 手动触发一次全量抓取
 *
 * 只排队、不等待抓取完成：返回当前任务视图（scan 为 pending），
 * 前端轮询 status 拿到 done / failed 后再提示结果。
 */
export const fullScanTaskHandler = <S>(service: TaskService<S>) =>
  safeHandler(`触发${service.definition.label}全量抓取`, async event => {
    const user = requireUser(event)
    if (!user) return createErrorResponse(ErrorCode.UNAUTHORIZED, '请先登录')

    const body = await readBody(event)
    const taskId = body?.taskId as string
    if (!taskId) throw new TaskApiError(ErrorCode.INVALID_PARAMS, '缺少任务 ID')

    const { activeAccountId } = await requestIngress(event)
    const record = service.requestFullScan(user.username, taskId)
    const payload: TaskDetailPayload & { message: string } = {
      task: service.project(record, { full: true, activeAccountId }),
      message: '已开始全量抓取',
    }
    return createSuccessResponse(payload)
  })
