/**
 * 购物助手 - 库存查询核心功能
 */

// 导出类型
export * from './types';

// 导出适配器相关
export { 
  getAdapter, 
  getOrderAdapter,
  getBatchOrderAdapter,
  getRenewAdapter,
  getMergeAdapter,
  getSupportedPlatforms, 
  registerAdapter,
  BaseAdapter,
  YishouAdapter,
  checkYishouAuth,
} from './adapters';
export {
  buildAdapterConfigFromProfile,
  hasProfileCredential,
  DEFAULT_WX_ADAPTER_CONFIG,
} from './adapter-config';
export type { StoredRequestProfile } from './adapter-config';
export {
  placeAutoOrder,
  precheckAutoOrder,
  placeBatchAutoOrder,
  normalizeNum,
  orderNumForRound,
  isFullNumReached,
  DEFAULT_AUTO_ORDER_PAY_TOOL,
  MAX_AUTO_ORDER_NUM,
  MANUAL_ORDER_MAX_NUM,
  BATCH_AUTO_ORDER_NUM,
} from './auto-order';
export type {
  AutoOrderAdapter,
  BatchAutoOrderAdapter,
  PlaceOrderParams,
  PrecheckOrderResult,
  BatchOrderGoods,
  BatchAutoOrderParams,
  BatchAutoOrderGoodsResult,
  BatchAutoOrderResult,
} from './auto-order';
export { sleepInterruptible } from './utils/async';

// 合并订单编排层
export { mergeOrders } from './merge-order';
export type {
  MergeOrderAdapter,
  MergeOrderParams,
  MergeOrderResult,
} from './merge-order';

// 合并 SKU 预检（纯函数、无 Node 依赖；前端请用 @core/merge-sku 子路径导入）
export { findMergeSkuConflicts } from './merge-sku';
export type { MergeSkuConflict, MergeSkuOrderSnapshot } from './merge-sku';
export type { PlatformAdapter, AdapterConfig, RenewOrderAdapter, AuthCheckResult } from './adapters';

// 导出账号密码登录（Android App 通道）
export {
  loginYishouByPassword,
  generateYishouDeviceProfile,
  extractYishouDevice,
  buildYishouDeviceParams,
} from './adapters/yishou/login';
export type {
  YishouDeviceProfile,
  YishouLoginProfile,
  YishouLoginResult,
} from './adapters/yishou/login';

// 订单列表分页上限与状态枚举（一手服务端硬限制）
export { ORDER_LIST_PAGE_SIZE, ORDER_STATUS_TABS, normalizeOrderStatus } from './adapters/yishou/order-api';

// 待支付订单续期协议层（纯函数与常量，供契约测试直接引用）
export {
  buildReloadRsa,
  buildReloadRequest,
  parseWaitPayConfirm,
  resolveRenewPayTool,
  RENEW_CONSTANTS,
} from './adapters/yishou/renew';
export type {
  YishouWaitPayConfirmRaw,
  YishouReloadWaitPayRaw,
  YishouRenewProtocol,
  YishouOrderRemarkRaw,
} from './adapters/yishou/renew';

// 导出工具函数
export { httpRequest, httpPost } from './utils/http';

// 导出库存查询主函数
export { checkStock, checkCollectionStock, getProductSkus, getOrderList, addProductToCollection, removeProductFromCollection } from './stock-check';

// 订单详情（地址 / 优惠 / 运费拆分 / 包裹物流）
export { getOrderDetail } from './order-detail';
export type { OrderDetailRequest } from './order-detail';

// 店铺详情（店铺资料 + 商品列表；匿名可用，登录态为拿货价）
export { getShopDetail, getShopGoods } from './shop-detail';
export type { ShopDetailRequest, ShopGoodsRequest } from './shop-detail';

// 优惠券档位（券 ID 每天变化，创建监控前实时拉取）
export { getCouponList } from './coupon-list';
export type { CouponListRequest } from './coupon-list';

// 活动模板分类 Tab 列表（Tab 监控先选模板再选 Tab）
export { getTemplateTabList } from './template-tabs';
export type { TemplateTabListRequest } from './template-tabs';
export type { CheckStockOptions, CollectionStockRequest, ProductSkuRequest, OrderListRequest, AddCollectionRequest, RemoveCollectionRequest } from './stock-check';

// 导出关键词商品搜索（类型 KeywordSearchItem / KeywordSearchResult 由 export * from './types' 带出）
export { isNumericProductQuery, searchGoodsByKeyword } from './goods-search';
export type { KeywordSearchRequest, KeywordSearchOptions } from './goods-search';

// 导出邮件服务
export {
  EmailService,
  configureEmailService,
  configureTabEmailService,
  loadEmailConfigFromEnv,
  loadTabEmailConfigFromEnv,
  getEmailService,
  sendEmail,
  sendTabEmail,
  ensureEmailServiceConfigured,
  verifyEmailConfig,
  configureEmailThrottle,
  getEmailThrottleOptions,
  resetEmailThrottle,
  withEmailOrigin,
  getEmailOrigin,
  getMailServerLabel,
  resetMailServerLabel,
  injectMailOrigin,
  createBackInStockTemplate,
  createStockReportTemplate,
  createPriceChangeTemplate,
  createAutoOrderTemplate,
  createAutoOrderFailedTemplate,
  createRenewEndingSoonTemplate,
} from './email';
export type {
  EmailConfig,
  EmailContent,
  EmailOrigin,
  EmailAttachment,
  EmailResult,
  EmailThrottleOptions,
  RenewEndingSoonTemplateParams,
} from './email';

// 导出库存监控
export {
  monitorStock,
  monitorSingleStock,
  createCancellableMonitor,
  MIN_STOCK_MONITOR_INTERVAL,
} from './stock-monitor';
export type {
  StockMonitorConfig,
  MonitorTask,
  MonitorResult,
  MonitorProgress,
  ProgressCallback,
  ResultCallback,
} from './stock-monitor';

// 导出Tab商品列表监控
export {
  monitorTabList,
  createCancellableTabMonitor,
  tabDedupeKey,
  reconcileSeenStock,
  MAX_TAB_FULL_SCAN_PAGE_COUNT,
  MAX_TAB_SEEN_PRODUCTS,
  DEFAULT_TAB_INTERVAL_SECONDS,
  DEFAULT_TAB_FULL_SCAN_EVERY,
  DEFAULT_TAB_THREE_OFF_FULL_SCAN_EVERY,
  defaultTabFullScanEveryFor,
  normalizeTabFullScanEvery,
} from './tab-list-monitor';
export { THREE_OFF_TEMPLATE_ID } from './contract';
export type {
  TabMonitorConfig,
  TabMonitorTask,
  TabMonitorResult,
  TabMonitorProgress,
  TabChangeInfo,
  TabSeenProduct,
  TabSeenStockUpdate,
  TabProgressCallback,
  TabResultCallback,
} from './tab-list-monitor';

// 导出待支付订单续期监控
export {
  createCancellableOrderRenewMonitor,
  RENEW_SCAN_INTERVAL_SECONDS,
  RENEW_THRESHOLD_SECONDS,
  RENEW_COOLDOWN_MS,
  RENEW_MAX_PAGES,
  RENEW_MAX_ORDERS_PER_ROUND,
  RENEW_REQUEST_GAP_MS,
  RENEW_PAGE_SIZE,
  RENEW_RECENT_LIMIT,
  RENEW_ENDING_SOON_LEAD_SECONDS,
  RENEW_ENDING_SOON_RETRY_MS,
  shouldNotifyRenewEndingSoon,
} from './order-renew-monitor';
export type {
  OrderRenewMonitorConfig,
  OrderRenewMonitorResult,
  OrderRenewProgress,
  OrderRenewalRecord,
  OrderRenewResultCallback,
  OrderRenewProgressCallback,
  RenewEndingSoonInput,
} from './order-renew-monitor';

// 导出价格监控
export {
  monitorPrice,
  createCancellablePriceMonitor,
  comparePrice,
  shouldNotifyPriceChange,
  MIN_PRICE_MONITOR_INTERVAL,
  DEFAULT_PRICE_MONITOR_INTERVAL,
  DEFAULT_MIN_PRICE_DELTA,
} from './price-monitor';
export type {
  PriceMonitorConfig,
  PriceMonitorTask,
  PriceMonitorResult,
  PriceMonitorProgress,
  PriceAutoOrderConfig,
  PriceChangeInfo,
  PriceNotifyOn,
  PriceProgressCallback,
  PriceResultCallback,
} from './price-monitor';

// 导出共享收藏夹监控引擎
export {
  CollectionMonitorEngine,
} from './collection-monitor';
export type {
  CollectionAccountConfig,
  CollectionItemHandler,
  CollectionDirtyHandler,
  CollectionMonitorConfig,
} from './collection-monitor';

// 导出全局请求闸门（显式身份模型：请求自带 GateIdentity，无隐式上下文）
export {
  acquireRequestSlot,
  configureRequestGate,
  getGateOptions,
  getGateStats,
  resetRequestGate,
  GateTimeoutError,
} from './utils/request-gate';
export type {
  GateIdentity,
  GateFlow,
  GatePolicy,
  GateScope,
  GateWindow,
  GateOptions,
  GateStats,
  GateBucketStats,
  GateTaskStats,
} from './utils/request-gate';

// 导出中央限频策略表（闸门 + 额外节流 + 缓存的统一真相来源）
export {
  RATE_POLICIES,
  getRatePolicy,
  isGateBypassed,
  COLLECTION_WRITE_GAP_MS,
  COLLECTION_INDEX_TTL_MS,
} from './utils/rate-policy';
export type { FlowRatePolicy } from './utils/rate-policy';

// 导出请求审计（事后告警：异常高频 / bypass 滥用 / 失败风暴 / 闸门超时）
export {
  recordOutbound,
  recordFailure,
  recordGateTimeout,
  getAuditSnapshot,
  runAuditSummary,
  startAuditReporter,
  stopAuditReporter,
  resetAudit,
} from './utils/request-audit';
export type { AuditEvent, AuditSnapshot } from './utils/request-audit';
export { getAuditPolicy } from './utils/audit-policy';
export type { AuditPolicy, AuditThresholds } from './utils/audit-policy';
// 运维邮箱：审计告警、库存口径采样这类「系统自查」邮件统一发这里（自发自收）
export { opsMailbox } from './utils/ops-mailbox';

// ==================== 共享契约层 ====================
// 任务与商品/订单的统一类型，服务端与前端共用；Platform/AdapterConfig 仍从原出口导出。
export type {
  ProductRef,
  AccountRef,
  TabRef,
  TaskTarget,
  AutoOrderView,
  AutoOrderPolicy,
  OrderBrief,
  PrecheckView,
  TaskKind,
  TaskStatus,
  Tone,
  TaskBadge,
  TaskStat,
  TaskEventType,
  TaskEvent,
  TaskNotice,
  TaskConfigView,
  TaskSummary,
  TaskListPayload,
  TaskCreatedPayload,
  TaskDetailPayload,
} from './contract';
export { TASK_EVENT_LABELS } from './contract';
