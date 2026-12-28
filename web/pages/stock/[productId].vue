<template>
  <div class="max-w-4xl mx-auto">
    <!-- 返回按钮 -->
    <div class="mb-4">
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
    </div>

    <!-- 加载状态 -->
    <div v-if="isLoadingSkus" class="space-y-4">
      <!-- 商品信息骨架屏 -->
      <div class="bg-white rounded-lg border border-gray-200 p-4">
        <div class="flex flex-col sm:flex-row gap-4">
          <div class="w-full sm:w-72 flex-shrink-0">
            <UiSkeleton variant="rounded" class="w-full aspect-square" />
          </div>
          <div class="flex-1 space-y-3">
            <UiSkeleton variant="text" width="60%" height="24" />
            <UiSkeleton variant="text" width="40%" height="20" />
            <UiSkeleton variant="text" width="30%" height="28" />
            <UiSkeleton variant="text" width="50%" height="20" />
          </div>
        </div>
      </div>
      <!-- SKU 表格骨架屏 -->
      <div class="bg-white rounded-lg border border-gray-200 p-4">
        <UiSkeleton variant="text" width="100%" height="40" class="mb-4" />
        <UiSkeleton variant="text" width="100%" height="200" />
      </div>
    </div>

    <!-- 错误状态 -->
    <div v-else-if="skuError" class="bg-white rounded-lg border border-red-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <div class="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
          <svg class="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">加载失败</h3>
        <p class="text-gray-500 mb-4">{{ skuError }}</p>
        <UiButton variant="outline" @click="handleRetry">
          重新加载
        </UiButton>
      </div>
    </div>

    <!-- 商品详情 -->
    <div v-else-if="skuResult" class="space-y-6">
      <!-- 商品基本信息 -->
      <div class="bg-white rounded-lg border border-gray-200 p-4">
        <!-- 商品图集：通栏 cover 缩略图，点击全屏预览 -->
        <UiImageGallery :images="skuResult.images || []" :name="skuResult.productName" />

        <!-- 商品信息 -->
        <div class="mt-4 space-y-2">
            <h1 class="text-lg font-bold text-gray-900">{{ skuResult.productName }}</h1>
            <p class="text-sm text-gray-500">货号：{{ skuResult.productNo }}</p>
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span class="text-2xl font-bold text-red-600">¥{{ skuResult.price.toFixed(2) }}</span>
              <template v-if="discountInfo">
                <span class="text-sm text-gray-400 line-through">
                  ¥{{ discountInfo.originalPrice.toFixed(2) }}
                </span>
                <span
                  class="inline-flex items-center rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-600"
                  :title="`原价 ¥${discountInfo.originalPrice.toFixed(2)}，省 ¥${discountInfo.saved.toFixed(2)}`"
                >
                  {{ discountInfo.label }}
                </span>
              </template>
              <span
                v-if="skuResult.priceNote"
                class="text-xs font-normal text-gray-500"
              >{{ skuResult.priceNote }}</span>
            </div>

            <!-- 优惠券：满减券 + 可领红包（仅登录态有数据） -->
            <div
              v-if="skuResult.couponsNew?.length || skuResult.coupons?.length"
              class="flex flex-wrap items-center gap-2 pt-1"
            >
              <template v-for="c in skuResult.couponsNew" :key="`new-${c.couponId}`">
                <span
                  v-if="c.threshold > 0 && c.reduce > 0"
                  class="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600"
                >
                  <span class="font-semibold">满减券</span>
                  <span>满 ¥{{ c.threshold }} 减 ¥{{ c.reduce }}</span>
                </span>
              </template>
              <span
                v-for="c in skuResult.coupons"
                :key="`coupon-${c.couponId}`"
                class="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-700"
              >
                <span class="font-semibold">{{ c.typeTitle || '红包' }}</span>
                <span v-if="c.title" class="text-amber-600">{{ c.title }}</span>
              </span>
            </div>

            <div class="flex items-center gap-4 text-sm text-gray-500">
              <span>销量：{{ formatSales(skuResult.sales) }}</span>
              <span>颜色：{{ skuResult.colors.length }} 种</span>
              <span>尺码：{{ skuResult.sizes.length }} 种</span>
            </div>

            <!-- 限购提示 -->
            <div
              v-if="skuResult.restrictionNumber > 0"
              class="mt-3 p-2 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800"
            >
              <svg class="inline-block w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              限购 {{ skuResult.restrictionNumber }} 件
            </div>

            <!-- 商品级状态提示：停售 / 下架 / 缺货时即便规格还有库存也不可下单 -->
            <div
              v-if="!skuResult.inStock"
              class="mt-3 p-2 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700"
            >
              <svg class="inline-block w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77.333.192 3 1.732 3z" />
              </svg>
              {{ skuResult.stockMessage }}（页面状态可能未更新，仍可尝试下单）
            </div>

            <!-- 库存统计 -->
            <div class="flex items-center gap-4 pt-2">
              <div class="flex items-center">
                <span class="w-3 h-3 rounded-full bg-green-500 mr-2" />
                <span class="text-sm text-gray-600">有货 {{ skuResult.inStockSkuCount }} 个规格</span>
              </div>
              <div class="flex items-center">
                <span class="w-3 h-3 rounded-full bg-red-500 mr-2" />
                <span class="text-sm text-gray-600">无货 {{ skuResult.totalSkuCount - skuResult.inStockSkuCount }} 个规格</span>
              </div>
            </div>

            <!-- 操作按钮：到货监控 / 价格监控 / 打开一手 App -->
            <div class="flex flex-wrap gap-2 pt-2">
              <UiButton
                variant="primary"
                size="sm"
                @click="openStockMonitor"
              >
                <svg class="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                </svg>
                到货监控
              </UiButton>

              <UiButton
                variant="outline"
                size="sm"
                class="text-emerald-600 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-300"
                @click="openPriceMonitor"
              >
                <svg class="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                </svg>
                价格监控
              </UiButton>

              <UiButton
                variant="outline"
                size="sm"
                class="text-amber-700 border-amber-200 hover:bg-amber-50 hover:border-amber-300"
                @click="openTimedOrder"
              >
                <svg class="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                定时下单
              </UiButton>

              <UiButton
                :variant="orderUnavailable ? 'muted' : 'danger'"
                size="sm"
                :loading="isOrdering"
                :disabled="isOrdering"
                :title="orderUnavailable ? `${orderUnavailableReason}（页面库存可能未更新，仍可尝试下单）` : ''"
                @click="handleManualOrder"
              >
                <svg class="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2 5h12m-6-3a1 1 0 100 2 1 1 0 000-2zm6 0a1 1 0 100 2 1 1 0 000-2z" />
                </svg>
                一键下单
              </UiButton>

              <UiButton
                variant="outline"
                size="sm"
                :loading="collectionBusy"
                :disabled="collectionBusy"
                :class="isProductCollected
                  ? 'text-amber-600 border-amber-200 bg-amber-50 hover:border-amber-300'
                  : 'text-amber-600 border-amber-200 hover:bg-amber-50 hover:border-amber-300'"
                @click="handleToggleCollection"
              >
                <svg class="w-4 h-4 mr-1" viewBox="0 0 24 24" :fill="isProductCollected ? 'currentColor' : 'none'" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.539 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.196-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                </svg>
                {{ isProductCollected ? '取消收藏' : '收藏' }}
              </UiButton>

              <UiButton
                v-if="isMobileViewport"
                variant="outline"
                size="sm"
                class="text-orange-600 border-orange-200 hover:bg-orange-50 hover:border-orange-300"
                @click="openYishou"
              >
                <svg class="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
                打开一手 App
              </UiButton>
            </div>
        </div>
      </div>

      <!-- SKU 表格 -->
      <div>
        <h2 class="text-lg font-semibold text-gray-900 mb-3">SKU 库存详情</h2>
        <StockSkuTable
          :skus="skuResult.skuList"
          :colors="skuResult.colors"
        />
      </div>

      <!-- 商品补充信息：档口 / 发货 / 文案 / 标签 / 视频 / 属性 -->
      <div
        v-if="skuResult.tags?.length || skuResult.provider || skuResult.originName
          || skuResult.saleNote || skuResult.remindNote || skuResult.props?.length
          || skuResult.videoUrl"
        class="bg-white rounded-lg border border-gray-200 p-4 space-y-4"
      >
        <h2 class="text-lg font-semibold text-gray-900">商品信息</h2>

        <!-- 销售 / 发货文案 -->
        <div v-if="skuResult.saleNote || skuResult.remindNote" class="space-y-2">
          <p v-if="skuResult.saleNote" class="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
            {{ skuResult.saleNote }}
          </p>
          <p v-if="skuResult.remindNote" class="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
            {{ skuResult.remindNote }}
          </p>
        </div>

        <!-- 档口信息（店铺评分 / 拉黑是低频操作，放在详情页；评 1 星即拉黑） -->
        <div v-if="skuResult.provider" class="space-y-2">
          <div class="flex items-center gap-3">
            <img
              v-if="skuResult.provider.image"
              :src="skuResult.provider.image"
              alt="档口"
              class="w-12 h-12 rounded-lg object-cover border border-gray-200 flex-shrink-0"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <p class="text-sm font-medium text-gray-900">
                  {{ skuResult.provider.name || '档口' }}
                </p>
                <span
                  v-if="shopRatingCategory"
                  class="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700"
                >{{ shopRatingCategory }}</span>
                <span v-if="skuResult.provider.market" class="text-xs text-gray-500">
                  · {{ skuResult.provider.market }}
                </span>
              </div>
              <p v-if="skuResult.provider.address" class="mt-0.5 text-xs text-gray-500">
                地址：{{ skuResult.provider.address }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                v-if="skuResult.provider.supplyId"
                type="button"
                class="rounded-md border px-2 py-1 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:opacity-40 cursor-pointer"
                :class="shopRating > 0
                  ? (shopRating === 1
                    ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100 focus:ring-red-400'
                    : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 focus:ring-amber-400')
                  : 'border-gray-200 text-gray-500 hover:border-amber-200 hover:bg-amber-50 hover:text-amber-600 focus:ring-amber-400'"
                :title="shopRating === 1 ? '该店铺已拉黑，点击可修改评分' : '给店铺评分，评 1 星即拉黑'"
                @click="openShopRating"
              >
                {{ shopRating > 0 ? `${shopRating} 星${shopRating === 1 ? ' · 已拉黑' : ''}` : '评分' }}
              </button>
              <NuxtLink
                v-if="skuResult.provider.supplyId"
                :to="`/shops/${skuResult.provider.supplyId}`"
                class="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-500 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1"
                title="查看店铺详情与在售商品"
              >
                店铺详情
              </NuxtLink>
            </div>
          </div>

          <!-- 店铺表格里记录的备注（与店铺评分共用一份） -->
          <div
            v-if="shopRatingNote"
            class="rounded-lg bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600"
          >
            <span class="font-medium text-gray-500">店铺备注：</span>
            <span class="whitespace-pre-line break-words">{{ shopRatingNote }}</span>
          </div>
        </div>

        <!-- 发货地 -->
        <p v-if="skuResult.originName" class="text-sm text-gray-600">
          <span class="text-gray-400">发货：</span>{{ skuResult.originName }}
        </p>

        <!-- 商品标签 -->
        <div v-if="skuResult.tags?.length" class="flex flex-wrap gap-2">
          <span
            v-for="(tag, i) in skuResult.tags"
            :key="i"
            class="text-xs px-2 py-1 rounded bg-gray-100 text-gray-700"
          >{{ tag }}</span>
        </div>

        <!-- 商品视频 -->
        <div v-if="skuResult.videoUrl">
          <p class="text-sm font-medium text-gray-900 mb-2">商品视频</p>
          <video
            :src="skuResult.videoUrl"
            controls
            playsinline
            preload="metadata"
            class="w-full max-w-md rounded-lg bg-black"
          />
        </div>

        <!-- 商品属性 -->
        <div v-if="skuResult.props?.length">
          <p class="text-sm font-medium text-gray-900 mb-2">商品属性</p>
          <dl class="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
            <div v-for="(prop, i) in skuResult.props" :key="i" class="flex text-sm border-b border-gray-100 py-1">
              <dt class="text-gray-400 flex-shrink-0">{{ prop.label }}：</dt>
              <dd class="text-gray-700 truncate" :title="prop.value">{{ prop.value }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>

    <!-- 价格监控弹窗 -->
    <PriceMonitorDialog
      v-model:open="showPriceDialog"
      :product="priceMonitorProduct"
    />

    <!-- 到货监控配置弹窗（内部可选是否自动下单） -->
    <StockMonitorDialog
      v-model:open="showStockMonitorDialog"
      :product="monitorProduct"
    />

    <!-- 定时下单：指定时间点自动下单一次 -->
    <TimedOrderDialog
      v-model:open="showTimedOrderDialog"
      :product="monitorProduct"
    />

    <!-- 店铺评分弹窗（评 1 星即拉黑该店铺） -->
    <UiDialog
      v-model:open="showShopRatingDialog"
      title="店铺评分"
      size="sm"
    >
      <div v-if="skuResult?.provider" class="space-y-4">
        <!-- 店铺信息 -->
        <div class="flex items-center gap-3 rounded-lg bg-gray-50 p-3">
          <img
            v-if="skuResult.provider.image"
            :src="skuResult.provider.image"
            alt="店铺图标"
            class="w-12 h-12 rounded-lg object-cover border border-gray-200 flex-shrink-0"
          />
          <div class="min-w-0">
            <p class="text-sm font-medium text-gray-900 truncate">
              {{ skuResult.provider.name || '该店铺' }}
            </p>
            <p v-if="skuResult.provider.market" class="text-xs text-gray-500">
              {{ skuResult.provider.market }}
            </p>
          </div>
        </div>

        <!-- 星级选择：显示完全由选中的 draft 驱动（所见即所得）。
             不用 mouseenter/mouseleave 做悬停预览——触屏（iOS Safari）会合成 mouseenter 但常常不触发
             mouseleave，hover 值卡住后，点击的星与保存的值对不上，看着像"点保存变成 5 星/保存不了"。 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-2">星级</label>
          <div class="flex items-center gap-1">
            <button
              v-for="n in 5"
              :key="n"
              type="button"
              class="p-1 rounded transition-transform active:scale-110 focus:outline-none focus:ring-2 focus:ring-blue-500"
              :aria-label="`${n} 星`"
              :aria-pressed="shopRatingDraft === n"
              @click="shopRatingDraft = n"
            >
              <svg
                class="w-9 h-9 transition-colors"
                :class="n <= shopRatingDraft ? 'text-amber-400' : 'text-gray-200'"
                fill="currentColor"
                viewBox="0 0 20 20"
              >
                <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
              </svg>
            </button>
            <span class="ml-2 text-sm font-medium text-gray-600">
              {{ shopRatingMeta(shopRatingDraft) }}
            </span>
          </div>
          <p
            v-if="shopRatingDraft === 1"
            class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs leading-5 text-red-700"
          >
            评 1 星会拉黑该店铺：之后该店铺的商品不再被抓取，也不会出现在 Tab 监控的累计记录里。
          </p>
        </div>

        <!-- 店铺分类：手动选择 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">店铺分类</label>
          <UiSelect
            v-model="shopRatingCategoryDraft"
            :options="SHOP_CATEGORY_SELECT_OPTIONS"
            placeholder="选择店铺分类（可选）"
            aria-label="店铺分类"
          />
        </div>

        <!-- 备注：与店铺评分列表里的备注共用一份 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">备注</label>
          <UiTextarea
            v-model="shopRatingNoteDraft"
            :rows="3"
            :max-length="2000"
            placeholder="记录档口特点、拿货体验等（可选）"
          />
        </div>

        <p v-if="shopRatingError" class="text-sm text-red-600">{{ shopRatingError }}</p>
      </div>

      <template #footer>
        <div class="flex justify-end gap-3">
          <UiButton variant="outline" :disabled="savingShopRating" @click="showShopRatingDialog = false">
            取消
          </UiButton>
          <UiButton :loading="savingShopRating" @click="saveShopRating">
            保存评分
          </UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>

<script setup lang="ts">
import type { AutoOrderResult } from '@core'
import type { ApiResponse } from '@core/contract'
import { formatDiscount } from '@/utils/discount'
import { SHOP_CATEGORY_SELECT_OPTIONS } from '@/utils/shopCategories'
// stock/ 下的组件会自动加目录前缀（StockTimedOrderDialog），这里显式引入避免歧义
import TimedOrderDialog from '@/components/stock/TimedOrderDialog.vue'

// 页面元信息
definePageMeta({
  title: 'SKU 详情',
})
const route = useRoute()
const router = useRouter()
/** 商品 ID（goods_id）：与一手 App 详情页一致，链接、接口都用它 */
const productId = computed(() => route.params.productId as string)

// 一键唤起一手 App 商品详情（手机端才显示入口）
const { isMobileViewport, openYishouProduct } = useYishouApp()

// 使用库存查询 composable
const {
  skuResult,
  isLoadingSkus,
  skuError,
  getProductSkus,
} = useStock()

// 加入 / 移出一手收藏夹
const { addingNo, addToCollection } = useCollectionAdd()
const { removingNo, removeFromCollection } = useCollectionRemove()

/**
 * 收藏状态：商品详情接口（get_goods_info_v2）直接带回 collect_id
 *
 * 匿名请求恒为 '0'，登录态才有真实收藏条目 ID，所以不再额外发一次库存查询。
 */
const isProductCollected = computed(() => isCollectedId(skuResult.value?.collectId))

/** 收藏按钮忙碌态：加/删共用，避免两个请求打架 */
const collectionBusy = computed(() => {
  const no = skuResult.value?.productNo
  return Boolean(no) && (addingNo.value === no || removingNo.value === no)
})

// 手动一键下单：按规格库存循环分配，合计不超过 5 件
const toast = useToast()
const { confirm: confirmDialog } = useConfirmDialog()
const isOrdering = ref(false)

/** 页面库存快照显示无货时按钮置灰，但仍可点击尝试（服务端会重新拉实时详情判断） */
const orderUnavailable = computed(() => {
  const result = skuResult.value
  if (!result) return false
  return !result.inStock || result.inStockSkuCount <= 0
})

const orderUnavailableReason = computed(() => {
  const result = skuResult.value
  if (!result) return ''
  if (!result.inStock) return result.stockMessage || '商品当前不可下单'
  if (result.inStockSkuCount <= 0) return '当前没有有货的规格'
  return ''
})

// 到货监控配置弹窗（监控时长、是否自动下单都在弹窗里设置）
const showStockMonitorDialog = ref(false)

// 定时下单弹窗：到点自动下单一次
const showTimedOrderDialog = ref(false)

// 打开定时下单弹窗
const openTimedOrder = () => {
  if (!skuResult.value) {
    return
  }
  showTimedOrderDialog.value = true
}

// 价格监控弹窗
const showPriceDialog = ref(false)
const priceMonitorProduct = ref<{
  productId: string
  productName?: string
  productImage?: string
  productNo?: string
} | null>(null)

// 打开到货监控配置弹窗
const openStockMonitor = () => {
  if (!skuResult.value) {
    return
  }

  showStockMonitorDialog.value = true
}

// 唤起一手 App 到本商品详情页（桌面端不显示入口，无需兜底）
const openYishou = () => {
  const result = skuResult.value
  if (!result) {
    return
  }
  openYishouProduct(result.productId, result.productNo)
}

// 收藏 / 取消收藏当前商品：收藏按 goods_no，取消按 goods_no + collect_id
const handleToggleCollection = async () => {
  const result = skuResult.value
  if (!result || collectionBusy.value) {
    return
  }
  if (isProductCollected.value) {
    if (result.collectId === 'collected') {
      toast.warning('请刷新页面后再取消收藏')
      return
    }
    const outcome = await removeFromCollection(result.productNo, result.productId, result.collectId)
    // 取消成功后本地标记为未收藏，星标立即熄灭
    if (outcome.ok) {
      result.collectId = '0'
    }
    return
  }
  const outcome = await addToCollection(result.productNo)
  // 收藏接口只认货号，成功后就地更新收藏标记（真实 collect_id 或占位值）
  if (outcome.ok) {
    result.collectId = outcome.collectId ?? 'collected'
  }
}

/* ---------------- 店铺评分（评 1 星即拉黑） ---------------- */
const showShopRatingDialog = ref(false)
const shopRating = ref(0)          // 已保存的评分，0 = 未评分
const shopRatingDraft = ref(0)     // 弹窗里的临时选择，0 = 尚未选星（必须明确选一颗才能保存）
const shopRatingNote = ref('')     // 已保存的备注
const shopRatingNoteDraft = ref('') // 弹窗里的备注草稿
const shopRatingCategory = ref('') // 已保存的分类
const shopRatingCategoryDraft = ref('') // 弹窗里的分类草稿
const shopRatingError = ref('')
const savingShopRating = ref(false)

const shopRatingMeta = (rating: number): string =>
  ({ 1: '1 星 · 拉黑', 2: '2 星 · 谨慎下单', 3: '3 星 · 一般', 4: '4 星 · 值得回购', 5: '5 星 · 强烈推荐' })[rating] ?? '选择星级'

/** 页面加载后按 supplyId 回显已保存评分，让评分按钮刷新后仍显示正确星级 */
const loadShopRating = async () => {
  const supplyId = skuResult.value?.provider?.supplyId
  if (!supplyId) {
    shopRating.value = 0
    shopRatingNote.value = ''
    shopRatingCategory.value = ''
    return
  }
  try {
    const response = await $fetch<{
      success: boolean
      data?: { rating: number; shop?: { note?: string; category?: string } | null }
    }>('/api/shops/rating', { query: { supplyId } })
    shopRating.value = response.success && response.data ? response.data.rating : 0
    shopRatingNote.value = response.success ? response.data?.shop?.note ?? '' : ''
    shopRatingCategory.value = response.success ? response.data?.shop?.category ?? '' : ''
  } catch {
    shopRating.value = 0
    shopRatingNote.value = ''
    shopRatingCategory.value = ''
  }
}

/** 打开评分弹窗：用已加载的评分回显。评分在页面加载时查好，这里不重复发请求，
 *  避免异步回显在用户选星之后到达、把选择覆盖掉。 */
const openShopRating = () => {
  const provider = skuResult.value?.provider
  if (!provider?.supplyId) return

  shopRatingError.value = ''
  // 回显已保存评分；没评过分则保持未选（0），避免默认 5 星被误存
  shopRatingDraft.value = shopRating.value
  shopRatingNoteDraft.value = shopRatingNote.value
  shopRatingCategoryDraft.value = shopRatingCategory.value
  showShopRatingDialog.value = true
}

/** 保存评分：按 supplyId upsert，带上一手 provider 的名称 / 市场 / 图标 */
const saveShopRating = async () => {
  const provider = skuResult.value?.provider
  if (!provider?.supplyId || savingShopRating.value) return

  if (shopRatingDraft.value < 1 || shopRatingDraft.value > 5) {
    shopRatingError.value = '请先选择星级'
    return
  }

  savingShopRating.value = true
  shopRatingError.value = ''
  try {
    const response = await $fetch<{ success: boolean; error?: { message?: string } }>(
      '/api/shops/rate',
      {
        method: 'POST',
        body: {
          supplyId: provider.supplyId,
          name: provider.name || '',
          marketName: provider.market || '',
          image: provider.image || '',
          rating: shopRatingDraft.value,
          note: shopRatingNoteDraft.value.trim(),
          category: shopRatingCategoryDraft.value,
        },
      }
    )
    if (!response.success) {
      shopRatingError.value = response.error?.message || '评分保存失败'
      return
    }

    shopRating.value = shopRatingDraft.value
    shopRatingNote.value = shopRatingNoteDraft.value.trim()
    shopRatingCategory.value = shopRatingCategoryDraft.value
    showShopRatingDialog.value = false
    toast.success(
      shopRating.value === 1
        ? '已标记 1 星，该店铺商品将不再抓取'
        : '评分已保存'
    )
  } catch (err) {
    shopRatingError.value = err instanceof Error ? err.message : '网络请求失败'
  } finally {
    savingShopRating.value = false
  }
}

// 弹窗需要的商品信息
const monitorProduct = computed(() => {
  if (!skuResult.value) {
    return null
  }

  return {
    productId: skuResult.value.productId,
    productName: skuResult.value.productName,
    productImage: skuResult.value.productImage,
    productNo: skuResult.value.productNo,
  }
})

// 打开价格监控弹窗
const openPriceMonitor = () => {
  if (!skuResult.value) {
    return
  }

  priceMonitorProduct.value = {
    productId: skuResult.value.productId,
    productName: skuResult.value.productName,
    productImage: skuResult.value.productImage,
    productNo: skuResult.value.productNo,
  }
  showPriceDialog.value = true
}

// 一键下单：不选规格，按规格库存循环分配（最多 5 件），建单后去一手 App 付款
// 前端不再按页面上的库存快照拦截/禁用：页面状态可能滞后，是否可下单由服务端实时拉详情判断
const handleManualOrder = async () => {
  const result = skuResult.value
  if (!result || isOrdering.value) {
    return
  }

  const confirmed = await confirmDialog({
    title: '确认下单',
    message: `将为「${result.productName}」所有有货规格各下 1 件（最多 5 件）。页面库存状态可能未更新，将以提交时的实时库存为准；下单会立即锁定库存，需到一手 App 内完成付款。`,
    type: 'warning',
    confirmText: '确认下单',
    cancelText: '取消',
  })
  if (!confirmed) {
    return
  }

  isOrdering.value = true
  try {
    const response = await $fetch<
      ApiResponse<AutoOrderResult & { renewAction?: 'created' | 'extended' | 'skipped' }>
    >('/api/order/manual', {
      method: 'POST',
      body: { goodsId: result.productId, goodsNo: result.productNo },
    })

    if (response.success && response.data) {
      const order = response.data
      if (order.success) {
        const amountText =
          typeof order.orderAmount === 'number' ? `，应付 ¥${order.orderAmount.toFixed(2)}` : ''
        const renewText =
          order.renewAction === 'created'
            ? '，已开启订单续期'
            : order.renewAction === 'extended'
              ? '，订单续期已延长至 12 小时'
              : ''
        toast.success(
          `已创建订单 ${order.orderSn ?? ''}（${order.num ?? 0} 件${amountText}）${renewText}，请到一手 App 付款`
        )
      } else {
        toast.error(order.message || '下单失败')
      }
    } else {
      toast.error(response.error?.message || '下单失败')
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '网络请求失败')
  } finally {
    isOrdering.value = false
  }
}

// 折扣信息：原价 + 折扣率（如「5折」）。没有原价、或原价不高于现价时不展示
const discountInfo = computed(() => {
  const result = skuResult.value
  const originalPrice = result?.originalPrice
  if (!result || !originalPrice) return null
  const label = formatDiscount(result.price, originalPrice)
  if (!label) return null
  return {
    originalPrice,
    label,
    saved: originalPrice - result.price,
  }
})

// 格式化销量
const formatSales = (sales: number): string => {
  if (sales >= 10000) {
    return `${(sales / 10000).toFixed(1)}万`
  }
  if (sales >= 1000) {
    return `${(sales / 1000).toFixed(1)}千`
  }
  return sales.toString()
}

// 返回上一页：没有站内上一页（直接打开链接 / 新标签打开）时回到库存查询页，
// 避免 history.back() 落到空白页
const handleBack = () => {
  if (window.history.state?.back) {
    router.back()
  } else {
    void navigateTo('/stock/check')
  }
}

// 重试加载
const handleRetry = () => {
  loadSkuData()
}

// 加载 SKU 数据
const loadSkuData = async () => {
  if (!productId.value) return
  await getProductSkus(productId.value)
  // 商品数据就绪后回显店铺评分（有 supplyId 才查，失败不阻塞页面）
  void loadShopRating()
}

// 页面加载时获取数据
onMounted(() => {
  loadSkuData()
})

// 监听路由参数变化
watch(productId, () => {
  loadSkuData()
})
</script>
