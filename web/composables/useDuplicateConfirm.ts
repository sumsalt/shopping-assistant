/**
 * 价格 / 到货监控创建前的商品重复确认
 *
 * 规则：
 * - 同一入口已有同商品运行中任务：拒绝创建（服务端也会兜底拦截）；
 * - 其他入口已有同商品运行中任务：允许创建，但先弹二次确认。
 */

import type { ApiResponse, TaskDuplicateCheckPayload } from '@core/contract'
import { useConfirmDialog } from './useConfirmDialog'
import { useToast } from './useToast'

export interface DuplicateProductInput {
  productId: string
  productNo?: string
}

interface DuplicateConfirmOptions {
  /** 查重接口地址（按任务类型区分） */
  url: string
  product: DuplicateProductInput
  /** 任务类型名称，用于弹窗文案，例如「价格监控」 */
  taskLabel: string
}

export const useDuplicateConfirm = () => {
  const toast = useToast()
  const { confirm } = useConfirmDialog()

  /** 请求服务端查重；失败时放行（真正的同入口重复仍由创建接口拦截） */
  const checkDuplicates = async (
    url: string,
    product: DuplicateProductInput
  ): Promise<TaskDuplicateCheckPayload | null> => {
    try {
      const response = await $fetch<ApiResponse<TaskDuplicateCheckPayload>>(url, {
        method: 'POST',
        body: {
          product: {
            productId: product.productId,
            ...(product.productNo ? { productNo: product.productNo } : {}),
          },
        },
      })
      return response.success && response.data ? response.data : null
    } catch {
      return null
    }
  }

  /**
   * 创建前确认：同入口重复直接返回 false；其他入口重复需用户确认
   *
   * @returns true 表示可以继续创建；false 表示已取消或被同入口重复拦截
   */
  const confirmDuplicateProduct = async (options: DuplicateConfirmOptions): Promise<boolean> => {
    const result = await checkDuplicates(options.url, options.product)
    if (!result) return true

    if (result.sameEntry.length > 0) {
      const name = result.sameEntry[0].productName || options.product.productId
      toast.warning(
        `商品「${name}」在当前入口已有运行中的${options.taskLabel}任务，请先删除后再创建`
      )
      return false
    }

    if (result.otherEntry.length === 0) return true

    const name = result.otherEntry[0].productName || options.product.productId
    const entries = [...new Set(result.otherEntry.map(item => item.entryLabel))].join('、')
    return await confirm({
      title: `其他入口已有${options.taskLabel}任务`,
      message: `商品「${name}」已在入口「${entries}」有运行中的${options.taskLabel}任务，当前入口为「${result.currentEntry.label}」。同一个商品允许在不同入口分别创建，确定要在当前入口再创建一个吗？`,
      type: 'warning',
      confirmText: '仍要创建',
      cancelText: '取消',
    })
  }

  return { confirmDuplicateProduct }
}
