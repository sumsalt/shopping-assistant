/**
 * 合并订单 SKU 预检（纯函数，无 Node 依赖）
 *
 * 独立成模块的原因：前端合单对话框也要在提交前做同样的冲突检测，
 * 而 @core 根入口导出了 email 等 Node-only 模块，不能被打进浏览器包。
 * 这里只保留纯 TS 逻辑，前端可用 `@core/merge-sku` 子路径安全导入。
 *
 * 背景（2026-12-04 真机实测）：一手 edit_pending_order_goods 在购物车已存在
 * 同一 SKU 行时会失败，但订单此时已被关闭、商品没有退回购物车 —— 直接合并
 * 会丢件。因此合并前必须拒绝含「同款同规格」的组合；同商品不同规格
 * （如 M + L）可以正常合并。
 */

/** 合并预检所需的订单快照（最小字段，前端可直接用 OrderListItem 裁剪后传入） */
export interface MergeSkuOrderSnapshot {
  orderSn: string;
  items: Array<{
    goodsNo: string;
    goodsName?: string;
    /** 结构化 SKU 键（颜色|尺码）；缺省时从 specText 兜底解析 */
    specKeys?: string[];
    specText?: string;
  }>;
}

/** 同款同规格冲突 */
export interface MergeSkuConflict {
  /** 冲突 SKU 的可读描述（商品名 + 规格） */
  label: string;
  /** 含该 SKU 的订单号（至少两个） */
  orderSns: string[];
}

/** 规格无法识别时的通配键：同商品都识别不出规格就按「可能同 SKU」保守处理 */
const UNKNOWN_SPEC = '*';

/** 从商品行取 SKU 键：优先 specKeys，其次解析 specText（去掉件数） */
const skuKeysOf = (item: MergeSkuOrderSnapshot['items'][number]): string[] => {
  if (item.specKeys && item.specKeys.length > 0) return item.specKeys;

  const text = (item.specText || '').trim();
  if (!text) return [UNKNOWN_SPEC];

  const keys: string[] = [];
  for (const part of text.split(/\s*\/\s*/)) {
    // 粉色 M ×1 → 粉色 M
    const normalized = part.replace(/\s*×\s*\d+\s*$/, '').trim();
    if (!normalized) continue;
    const [color, ...rest] = normalized.split(/\s+/);
    keys.push(`${color}|${rest.join(' ')}`);
  }
  return keys.length > 0 ? keys : [UNKNOWN_SPEC];
};

/**
 * 找出多笔订单之间的「同款同规格」冲突
 *
 * 同商品同规格 → 冲突；同商品不同规格 / 不同商品 → 不冲突。
 * 规格完全识别不出时按同商品保守判冲突（宁可拒绝，也不冒丢件风险）。
 */
export const findMergeSkuConflicts = (orders: MergeSkuOrderSnapshot[]): MergeSkuConflict[] => {
  const map = new Map<string, { label: string; sns: Set<string> }>();

  for (const order of orders) {
    const seen = new Set<string>();
    for (const item of order.items || []) {
      const goodsNo = String(item.goodsNo || '');
      for (const key of skuKeysOf(item)) {
        const id = `${goodsNo}::${key}`;
        if (seen.has(id)) continue;
        seen.add(id);

        const specLabel = key === UNKNOWN_SPEC || !key ? '' : ` ${key.replace('|', ' ').trim()}`;
        const label = `${item.goodsName || goodsNo}${specLabel}`;
        const entry = map.get(id);
        if (entry) entry.sns.add(order.orderSn);
        else map.set(id, { label, sns: new Set([order.orderSn]) });
      }
    }
  }

  return Array.from(map.values())
    .filter(entry => entry.sns.size > 1)
    .map(entry => ({ label: entry.label, orderSns: Array.from(entry.sns) }));
};
