<template>
  <div class="max-w-5xl mx-auto">
    <!-- 返回 -->
    <div class="mb-4 flex items-center justify-between">
      <button
        type="button"
        class="inline-flex items-center text-sm text-gray-600 hover:text-gray-900 transition-colors"
        @click="handleBack"
      >
        <svg class="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
        </svg>
        返回
      </button>
      <NuxtLink
        v-if="detail"
        :to="`/shops?keyword=${encodeURIComponent(detail.name || supplyId)}`"
        class="text-xs text-blue-600 hover:underline"
      >
        在店铺评分里查看
      </NuxtLink>
    </div>

    <!-- 加载骨架 -->
    <div v-if="isLoading" class="space-y-4">
      <div class="bg-white rounded-lg border border-gray-200 p-5">
        <div class="flex gap-4">
          <UiSkeleton variant="rounded" class="w-20 h-20 flex-shrink-0" />
          <div class="flex-1 space-y-3">
            <UiSkeleton variant="text" width="45%" height="22" />
            <UiSkeleton variant="text" width="65%" height="14" />
            <UiSkeleton variant="text" width="35%" height="14" />
          </div>
        </div>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        <div v-for="i in 8" :key="i" class="bg-white rounded-lg border border-gray-200 p-3">
          <UiSkeleton variant="rounded" class="w-full aspect-square" />
          <UiSkeleton variant="text" width="90%" height="14" class="mt-3" />
          <UiSkeleton variant="text" width="50%" height="18" class="mt-2" />
        </div>
      </div>
    </div>

    <!-- 错误 -->
    <div v-else-if="error && !detail" class="bg-white rounded-lg border border-red-200 p-8">
      <UiEmptyState
        type="error"
        title="店铺详情加载失败"
        :description="error"
        action-text="重新加载"
        action-variant="outline"
        @action="refresh"
      />
    </div>

    <div v-else-if="detail" class="space-y-5">
      <!-- 店铺资料 -->
      <section class="bg-white rounded-lg border border-gray-200 p-5">
        <div class="flex gap-4">
          <img
            v-if="detail.image"
            :src="detail.image"
            :alt="detail.name || '店铺图标'"
            class="w-20 h-20 rounded-xl object-cover border border-gray-200 flex-shrink-0"
          >
          <div
            v-else
            class="w-20 h-20 rounded-xl bg-gray-100 border border-gray-200 flex-shrink-0 flex items-center justify-center text-gray-400"
          >
            <svg class="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
            </svg>
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <h1 class="text-lg font-bold text-gray-900 break-words">
                    {{ detail.name || `供应商 ${supplyId}` }}
                  </h1>
                  <span
                    v-if="category"
                    class="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700"
                  >{{ category }}</span>
                </div>
                <p class="mt-1 text-xs text-gray-500">
                  {{ [detail.market, detail.address].filter(Boolean).join(' · ') || '市场信息暂无' }}
                </p>
              </div>
              <div class="flex items-center gap-2 flex-shrink-0">
                <UiButton variant="outline" size="sm" @click="showRating = true">
                  {{ rating > 0 ? `${rating} 星${rating === 1 ? ' · 已拉黑' : ''}` : '给店铺评分' }}
                </UiButton>
              </div>
            </div>

            <!-- 标签 -->
            <div v-if="detail.tags.length || detail.isStrength || detail.liveTitle" class="mt-2 flex flex-wrap items-center gap-1.5">
              <span
                v-for="tag in detail.tags"
                :key="tag"
                class="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700"
              >{{ tag }}</span>
              <span
                v-if="detail.isStrength"
                class="inline-flex items-center rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-xs text-blue-700"
              >实力商家</span>
              <span
                v-if="detail.liveTitle"
                class="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs text-red-600"
              >
                <span class="h-1.5 w-1.5 rounded-full bg-red-500" />{{ detail.liveTitle }}
              </span>
            </div>

            <!-- 关键指标 -->
            <dl class="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div>
                <dt class="text-xs text-gray-400">综合评分</dt>
                <dd class="mt-0.5 font-semibold text-amber-600">
                  {{ detail.dsrTotal > 0 ? detail.dsrTotal.toFixed(1) : '-' }}
                </dd>
              </div>
              <div>
                <dt class="text-xs text-gray-400">粉丝</dt>
                <dd class="mt-0.5 font-semibold text-gray-900">{{ formatCount(detail.fans) }}</dd>
              </div>
              <div>
                <dt class="text-xs text-gray-400">在售商品</dt>
                <dd class="mt-0.5 font-semibold text-gray-900">{{ formatCount(detail.goodsTotal) }}</dd>
              </div>
              <div>
                <dt class="text-xs text-gray-400">入驻时间</dt>
                <dd class="mt-0.5 font-semibold text-gray-900">{{ detail.joinedAt || '-' }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <!-- 评价标签 -->
        <div v-if="detail.appraiseTags.length" class="mt-4 rounded-lg bg-gray-50 px-3 py-2.5">
          <p class="text-xs text-gray-500">
            买家评价
            <span v-if="detail.appraiseNum > 0">（共 {{ formatCount(detail.appraiseNum) }} 条）</span>
          </p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <span
              v-for="tag in detail.appraiseTags"
              :key="tag.name"
              class="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-0.5 text-xs text-gray-600"
            >
              {{ tag.name }}
              <span class="text-gray-400">{{ tag.count }}</span>
            </span>
          </div>
        </div>

        <!-- 本地记录：备注（与店铺评分列表共用一份） -->
        <div v-if="note" class="mt-4 rounded-lg bg-gray-50 px-3 py-2.5">
          <p class="text-xs text-gray-500">我的备注</p>
          <p class="mt-1 text-sm leading-relaxed text-gray-700 whitespace-pre-line break-words">
            {{ note }}
          </p>
        </div>

        <!-- 简介 -->
        <p v-if="detail.remark" class="mt-3 text-sm leading-relaxed text-gray-600 whitespace-pre-line">
          {{ detail.remark }}
        </p>
      </section>

      <!-- 商品列表 -->
      <section>
        <div class="mb-3 flex items-end justify-between">
          <div>
            <h2 class="text-base font-semibold text-gray-900">在售商品</h2>
            <p class="mt-0.5 text-xs text-gray-500">
              共 {{ detail.goodsTotal }} 件，已显示 {{ detail.goods.length }} 件
              <span v-if="detail.goodsPageTotal > 1">· 第 {{ page }}/{{ detail.goodsPageTotal }} 页</span>
            </p>
          </div>
        </div>

        <div v-if="detail.goods.length === 0" class="bg-white rounded-lg border border-gray-200 p-8">
          <UiEmptyState type="empty" title="这家店暂时没有在售商品" description="换一家看看，或者稍后再刷新。" />
        </div>

        <div v-else class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          <StockProductCard
            v-for="item in detail.goods"
            :key="item.productId"
            :product-id="item.productId"
            :product-no="item.productNo"
            :name="item.productNameWithoutBrand || item.productName"
            :image-url="item.productImage"
            :price="item.price"
            :price-note="item.price > 0 ? '' : '游客参考价'"
            :in-stock="item.inStock"
            :message="item.message"
            :sales="item.salesOf7"
            @click="openProduct(item.productId)"
          />
        </div>

        <div v-if="hasMore" class="mt-5 flex justify-center">
          <UiButton variant="outline" :loading="isLoadingMore" @click="loadMore">
            加载更多（还有 {{ Math.max(detail.goodsTotal - detail.goods.length, 0) }} 件）
          </UiButton>
        </div>
        <p v-else-if="detail.goods.length > 0" class="mt-5 text-center text-xs text-gray-400">
          已显示全部商品
        </p>
      </section>
    </div>

    <ShopRatingDialog
      v-model:open="showRating"
      :shop="ratingTarget"
      :rating="rating"
      :note="note"
      :category="category"
      @saved="onRatingSaved"
    />
  </div>
</template>

<script setup lang="ts">
import { useShopDetail } from '@/composables/useShopDetail'

definePageMeta({
  title: '店铺详情',
})

const route = useRoute()
const router = useRouter()

const supplyId = computed(() => String(route.params.supplyId ?? '').trim())
const {
  detail,
  rating,
  note,
  category,
  isLoading,
  isLoadingMore,
  error,
  hasMore,
  page,
  refresh,
  loadMore,
} = useShopDetail(supplyId)

const showRating = ref(false)

const ratingTarget = computed(() =>
  detail.value
    ? {
        supplyId: detail.value.supplyId || supplyId.value,
        name: detail.value.name,
        market: detail.value.market,
        image: detail.value.image,
      }
    : null
)

const formatCount = (value: number): string => {
  if (!value || value <= 0) return '0'
  if (value >= 10000) {
    const wan = value / 10000
    return `${wan >= 100 ? Math.round(wan) : wan.toFixed(1)} 万`
  }
  return String(value)
}

const onRatingSaved = (value: number, nextNote: string, nextCategory: string) => {
  rating.value = value
  note.value = nextNote
  category.value = nextCategory
}

const openProduct = (productId: string) => {
  if (!productId) return
  router.push(`/stock/${productId}`)
}

const handleBack = () => {
  // 直接打开详情页（无历史记录）时回店铺评分列表，避免退出站点
  if (window.history.length > 1) {
    router.back()
  } else {
    router.push('/shops')
  }
}

onMounted(refresh)

// 同一页面切换到另一家店时重拉
watch(supplyId, () => {
  detail.value = null
  refresh()
})
</script>
