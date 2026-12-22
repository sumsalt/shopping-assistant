/**
 * 店铺分类（服装批发的常用一级品类）
 *
 * 一手没有独立的店铺分类字段/枚举接口，商品接口只返回单个商品的 cat_name，
 * 因此这里维护一份本地固定枚举：评分、编辑时手动选择，保存到 shops.category。
 */

/** 可选分类值（空字符串表示未分类，不在此列表中） */
export const SHOP_CATEGORIES = [
  '女装',
  '男装',
  '童装',
  '羽绒服',
  '棉服',
  '皮草',
  '毛呢大衣',
  '针织衫/毛衣',
  '卫衣',
  'T恤',
  '衬衫',
  '外套/夹克',
  '连衣裙',
  '半身裙',
  '牛仔裤',
  '休闲裤',
  '套装',
  '内衣/家居服',
  '鞋靴',
  '箱包',
  '饰品/配饰',
  '其他',
] as const

/** 店铺分类值类型 */
export type ShopCategory = (typeof SHOP_CATEGORIES)[number]

const SHOP_CATEGORY_SET = new Set<string>(SHOP_CATEGORIES)

/** 判断是否是合法的非空分类 */
export const isShopCategory = (value: unknown): value is ShopCategory =>
  typeof value === 'string' && SHOP_CATEGORY_SET.has(value)

/** 下拉选项：含「未分类」 */
export const SHOP_CATEGORY_SELECT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '未分类' },
  ...SHOP_CATEGORIES.map(category => ({ value: category, label: category })),
]
