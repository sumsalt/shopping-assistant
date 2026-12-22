/**
 * 活动模板分类 Tab 查询
 *
 * 用途：创建 Tab 监控前，先选活动模板（templateId），实时拉取该活动页
 * 的分类 Tab 列表（tabList），再选择具体 Tab 创建监控，不再写死 Tab ID。
 * 与优惠券档位同源（/template/getNewTemplateH5），匿名可用。
 */

import { StockCheckError, StockCheckErrorType } from './types';
import type { Platform, TemplateTabListResult } from './types';
import { getAdapter } from './adapters';
import type { CheckStockOptions } from './stock-check';

/** 活动模板 Tab 列表请求参数 */
export interface TemplateTabListRequest {
  /** 平台类型 */
  platform: Platform;
  /** 活动模板 ID（缺省由适配器用默认值） */
  templateId?: string;
}

/**
 * 查询活动模板分类 Tab 列表
 *
 * @param request 平台 + 可选模板 ID
 * @param options 查询选项（账号认证配置）
 */
export const getTemplateTabList = async (
  request: TemplateTabListRequest,
  options: CheckStockOptions = {}
): Promise<TemplateTabListResult> => {
  const { platform, templateId } = request;
  const { adapterConfig = {} } = options;

  if (!platform) {
    throw new StockCheckError(StockCheckErrorType.API_ERROR, '缺少必要参数: platform');
  }

  const adapter = getAdapter(platform, adapterConfig);
  if (typeof adapter.getTemplateTabList !== 'function') {
    throw new StockCheckError(
      StockCheckErrorType.PLATFORM_NOT_SUPPORTED,
      `平台 "${platform}" 暂不支持活动模板 Tab 列表`
    );
  }

  const id = String(templateId ?? '').trim();
  return id ? adapter.getTemplateTabList(id) : adapter.getTemplateTabList();
};
