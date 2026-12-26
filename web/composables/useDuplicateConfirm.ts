/**
 * 价格 / 到货监控创建前的商品重复确认
 *
 * 规则：
 * - 同一出口 IP 已有同商品运行中任务：拒绝创建（服务端也会兜底拦截）；
 * - 其他出口 IP 已有同商品运行中任务：允许创建，但先弹二次确认。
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

  /** 请求服务端查重；失败时放行（真正的同出口重复仍由创建接口拦截） */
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
   * 创建前确认：同出口重复直接返回 false；其他出口重复需用户确认
   *
   * @returns true 表示可以继续创建；false 表示已取消或被同出口重复拦截
   */
  const confirmDuplicateProduct = async (options: DuplicateConfirmOptions): Promise<boolean> => {
    const result = await checkDuplicates(options.url, options.product)
    if (!result) return true

    if (result.sameEgress.length > 0) {
      const name = result.sameEgress[0].productName || options.product.productId
      toast.warning(
        `商品「${name}」在当前出口（${result.currentEgressLabel}）已有运行中的${options.taskLabel}任务，请先删除后再创建`
      )
      return false
    }

    if (result.otherEgress.length === 0) return true

    const name = result.otherEgress[0].productName || options.product.productId
    const egresses = [...new Set(result.otherEgress.map(item => item.egressLabel))].join('、')
    return await confirm({
      title: `其他出口已有${options.taskLabel}任务`,
      message: `商品「${name}」已在出口「${egresses}」有运行中的${options.taskLabel}任务，当前出口为「${result.currentEgressLabel}」。同一个商品允许在不同出口分别创建，确定要在当前出口再创建一个吗？`,
      type: 'warning',
      confirmText: '仍要创建',
      cancelText: '取消',
    })
  }

  return { confirmDuplicateProduct }
}
