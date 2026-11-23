<template>
  <div class="max-w-6xl mx-auto">
    <!-- 页面标题 -->
    <LayoutPageHeader
      title="收藏夹"
      :description="accountId ? '查看指定账号的收藏夹库存，点击商品进入详情页创建监控' : '查看收藏夹商品库存，点击商品进入详情页创建监控'"
    >
      <template #actions>
        <AccountSwitcher />
        <UiButton
          :loading="isLoading"
          :disabled="isLoading"
          @click="handleRefresh"
        >
          <svg class="w-4 h-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          刷新
        </UiButton>
      </template>
    </LayoutPageHeader>

    <!-- 指定账号提示：临时查看，不改变当前使用账号 -->
    <div
      v-if="accountId"
      class="mb-5 flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm"
    >
      <span class="text-blue-800">
        <template v-if="viewingAccount">
          正在查看
          <strong>{{ accountDisplayName(viewingAccount) }}</strong>
          的收藏夹（不改变当前使用账号）
        </template>
        <template v-else-if="isLoading">
          正在加载指定账号的收藏夹…
        </template>
        <template v-else>
          正在查看指定账号的收藏夹（不改变当前使用账号）
        </template>
      </span>
      <NuxtLink to="/collection" class="sm:ml-auto text-xs text-blue-600 hover:text-blue-700 shrink-0">
        返回默认收藏夹 →
      </NuxtLink>
    </div>

    <!-- 加载状态 -->
    <div v-if="isLoading && !collectionResult" class="space-y-4">
      <!-- 统计骨架屏 -->
      <div class="bg-white rounded-lg border border-gray-200 p-4">
        <div class="flex items-center justify-between">
          <UiSkeleton variant="text" width="200" height="24" />
          <UiSkeleton variant="text" width="150" height="20" />
        </div>
      </div>
      <!-- 商品列表骨架屏 -->
      <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
        <div v-for="i in 10" :key="i" class="bg-white rounded-lg border border-gray-200 p-3">
          <UiSkeleton variant="rounded" width="100%" :height="150" class="mb-3" />
          <UiSkeleton variant="text" width="80%" height="16" class="mb-2" />
          <UiSkeleton variant="text" width="50%" height="20" />
        </div>
      </div>
    </div>

    <!-- 错误状态：只在还没有任何数据时整页报错；翻页失败保留已加载内容，仅 toast -->
    <div v-else-if="error && !collectionResult" class="bg-white rounded-lg border border-red-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <div class="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
          <svg class="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">加载失败</h3>
        <p class="text-gray-500 mb-4 break-all">{{ error }}</p>
        <UiButton variant="outline" @click="handleRefresh">
          重新加载
        </UiButton>
      </div>
    </div>

    <!-- 收藏夹内容 -->
    <div v-else-if="collectionResult" class="space-y-6">
      <!-- 统计信息 -->
      <div class="bg-white rounded-lg border border-gray-200 p-4">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div class="flex items-center gap-6">
            <div class="text-center">
              <div class="text-2xl font-bold text-gray-900">{{ loadedTotal }}</div>
              <div class="text-sm text-gray-500">已加载</div>
            </div>
            <div class="text-center">
              <div class="text-2xl font-bold text-green-600">{{ allInStockItems.length }}</div>
              <div class="text-sm text-gray-500">有货</div>
            </div>
            <div class="text-center">
              <div class="text-2xl font-bold text-red-600">{{ allOutOfStockItems.length }}</div>
              <div class="text-sm text-gray-500">无货</div>
            </div>
          </div>
          <div class="text-sm text-gray-500">
            已加载 {{ currentPage }} 页
          </div>
        </div>
      </div>

      <!-- 无货商品列表 -->
      <div v-if="allOutOfStockItems.length > 0">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-semibold text-gray-900 flex items-center">
            <span class="w-2 h-2 rounded-full bg-red-500 mr-2" />
            无货商品
            <UiBadge variant="danger" size="sm" class="ml-2">{{ allOutOfStockItems.length }}</UiBadge>
          </h2>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          <StockProductCard
            v-for="item in allOutOfStockItems"
            :key="item.collectId"
            :product-id="item.productId"
            :product-no="item.productNo"
            :name="item.productName"
            :image-url="item.productImage"
            :price="item.price"
            :in-stock="item.inStock"
            :message="item.message"
            :sales="item.salesOf7"
            @click="handleProductClick(item.productId)"
          >
            <template #actions>
              <StockProductQuickActions
                :show-app="isMobileViewport"
                :show-remove="true"
                @stock="openStockMonitor(item)"
                @price="openPriceMonitor(item)"
                @remove="handleRemoveCollection(item)"
                @open-app="openInYishou(item)"
              />
            </template>
          </StockProductCard>
        </div>
      </div>

      <!-- 有货商品列表 -->
      <div v-if="allInStockItems.length > 0">
        <h2 class="text-lg font-semibold text-gray-900 mb-3 flex items-center">
          <span class="w-2 h-2 rounded-full bg-green-500 mr-2" />
          有货商品
          <UiBadge variant="success" size="sm" class="ml-2">{{ allInStockItems.length }}</UiBadge>
        </h2>
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          <StockProductCard
            v-for="item in allInStockItems"
            :key="item.collectId"
            :product-id="item.productId"
            :product-no="item.productNo"
            :name="item.productName"
            :image-url="item.productImage"
            :price="item.price"
            :in-stock="item.inStock"
            :sales="item.salesOf7"
            @click="handleProductClick(item.productId)"
          >
            <template #actions>
              <StockProductQuickActions
                :show-app="isMobileViewport"
                :show-remove="true"
                @stock="openStockMonitor(item)"
                @price="openPriceMonitor(item)"
                @remove="handleRemoveCollection(item)"
                @open-app="openInYishou(item)"
              />
            </template>
          </StockProductCard>
        </div>
      </div>

      <!-- 空状态 -->
      <div
        v-if="allInStockItems.length === 0 && allOutOfStockItems.length === 0"
        class="bg-white rounded-lg border border-gray-200 p-8"
      >
        <div class="flex flex-col items-center justify-center text-center">
          <div class="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
            <svg class="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
            </svg>
          </div>
          <h3 class="text-lg font-medium text-gray-900 mb-2">收藏夹为空</h3>
          <p class="text-gray-500">
            您还没有收藏任何商品，去一手 App 添加收藏吧
          </p>
        </div>
      </div>

      <!-- 加载更多按钮 -->
      <div v-if="hasMore" class="flex justify-center pt-4">
        <UiButton
          variant="outline"
          :loading="isLoading"
          @click="handleLoadMore"
        >
          加载更多
        </UiButton>
      </div>

      <!-- 加载中提示 -->
      <div v-if="isLoading && collectionResult" class="flex justify-center py-4">
        <div class="flex items-center text-gray-500">
          <div class="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600 mr-2" />
          正在加载...
        </div>
      </div>
    </div>

    <!-- 初始空状态 -->
    <div v-else class="bg-white rounded-lg border border-gray-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <div class="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
          <svg class="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">加载收藏夹</h3>
        <p class="text-gray-500 mb-4">
          点击刷新按钮开始加载收藏夹商品
        </p>
        <UiButton @click="handleRefresh">
          开始加载
        </UiButton>
      </div>
    </div>

    <!-- 到货监控 / 价格监控弹窗（与详情页同一组件，点击卡片上的按钮时打开） -->
    <PriceMonitorDialog
      v-model:open="showPriceDialog"
      :product="priceMonitorProduct"
    />
    <StockMonitorDialog
      v-model:open="showStockMonitorDialog"
      :product="stockMonitorProduct"
    />
  </div>
</template>

<script setup lang="ts">
import type { PriceMonitorProduct } from '~/composables/usePriceMonitor'

import { accountDisplayName } from '@/utils/accountName'

// 页面元信息
definePageMeta({
  title: '收藏夹',
  keepalive: true,
})

// 指定账号 ID：从账号管理跳转时带上，只临时查看、不改变当前使用账号
const route = useRoute()
const accountId = computed<string | null>(() => {
  const value = route.query.accountId
  return typeof value === 'string' && value.trim() ? value.trim() : null
})

// 使用收藏夹 composable
const {
  collectionResult,
  isLoading,
  error,
  currentPage,
  hasMore,
  allInStockItems,
  allOutOfStockItems,
  refresh,
  loadMore,
  goToProductDetail,
} = useCollection(accountId)

/** 本次查询实际使用的账号（查询成功后由服务端返回） */
const viewingAccount = computed(() => {
  if (!accountId.value) {
    return null
  }
  const account = collectionResult.value?.account
  return account?.id === accountId.value ? account : null
})

/** 已加载总数：接口按页返回，只有累计值才和下面的列表对得上 */
const loadedTotal = computed(() => allInStockItems.value.length + allOutOfStockItems.value.length)

// 刷新处理
const handleRefresh = () => {
  refresh()
}

// 加载更多处理
const handleLoadMore = () => {
  loadMore()
}

// 点击商品卡片
const handleProductClick = (productId: string) => {
  goToProductDetail(productId)
}

/** 取消收藏：正在查看哪个账号就删哪个账号的收藏，成功后就地移除卡片 */
const { removingNo, removeFromCollection } = useCollectionRemove()
const handleRemoveCollection = async (item: {
  productNo: string
  productId: string
  collectId: string
}) => {
  if (removingNo.value) return
  const outcome = await removeFromCollection(
    item.productNo,
    item.productId,
    item.collectId,
    accountId.value ?? undefined
  )
  if (!outcome.ok) return
  allInStockItems.value = allInStockItems.value.filter(i => i.collectId !== item.collectId)
  allOutOfStockItems.value = allOutOfStockItems.value.filter(i => i.collectId !== item.collectId)
}

/** 唤起一手 App：「打开一手 App」按钮只在手机端出现，桌面端没有 App 可开 */
const { isMobileViewport, openYishouProduct } = useYishouApp()

/** 卡片按钮用到的商品字段（收藏夹条目结构更大，这里只取需要的） */
interface CardProduct {
  productId: string
  productName?: string
  productImage?: string
  productNo?: string
}

const showStockMonitorDialog = ref(false)
const showPriceDialog = ref(false)
const stockMonitorProduct = ref<PriceMonitorProduct | null>(null)
const priceMonitorProduct = ref<PriceMonitorProduct | null>(null)

/** 收藏夹条目 → 弹窗需要的商品信息 */
const toMonitorProduct = (item: CardProduct): PriceMonitorProduct => ({
  productId: item.productId,
  productName: item.productName,
  productImage: item.productImage,
  productNo: item.productNo,
})

/** 到货监控：无货商品正是它的主要场景 */
const openStockMonitor = (item: CardProduct) => {
  stockMonitorProduct.value = toMonitorProduct(item)
  showStockMonitorDialog.value = true
}

/** 价格监控：需要一手登录态，缺少时弹窗内会给出提示 */
const openPriceMonitor = (item: CardProduct) => {
  priceMonitorProduct.value = toMonitorProduct(item)
  showPriceDialog.value = true
}

/** 打开一手 App 到该商品详情页 */
const openInYishou = (item: CardProduct) => {
  openYishouProduct(item.productId, item.productNo)
}

// 页面加载时自动获取数据
onMounted(() => {
  refresh()
})

// keepalive 页面从详情页等切回时不会重新 onMounted，激活时补拉一次保持列表新鲜。
// 首次挂载时 onActivated 紧跟 onMounted 触发，跳过以免重复请求。
let isFirstActivation = true
onActivated(() => {
  if (isFirstActivation) {
    isFirstActivation = false
    return
  }
  refresh()
})

// 切换账号或返回默认收藏夹（query 变化）时重新拉取，并清空上一账号的列表
watch(accountId, () => {
  refresh()
})
</script>
