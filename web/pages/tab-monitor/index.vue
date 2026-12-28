<template>
  <div class="max-w-6xl mx-auto">
    <TaskListHeader
      v-model="statusFilter"
      v-model:account-filter="accountFilter"
      v-model:search-query="searchQuery"
      v-model:egress-filter="egressFilter"
      :egress-options="egressOptions"
      :show-egress-filter="egressFilterEnabled"
      v-model:bulk-mode="selectionMode"
      title="Tab 监控任务"
      description="监控 Tab 商品列表，累计发现新商品后邮件提醒"
      :is-loading="isLoading"
      :total="tasks.length"
      :counts="statusCounts"
      :account-options="accountOptions"
      :visible-count="filteredTasks.length"
      :running-count="runningInView.length"
      :stopped-count="stoppedInView.length"
      :deletable-count="terminalInView.length"
      :batch-busy="isBulkStopping || isBulkRestarting || isBulkRestartingStopped"
      @refresh="fetchTasks()"
      @stop-running="handleStopAll"
      @restart-stopped="handleRestartStoppedAll"
    >
      <template #actions>
        <UiButton size="sm" @click="showAddDialog = true">新增监控</UiButton>
      </template>
    </TaskListHeader>

    <!-- 加载状态 -->
    <div v-if="isLoading && tasks.length === 0" class="space-y-4">
      <div v-for="i in 3" :key="i" class="bg-white rounded-lg border border-gray-200 p-6">
        <UiSkeleton variant="text" width="200" height="24" class="mb-4" />
        <UiSkeleton variant="text" width="400" height="16" class="mb-2" />
        <UiSkeleton variant="text" width="300" height="16" />
      </div>
    </div>

    <!-- 错误状态 -->
    <div v-else-if="error && tasks.length === 0" class="bg-white rounded-lg border border-red-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <h3 class="text-lg font-medium text-gray-900 mb-2">加载失败</h3>
        <p class="text-gray-500 mb-4">{{ error }}</p>
        <UiButton variant="outline" @click="fetchTasks()">重新加载</UiButton>
      </div>
    </div>

    <!-- 完全没有任务 -->
    <div v-else-if="tasks.length === 0" class="bg-white rounded-lg border border-gray-200 p-8">
      <div class="flex flex-col items-center justify-center text-center">
        <div class="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
          <svg class="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
        </div>
        <h3 class="text-lg font-medium text-gray-900 mb-2">暂无 Tab 监控任务</h3>
        <p class="text-gray-500 max-w-sm mb-4">创建一个 Tab 监控，任务会定时抓取该 Tab 的商品列表并累计新商品</p>
        <UiButton @click="showAddDialog = true">新增监控</UiButton>
      </div>
    </div>

    <!-- 有任务但当前状态下没有（筛选后无结果） -->
    <div v-else-if="filteredTasks.length === 0" class="bg-white rounded-lg border border-gray-200">
      <UiEmptyState
        type="search"
        title="当前筛选下暂无任务"
        description="换个状态或账号看看，或点「查看全部」清除筛选。"
        action-text="查看全部"
        action-variant="outline"
        @action="resetFilters()"
      />
    </div>

    <!-- 任务列表 -->
    <div v-else class="space-y-4">
      <TaskCard
        v-for="task in filteredTasks"
        :key="task.id"
        :task="task"
        :busy="busyId === task.id"
        :selectable="selectionMode"
        :selected="isSelected(task.id)"
        @select="toggleSelect(task.id)"
        @stop="handleStop"
        @restart="handleRestart"
        @delete="handleDelete"
      >
        <template #actions="{ task: item }">
          <UiButton
            v-if="item.status === 'running'"
            variant="outline"
            size="sm"
            class="text-indigo-600 border-indigo-200 hover:bg-indigo-50 hover:border-indigo-300"
            :loading="isScanning(item)"
            :disabled="isScanning(item)"
            :title="isScanning(item)
              ? '正在全量抓取，完成后会提示抓到了多少条'
              : '立刻抓取该监控的全量商品，补记到「累计商品」里（不发提醒）'"
            @click="triggerFullScan(item)"
          >
            {{ isScanning(item) ? '抓取中' : '全量抓取' }}
          </UiButton>
          <UiButton
            v-if="seenCountOf(item) > 0"
            variant="outline"
            size="sm"
            class="text-teal-600 border-teal-200 hover:bg-teal-50 hover:border-teal-300"
            @click="openSeenDialog(item)"
          >
            累计商品 ({{ seenCountOf(item) }})
          </UiButton>
        </template>
      </TaskCard>
    </div>

    <TaskBulkBar
      v-if="selectionMode"
      :selected="selectedCount"
      :completed-count="completedInView.length"
      :all-completed-selected="allCompletedSelected"
      :loading="isBulkRemoving"
      @toggle-all="toggleSelectAllCompleted"
      @cancel="exitSelection"
      @remove="handleBulkDelete"
    />

    <TabCreateDialog v-model:open="showAddDialog" @created="handleCreated" />

    <!-- 累计商品对话框 -->
    <UiDialog
      :open="seenDialogOpen"
      title="累计商品"
      size="lg"
      :teleport="false"
      :fill="true"
      :compact="true"
      @update:open="seenDialogOpen = $event"
    >
      <div class="flex h-full min-h-0 flex-col gap-3">
        <!--
          搜索框：无条件渲染，绝不能绑 v-if="!seenLoading"。
          v-if 会随加载状态销毁 <input> 节点，导致输入框失焦、移动端键盘收起；
          搜索改用独立的 seenRefreshing 轻量状态，输入框节点保持稳定不重建。
        -->
        <UiInput
          :model-value="seenKeyword"
          size="sm"
          placeholder="搜索商品名、货号或店铺"
          clearable
          aria-label="搜索累计商品"
          @update:model-value="onSeenKeywordInput"
        >
          <template #prefix>
            <svg class="h-4 w-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </template>
        </UiInput>
        <!-- 筛选入口 + 排序：筛选集中在可展开面板，避免多个下拉挤在一行 -->
        <div
          v-if="!seenLoading && (seenItems.length > 0 || hasActiveSeenFilters || seenKeyword.trim())"
          class="space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
              :class="seenFilterPanelOpen || activeSeenFilterCount > 0
                ? 'border-blue-200 bg-blue-50 text-blue-600 hover:bg-blue-100'
                : 'border-gray-300 bg-white text-gray-600 hover:bg-gray-50'"
              :aria-expanded="seenFilterPanelOpen"
              aria-controls="seen-filter-panel"
              @click="seenFilterPanelOpen = !seenFilterPanelOpen"
            >
              <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
              </svg>
              筛选
              <span
                v-if="activeSeenFilterCount > 0"
                class="min-w-[1.1rem] rounded-full bg-blue-600 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white"
              >
                {{ activeSeenFilterCount }}
              </span>
            </button>
            <label class="flex shrink-0 items-center gap-1.5 text-xs text-gray-500">
              <span class="shrink-0">排序</span>
              <UiSelect
                v-model="seenSort"
                :options="sortOptions"
                size="sm"
                :block="false"
                aria-label="商品排序方式"
                @change="changeSeenSort"
              />
            </label>
          </div>

          <!-- 已选条件：面板收起时也能看到当前筛选，点标签即可移除 -->
          <div v-if="activeSeenFilterChips.length > 0" class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="chip in activeSeenFilterChips"
              :key="chip.key"
              type="button"
              class="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] text-blue-700 hover:bg-blue-100"
              :title="`移除筛选：${chip.label}`"
              @click="removeSeenFilter(chip.key)"
            >
              <span class="max-w-[10rem] truncate">{{ chip.label }}</span>
              <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <button
              type="button"
              class="px-1 text-[11px] text-gray-500 underline-offset-2 hover:text-gray-700 hover:underline"
              @click="resetSeenFilters()"
            >
              清空筛选
            </button>
          </div>

          <!-- 展开面板：四个下拉，移动端两列、桌面端四列 -->
          <div
            v-if="seenFilterPanelOpen"
            id="seen-filter-panel"
            class="grid grid-cols-2 gap-2 rounded-lg border border-gray-100 bg-gray-50/70 p-2.5 sm:grid-cols-4"
          >
            <label class="flex min-w-0 flex-col gap-1 text-[11px] text-gray-500">
              <span>市场</span>
              <UiSelect
                v-model="seenMarket"
                :options="marketOptions"
                size="sm"
                aria-label="按市场筛选商品"
                @change="changeSeenFilter"
              />
            </label>
            <label class="flex min-w-0 flex-col gap-1 text-[11px] text-gray-500">
              <span>店铺</span>
              <UiSelect
                v-model="seenShop"
                :options="shopOptions"
                size="sm"
                aria-label="按店铺筛选商品"
                @change="changeSeenFilter"
              />
            </label>
            <label class="flex min-w-0 flex-col gap-1 text-[11px] text-gray-500">
              <span>店铺评分</span>
              <UiSelect
                v-model="seenRating"
                :options="ratingOptions"
                size="sm"
                aria-label="按店铺评分筛选商品"
                @change="changeSeenFilter"
              />
            </label>
            <label class="flex min-w-0 flex-col gap-1 text-[11px] text-gray-500">
              <span>店铺分类</span>
              <UiSelect
                v-model="seenCategory"
                :options="categoryOptions"
                size="sm"
                aria-label="按店铺分类筛选商品"
                @change="changeSeenFilter"
              />
            </label>
          </div>
        </div>

        <!-- 搜索/筛选刷新的轻量提示：不清空列表、不卸载输入框，只显示一行状态 -->
        <div v-if="seenRefreshing" class="flex items-center gap-1.5 text-xs text-gray-500">
          <svg class="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
          正在搜索...
        </div>
        <div v-if="seenLoading" class="py-12 text-center text-sm text-gray-500">
          加载中...
        </div>
        <div v-else-if="seenItems.length === 0" class="py-12 text-center text-sm text-gray-500">
          <p>
            {{ seenKeyword.trim()
              ? '没有匹配的商品，换个关键词试试'
              : (hasActiveSeenFilters
                ? '当前筛选下暂无商品，试试放宽筛选条件'
                : '暂无记录，任务发现新商品后会出现在这里') }}
          </p>
          <button
            v-if="seenKeyword.trim() || hasActiveSeenFilters"
            type="button"
            class="mt-3 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50"
            @click="resetSeenFilters(true)"
          >
            清空搜索与筛选
          </button>
        </div>
        <div
          v-else
          ref="seenListRef"
          class="seen-list-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain"
          @scroll.passive="handleSeenScroll"
        >
          <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
            <div
              v-for="item in seenItems"
              :key="item.productId"
              class="relative overflow-hidden rounded-xl bg-gray-50 ring-1 ring-gray-100"
            >
              <button
                v-if="item.productNo"
                type="button"
                class="absolute left-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full backdrop-blur-sm transition-colors"
                :class="[
                  isSeenCollected(item)
                    ? 'bg-amber-500/90 text-white'
                    : 'bg-black/45 text-white active:bg-black/70',
                  addingNo === item.productNo ? 'animate-pulse' : '',
                ]"
                :disabled="seenCollectionBusy(item)"
                :title="isSeenCollected(item) ? '从一手收藏夹移除' : '加入一手收藏夹'"
                @click.stop="handleSeenCollection(item)"
              >
                <svg
                  class="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  :fill="isSeenCollected(item) ? 'currentColor' : 'none'"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.539 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.196-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"
                  />
                </svg>
              </button>
              <span
                v-if="seenDiscount(item)"
                class="absolute right-1.5 top-1.5 z-10 rounded-md bg-red-500/90 px-1.5 py-0.5 text-[11px] font-semibold text-white shadow-sm backdrop-blur-sm"
                :title="`现价 ¥${formatSeenPrice(item.price)}，原价 ¥${formatSeenPrice(item.originalPrice ?? 0)}`"
              >
                {{ seenDiscount(item) }}
              </span>
              <span
                v-if="item.inStock === false"
                class="absolute z-10 rounded-md bg-gray-700/90 px-1.5 py-0.5 text-[11px] font-semibold text-white shadow-sm backdrop-blur-sm"
                :class="seenDiscount(item) ? 'right-1.5 top-8' : 'right-1.5 top-1.5'"
                title="抓取时该商品无货（缺货 / 停售 / 下架）"
              >
                无货
              </span>
              <a
                :href="seenDetailPath(item) || undefined"
                class="relative block aspect-[3/4] bg-gray-100"
                :class="seenDetailPath(item) ? 'cursor-pointer' : 'cursor-default'"
                :title="formatSeenTitle(item)"
                @click="openSeenDetail($event, item)"
              >
                <img
                  v-if="item.productImage"
                  :src="item.productImage"
                  :alt="item.productName"
                  class="h-full w-full object-cover"
                  loading="lazy"
                />
                <span
                  v-else
                  class="flex h-full items-center justify-center text-xs text-gray-400"
                >
                  无图
                </span>
                <span
                  class="absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[11px] font-medium text-white"
                >
                  {{ item.price > 0 ? `¥${formatSeenPrice(item.price)}` : '登录可见' }}
                </span>
                <span
                  class="absolute bottom-1.5 right-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white"
                  :title="`首次发现 ${formatSeenTime(item.firstSeenAt)}`"
                >
                  {{ formatSeenClock(item.firstSeenAt) }}
                </span>
              </a>

              <div class="px-2 py-2">
                <p
                  class="line-clamp-2 min-h-[2rem] text-xs font-medium leading-4 text-gray-800"
                  :title="formatSeenTitle(item)"
                >
                  {{ formatSeenName(item) }}
                </p>
                <StockProductQuickActions
                  show-order
                  :show-price="false"
                  :show-app="isMobileViewport"
                  :order-disabled="!item.productNo || orderingId === item.productId"
                  :order-loading="orderingId === item.productId"
                  @stock="openSeenStockMonitor(item)"
                  @open-app="openSeenApp(item)"
                  @order="orderSeenItem(item)"
                />
              </div>
            </div>
          </div>

          <div v-if="seenLoadingMore" class="py-3 text-center text-xs text-gray-400">
            加载更多...
          </div>
          <div
            v-else-if="!seenHasMore && seenItems.length > 0"
            class="py-3 text-center text-xs text-gray-400"
          >
            已经到底了
          </div>
        </div>
      </div>
    </UiDialog>

    <!-- 到货监控弹窗（与收藏夹、详情页同一组件） -->
    <StockMonitorDialog
      v-model:open="showStockMonitorDialog"
      :product="stockMonitorProduct"
    />
  </div>
</template>

<script setup lang="ts">
import { taskEndpoint } from '@/utils/taskApi'
import { formatDiscount } from '@/utils/discount'
import type { TaskSummary, TaskScanView } from '@core/contract'
import type { AutoOrderResult, ProductSkuResult } from '@core'
import type { ApiResponse } from '@core/contract'
import type {
  TabSeenListResponse,
  TabSeenProductItem,
  TabSeenQueryParams,
  TabSeenShopOption,
  TabSeenSort,
} from '@/composables/useTabSeen'
import type { PriceMonitorProduct } from '~/composables/usePriceMonitor'

definePageMeta({ title: 'Tab 监控任务', keepalive: true })

const router = useRouter()
const { tasks, isLoading, error, busyId, statusFilter, accountFilter, searchQuery, accountOptions, filteredTasks, statusCounts, fetchTasks, remove, stop, restart,
  selectionMode, selectedCount, completedInView, allCompletedSelected, isBulkRemoving,
  isSelected, toggleSelect, toggleSelectAllCompleted, exitSelection, removeSelected,
  stopAllRunning, restartAllStopped,
  runningInView, stoppedInView, terminalInView,
  isBulkStopping, isBulkRestarting, isBulkRestartingStopped,
  egressFilter, egressOptions, egressFilterEnabled, resetFilters } =
  useTaskList(taskEndpoint('tab'), { withEgressFilter: true, defaultEgress: 'all' })
const { fetchSeenProducts } = useTabSeen()
const { isMobileViewport, openYishouProduct } = useYishouApp()
const { danger: confirmDelete, warning: confirmRestart, confirm } = useConfirmDialog()
const toast = useToast()
const { addingNo, addToCollection } = useCollectionAdd()
const { removingNo, removeFromCollection } = useCollectionRemove()

/** 已收藏判断：用抓取时落盘的 collect_id，老记录没有该字段就按未收藏展示 */
const isSeenCollected = (item: TabSeenProductItem): boolean => isCollectedId(item.collectId)

/** 星标忙碌态：加/删共用，避免同一商品两个请求打架 */
const seenCollectionBusy = (item: TabSeenProductItem): boolean =>
  Boolean(item.productNo) && (addingNo.value === item.productNo || removingNo.value === item.productNo)

const showAddDialog = ref(false)

/** 卡片上的已记录商品数（来自统一 stats，不再读任务原始字段） */
const seenCountOf = (task: TaskSummary): number => {
  const stat = task.stats.find(item => item.key === 'seen')
  return Number(stat?.value ?? 0) || 0
}

/* ---------------- 手动全量抓取 ---------------- */

/**
 * 正在等待结果的任务 id
 *
 * 按钮点击后要一直转到抓取结束：请求本身只排队，真正的抓取在服务端循环里跑，
 * 所以这里靠轮询 status 拿 scan 状态，而不是等 POST 返回。
 */
const scanBusyId = ref('')

/** 卡片按钮是否处于「抓取中」：本地刚触发，或服务端状态还在 pending / running */
const isScanning = (task: TaskSummary): boolean =>
  scanBusyId.value === task.id ||
  task.scan?.status === 'pending' ||
  task.scan?.status === 'running'

/**
 * 轮询等待全量抓取结束
 *
 * 抓取页数取决于监控体量（几十页可能要几十秒），这里最多等 2 分钟；
 * 任务被删掉（连续 3 次查不到）或超时返回 null，由调用方给出「稍后刷新」的提示。
 */
const waitForScanResult = async (
  taskId: string,
  timeoutMs = 120_000
): Promise<TaskScanView | null> => {
  const deadline = Date.now() + timeoutMs
  let failures = 0

  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500))
    try {
      const response = await $fetch<ApiResponse<{ task: TaskSummary }>>('/api/tab-monitor/status', {
        query: { taskId },
      })
      if (!response.success || !response.data) {
        if (++failures >= 3) return null
        continue
      }
      failures = 0

      const scan = response.data.task.scan
      if (scan && (scan.status === 'done' || scan.status === 'failed')) return scan
    } catch {
      if (++failures >= 3) return null
    }
  }

  return null
}

/** 把抓取结果翻译成提示文案 */
const notifyScanResult = (result: TaskScanView | null) => {
  if (!result) {
    toast.warning('全量抓取仍在进行，稍后刷新查看结果')
    return
  }
  if (result.status === 'failed') {
    toast.error(`全量抓取失败：${result.error || '未知错误'}`)
    return
  }
  toast.success(`全量抓取完成：共 ${result.scanned ?? 0} 个商品，新记入 ${result.added ?? 0} 个`)
}

/** 手动触发一次全量抓取：排队 → 轮询结果 → 提示 → 刷新统计 */
const triggerFullScan = async (task: TaskSummary) => {
  if (scanBusyId.value || isScanning(task)) return

  scanBusyId.value = task.id
  try {
    const response = await $fetch<ApiResponse<{ task: TaskSummary; message: string }>>(
      '/api/tab-monitor/scan',
      { method: 'POST', body: { taskId: task.id } }
    )
    if (!response.success) {
      toast.error(response.error?.message || '触发全量抓取失败')
      return
    }

    toast.info('已开始全量抓取，完成后会提示结果')
    notifyScanResult(await waitForScanResult(task.id))
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '网络请求失败')
  } finally {
    scanBusyId.value = ''
    await fetchTasks()
  }
}

/**
 * 页面刷新 / 切回时接上仍在进行的抓取
 *
 * 抓取在服务端独立跑，用户中途刷新页面不会中断它；这里把按钮接回「抓取中」
 * 并继续等结果，避免用户以为任务卡住了又点一次。
 */
const resumeRunningScan = async () => {
  if (scanBusyId.value) return
  const running = tasks.value.find(
    task => task.scan?.status === 'pending' || task.scan?.status === 'running'
  )
  if (!running) return

  scanBusyId.value = running.id
  try {
    notifyScanResult(await waitForScanResult(running.id))
  } finally {
    scanBusyId.value = ''
    await fetchTasks()
  }
}

const handleCreated = async () => {
  showAddDialog.value = false
  await fetchTasks()
}

const handleDelete = async (task: TaskSummary) => {
  const confirmed = await confirmDelete('确定要删除此监控任务吗？删除后无法恢复。')
  if (confirmed) await remove(task)
}

const handleStop = async (task: TaskSummary) => {
  const confirmed = await confirmRestart('确定要停止此监控任务吗？任务会保留在列表中，可随时重新发起。', '停止任务')
  if (confirmed) await stop(task)
}

const handleRestart = async (task: TaskSummary) => {
  const confirmed = await confirmRestart('确定要重新发起此监控任务吗？将创建新的监控任务。')
  if (confirmed) await restart(task)
}

/** 批量删除：只处理已结束的任务，确认后一次请求删完 */
const handleBulkDelete = async () => {
  const confirmed = await confirmDelete(
    `确定删除所选的 ${selectedCount.value} 个任务吗？删除后无法恢复。`,
    '批量删除任务'
  )
  if (confirmed) await removeSelected()
}

/* ---------------- 累计商品弹窗 ---------------- */

const seenDialogOpen = ref(false)
const seenTaskId = ref('')
/** 累计商品排序方式：最近发现 / 折扣优先 / 价格升序 / 价格降序 */
const seenSort = ref<TabSeenSort>('recent')
/** 排序下拉选项 */
const sortOptions: Array<{ value: TabSeenSort; label: string }> = [
  { value: 'recent', label: '最近发现' },
  { value: 'discount', label: '折扣优先' },
  { value: 'priceAsc', label: '价格从低到高' },
  { value: 'priceDesc', label: '价格从高到低' },
]
/** 累计商品关键词搜索：商品名 / 货号 / 店铺，服务端过滤 */
const seenKeyword = ref('')
/** 搜索/筛选刷新的轻量状态：不清空列表、不卸载输入框，避免失焦 */
const seenRefreshing = ref(false)
/** 搜索防抖定时器 */
let seenSearchTimer: ReturnType<typeof setTimeout> | null = null

/* ---------------- 筛选：市场 / 店铺 / 店铺评分 / 店铺分类 ---------------- */

/** 筛选条件统一用 'all' 表示不筛选；分类未分类用 '__none__'，评分未评分用 'unrated' */
const SEEN_FILTER_ALL = 'all'
const SEEN_UNCATEGORIZED = '__none__'
const SEEN_UNRATED = 'unrated'

/** 筛选面板是否展开：默认收起，避免弹窗顶部被多行下拉占满 */
const seenFilterPanelOpen = ref(false)
/** 市场筛选 */
const seenMarket = ref(SEEN_FILTER_ALL)
/** 店铺筛选（supplyId） */
const seenShop = ref(SEEN_FILTER_ALL)
/** 店铺评分筛选（1-5 / unrated） */
const seenRating = ref(SEEN_FILTER_ALL)
/** 店铺分类筛选（分类名 / __none__） */
const seenCategory = ref(SEEN_FILTER_ALL)

/** 当前任务可选选项（由 seen 接口按全量可见商品返回） */
const seenMarkets = ref<string[]>([])
const seenShops = ref<TabSeenShopOption[]>([])
const seenCategories = ref<string[]>([])
const seenRatings = ref<number[]>([])
const seenHasUnrated = ref(false)
const seenHasUncategorized = ref(false)
/** 未做筛选的商品总数，供「全部」选项展示 */
const seenTotalAll = ref(0)
/** 市场下拉选项：全部（总数）+ 各市场 */
const marketOptions = computed(() => [
  { value: SEEN_FILTER_ALL, label: `全部（${seenTotalAll.value}）` },
  ...seenMarkets.value.map(m => ({ value: m, label: m })),
])
/** 店铺下拉选项：只列当前任务里出现过的店铺，名称优先取店铺表 */
const shopOptions = computed(() => [
  {
    value: SEEN_FILTER_ALL,
    label: seenShops.value.length ? `全部店铺（${seenShops.value.length}）` : '全部店铺',
  },
  ...seenShops.value.map(shop => ({ value: shop.supplyId, label: shop.name })),
])
/** 评分下拉选项：只列当前任务里出现过的评分，外加未评分 */
const ratingOptions = computed(() => [
  { value: SEEN_FILTER_ALL, label: '全部评分' },
  ...seenRatings.value.map(rating => ({ value: String(rating), label: `${rating} 星` })),
  ...(seenHasUnrated.value ? [{ value: SEEN_UNRATED, label: '未评分' }] : []),
])
/** 分类下拉选项：只列当前任务里出现过的分类，外加未分类 */
const categoryOptions = computed(() => [
  { value: SEEN_FILTER_ALL, label: '全部分类' },
  ...seenCategories.value.map(category => ({ value: category, label: category })),
  ...(seenHasUncategorized.value ? [{ value: SEEN_UNCATEGORIZED, label: '未分类' }] : []),
])

type SeenFilterKey = 'market' | 'shop' | 'rating' | 'category'

/** 已启用的筛选条件数量（筛选按钮角标） */
const activeSeenFilterCount = computed(
  () =>
    [seenMarket.value, seenShop.value, seenRating.value, seenCategory.value].filter(
      value => value !== SEEN_FILTER_ALL
    ).length
)
const hasActiveSeenFilters = computed(() => activeSeenFilterCount.value > 0)

/** 已选条件标签：面板收起时也能看到当前筛选，并可单个移除 */
const activeSeenFilterChips = computed<Array<{ key: SeenFilterKey; label: string }>>(() => {
  const chips: Array<{ key: SeenFilterKey; label: string }> = []
  if (seenMarket.value !== SEEN_FILTER_ALL) {
    chips.push({ key: 'market', label: `市场：${seenMarket.value}` })
  }
  if (seenShop.value !== SEEN_FILTER_ALL) {
    const shop = seenShops.value.find(item => item.supplyId === seenShop.value)
    chips.push({ key: 'shop', label: `店铺：${shop?.name || seenShop.value}` })
  }
  if (seenRating.value !== SEEN_FILTER_ALL) {
    const label = seenRating.value === SEEN_UNRATED ? '未评分' : `${seenRating.value} 星`
    chips.push({ key: 'rating', label: `评分：${label}` })
  }
  if (seenCategory.value !== SEEN_FILTER_ALL) {
    const label = seenCategory.value === SEEN_UNCATEGORIZED ? '未分类' : seenCategory.value
    chips.push({ key: 'category', label: `分类：${label}` })
  }
  return chips
})

const seenItems = ref<TabSeenProductItem[]>([])
const seenHasMore = ref(false)
const seenLoading = ref(false)
const seenLoadingMore = ref(false)
/** 列表滚动容器（滚动到底自动加载下一页） */
const seenListRef = ref<HTMLElement | null>(null)
/**
 * 弹窗列表离开时的滚动位置。
 * 从商品详情返回时页面被 keep-alive 恢复，Vue 会把页面 DOM 从隐藏容器移回，
 * 这个过程会把内部滚动容器的 scrollTop 重置为 0。故在滚动时实时记住位置，
 * 返回后用 onActivated 恢复。用普通变量而非 ref，避免无谓触发渲染。
 */
let rememberedSeenScrollTop = 0
/** 正在下单的商品 ID，避免重复点击 */
const orderingId = ref('')

/** 到货监控弹窗 */
const showStockMonitorDialog = ref(false)
const stockMonitorProduct = ref<PriceMonitorProduct | null>(null)

const SEEN_PAGE_SIZE = 50

/** 当前筛选 / 排序 / 搜索条件（分页与刷新共用同一份参数） */
const currentSeenQuery = (offset: number, limit = SEEN_PAGE_SIZE): TabSeenQueryParams => ({
  offset,
  limit,
  sort: seenSort.value,
  market: seenMarket.value,
  keyword: seenKeyword.value,
  shop: seenShop.value,
  rating: seenRating.value,
  category: seenCategory.value,
})

/** 把接口响应写回列表与筛选项 */
const applySeenResponse = (data: TabSeenListResponse) => {
  seenItems.value = data.items
  seenHasMore.value = data.hasMore
  seenMarkets.value = data.markets ?? []
  seenShops.value = data.shops ?? []
  seenCategories.value = data.categories ?? []
  seenRatings.value = data.ratings ?? []
  seenHasUnrated.value = data.hasUnrated ?? false
  seenHasUncategorized.value = data.hasUncategorized ?? false
  seenTotalAll.value = data.totalAll ?? data.total
}

// 打开累计商品：每次都从第一页重新拉，避免看到过期数据
const openSeenDialog = async (task: TaskSummary) => {
  seenDialogOpen.value = true
  seenTaskId.value = task.id
  seenItems.value = []
  seenHasMore.value = false
  seenLoading.value = true
  seenRefreshing.value = false
  // 每次打开都回到全部筛选、清空搜索，避免沿用上次关闭时的筛选造成困惑
  seenMarket.value = SEEN_FILTER_ALL
  seenShop.value = SEEN_FILTER_ALL
  seenRating.value = SEEN_FILTER_ALL
  seenCategory.value = SEEN_FILTER_ALL
  seenFilterPanelOpen.value = false
  seenKeyword.value = ''
  if (seenSearchTimer) clearTimeout(seenSearchTimer)
  seenMarkets.value = []
  seenShops.value = []
  seenCategories.value = []
  seenRatings.value = []
  seenHasUnrated.value = false
  seenHasUncategorized.value = false
  seenTotalAll.value = 0
  // 重新打开弹窗从顶部开始，清掉上一次可能残留的滚动位置
  rememberedSeenScrollTop = 0

  const data = await fetchSeenProducts(task.id, currentSeenQuery(0))
  if (data) applySeenResponse(data)
  seenLoading.value = false

  // 一页没填满容器时用户看不到滚动条，也就触发不了加载，主动补几页
  await fillSeenList()
}

/**
 * 从第一页重新拉当前筛选 / 排序 / 搜索下的商品。
 * 用 seenRefreshing 轻量状态而非 seenLoading：
 *   - 不把 seenItems 清空、不切到「加载中」整屏，列表和搜索框 DOM 保持稳定，
 *     输入焦点不丢（移动端键盘不会收起）、也不会整屏闪动；
 *   - 结果回来后整体替换 seenItems，滚动回到顶部。
 * seenLoading 只留给首次打开弹窗的全屏加载。
 */
const reloadSeenFromStart = async () => {
  if (!seenTaskId.value) return
  seenRefreshing.value = true
  try {
    const data = await fetchSeenProducts(seenTaskId.value, currentSeenQuery(0))
    if (data) applySeenResponse(data)
    // 换了结果集，滚动回到顶部（不清空列表，仅在有容器时归零）
    rememberedSeenScrollTop = 0
    if (seenListRef.value) seenListRef.value.scrollTop = 0
  } finally {
    seenRefreshing.value = false
  }
  await fillSeenList()
}

/** 切换排序（v-model 已更新 seenSort）：重置到第一页重新拉，排序在服务端全局做完再分页 */
const changeSeenSort = async () => {
  await reloadSeenFromStart()
}

/** 切换任一筛选条件：重置到第一页重新拉，筛选在服务端全局做完再分页 */
const changeSeenFilter = async () => {
  await reloadSeenFromStart()
}

/** 移除单个已选条件 */
const removeSeenFilter = async (key: SeenFilterKey) => {
  if (key === 'market') seenMarket.value = SEEN_FILTER_ALL
  else if (key === 'shop') seenShop.value = SEEN_FILTER_ALL
  else if (key === 'rating') seenRating.value = SEEN_FILTER_ALL
  else seenCategory.value = SEEN_FILTER_ALL
  await reloadSeenFromStart()
}

/** 清空筛选；includeKeyword=true 时连同搜索词一起清空（无结果页的「清空搜索与筛选」） */
const resetSeenFilters = async (includeKeyword = false) => {
  seenMarket.value = SEEN_FILTER_ALL
  seenShop.value = SEEN_FILTER_ALL
  seenRating.value = SEEN_FILTER_ALL
  seenCategory.value = SEEN_FILTER_ALL
  if (includeKeyword) {
    seenKeyword.value = ''
    if (seenSearchTimer) clearTimeout(seenSearchTimer)
  }
  await reloadSeenFromStart()
}

/**
 * 搜索输入（300ms 防抖）：关键词由服务端过滤，重置到第一页重新拉。
 * 用手动 handler 而非 watch，避免打开弹窗重置 seenKeyword 时误触发一次请求。
 */
const onSeenKeywordInput = (value: string) => {
  seenKeyword.value = value
  if (seenSearchTimer) clearTimeout(seenSearchTimer)
  seenSearchTimer = setTimeout(() => {
    void reloadSeenFromStart()
  }, 300)
}

const loadMoreSeen = async () => {
  if (seenLoadingMore.value || !seenHasMore.value) return

  seenLoadingMore.value = true
  try {
    const data = await fetchSeenProducts(
      seenTaskId.value,
      currentSeenQuery(seenItems.value.length)
    )
    if (data) {
      // 空页说明数据已经到底，避免滚动反复请求同一页
      if (data.items.length === 0) {
        seenHasMore.value = false
        return
      }

      seenItems.value = [...seenItems.value, ...data.items]
      seenHasMore.value = data.hasMore
    }
  } finally {
    seenLoadingMore.value = false
  }
}

const handleSeenScroll = (event: Event) => {
  const el = event.target as HTMLElement | null
  if (!el) return
  // 实时记住位置：进详情前最后一次 scroll 的值，返回时据此恢复
  rememberedSeenScrollTop = el.scrollTop
  if (seenLoadingMore.value || !seenHasMore.value) return

  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) {
    void loadMoreSeen()
  }
}

// 内容不足一屏时补页（最多补 3 次，避免接口异常时死循环）
const fillSeenList = async (depth = 0): Promise<void> => {
  if (depth >= 3) return

  await nextTick()
  const el = seenListRef.value
  if (!el || !seenHasMore.value) return

  if (el.scrollHeight <= el.clientHeight + 24) {
    await loadMoreSeen()
    await fillSeenList(depth + 1)
  }
}

/**
 * 从商品详情返回到 Tab 监控页时恢复弹窗列表滚动位置。
 * keep-alive 恢复页面会先把 DOM 从隐藏容器移回（此时内部滚动容器 scrollTop 已被浏览器归零），
 * 再触发 onActivated，所以恢复要放在这里而非 onDeactivated。
 * 注意：列表数据（seenItems / seenHasMore）由 keep-alive 保留，返回时不重新拉取，
 * 因此列表高度与离开时一致，设回 scrollTop 才能落在同一屏。
 */
let isFirstActivation = true
onActivated(() => {
  // keepalive 页面切回时补拉任务列表保持新鲜；首次挂载由 onMounted 负责，跳过以免重复。
  // 注意：累计商品弹窗列表（seenItems）由 keep-alive 保留，刻意不在这里重拉，
  // 否则列表高度变化会让下面的滚动位置恢复失效。
  if (isFirstActivation) {
    isFirstActivation = false
  } else {
    void fetchTasks().then(() => resumeRunningScan())
  }

  // 恢复累计商品弹窗的滚动位置（见上方说明）
  if (!seenDialogOpen.value || rememberedSeenScrollTop <= 0) return
  void nextTick(() => {
    const el = seenListRef.value
    if (el) el.scrollTop = rememberedSeenScrollTop
  })
})

// 折扣口径统一走 formatDiscount：现价 ÷ 原价 × 10，保留一位小数去 .0；无折扣返回空串
const seenDiscount = (item: TabSeenProductItem): string => formatDiscount(item.price, item.originalPrice)

// 图片悬浮提示：完整商品名 + 首次发现时间
const formatSeenTitle = (item: TabSeenProductItem): string => {
  const base = `${item.productName || formatSeenName(item)} · 首次发现 ${formatSeenTime(item.firstSeenAt)}`
  if (!seenDetailPath(item)) return base
  return `${base}（点击查看本站库存详情）`
}

// 系统内 SKU 详情页地址：一手外链已不可用，统一跳到本站详情页
// 按 goods_id 跳转，老快照只有 id 也能进详情
const seenDetailPath = (item: TabSeenProductItem): string =>
  item.productId ? `/stock/${encodeURIComponent(item.productId)}` : ''

const openSeenApp = (item: TabSeenProductItem) => {
  openYishouProduct(item.productId, item.productNo, () => {
    const fallback = seenDetailPath(item)
    if (fallback) void router.push(fallback)
  })
}

/** 卡片左上角星标：未收藏则加入、已收藏则移出，都针对当前账号 */
const handleSeenCollection = async (item: TabSeenProductItem) => {
  if (!item.productNo || seenCollectionBusy(item)) return
  if (isSeenCollected(item)) {
    if (item.collectId === 'collected') {
      toast.warning('请刷新页面后再取消收藏')
      return
    }
    const outcome = await removeFromCollection(item.productNo, item.productId, item.collectId)
    // 取消成功后写回条目：collectId 归零，星标熄灭
    if (outcome.ok) {
      item.collectId = '0'
    }
    return
  }
  const outcome = await addToCollection(item.productNo)
  // 收藏结果写回当前条目：拿到真实 collect_id 就用它，重复收藏时用占位值标记已收藏
  if (outcome.ok) {
    item.collectId = outcome.collectId ?? 'collected'
  }
}

/**
 * 点击商品：进本站库存详情。
 * 桌面端交给卡片的 <a> 在新窗口打开；手机端走 SPA 同窗口跳转，
 * 这样返回时列表页能被 Nuxt 的 keep-alive 缓存，状态保留不依赖 bfcache。
 */
const openSeenDetail = (event: MouseEvent, item: TabSeenProductItem) => {
  const path = seenDetailPath(item)
  if (!path) {
    event.preventDefault()
    return
  }
  // 按住 Ctrl / Cmd / Shift 点击仍按浏览器默认在新标签打开；普通点击在当前页跳转，
  // 这样详情页的「返回」能回到 Tab 监控页（keep-alive 同时保留弹窗与滚动位置）。
  // 旧逻辑在新标签打开详情，新标签没有上一页，点返回会落到空白页。
  if (event.metaKey || event.ctrlKey || event.shiftKey) return

  event.preventDefault()
  void router.push(path)
}

// 卡片名称：优先用接口算好的「不带店铺名」短名，老数据兜底去掉【店铺名】前缀
const formatSeenName = (item: TabSeenProductItem): string =>
  item.displayName ||
  item.shortName ||
  item.productName?.replace(/^\s*【[^】]*】\s*/, '').trim() ||
  `商品 ${item.productId}`

/* ---------------- 卡片快捷操作：到货监控 / 一键下单 ---------------- */

/** Tab 商品条目 → 监控弹窗需要的商品信息 */
const toMonitorProduct = (item: TabSeenProductItem): PriceMonitorProduct => ({
  productId: item.productId,
  productName: item.productName,
  productImage: item.productImage,
  productNo: item.productNo,
})

/** 到货监控：无货商品正是它的主要场景 */
const openSeenStockMonitor = (item: TabSeenProductItem) => {
  stockMonitorProduct.value = toMonitorProduct(item)
  showStockMonitorDialog.value = true
}

/**
 * 一键下单：按规格库存循环分配（最多 5 件），建单后到一手 App 付款
 *
 * 列表里的库存是抓取时的快照（甚至没有库存字段），不能作为下单依据。
 * 因此先按商品 ID 拉一次详情接口：停售 / 下架 / 全规格无货直接提示，
 * 确认有货才弹确认框，避免用户点了确认才被服务端拒绝。
 */
const orderSeenItem = async (item: TabSeenProductItem) => {
  if (!item.productNo) {
    toast.warning('缺少货号，无法下单')
    return
  }
  if (orderingId.value) return

  orderingId.value = item.productId
  try {
    let sku: ProductSkuResult
    try {
      const stockResponse = await $fetch<ApiResponse<ProductSkuResult>>(
        `/api/stock/skus/${item.productId}`
      )
      if (!stockResponse.success || !stockResponse.data) {
        toast.error(stockResponse.error?.message || '库存查询失败，请稍后重试')
        return
      }
      sku = stockResponse.data
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '库存查询失败，请稍后重试')
      return
    }

    // 商品级状态：停售 / 下架 / 缺货，即便个别规格还有库存也不允许下单
    if (!sku.inStock) {
      toast.warning(`${sku.stockMessage || '商品当前不可下单'}，暂不可下单`)
      return
    }
    if (sku.inStockSkuCount <= 0) {
      toast.warning('当前没有有货的规格，无法下单')
      return
    }

    const confirmed = await confirm({
      title: '确认下单',
      message: `将为「${formatSeenName(item)}」所有有货规格各下 1 件（最多 5 件，当前 ${sku.inStockSkuCount} 个规格有货）。下单会立即锁定库存，需到一手 App 内完成付款。`,
      type: 'warning',
      confirmText: '确认下单',
      cancelText: '取消',
    })
    if (!confirmed) return

    const response = await $fetch<
      ApiResponse<AutoOrderResult & { renewAction?: 'created' | 'extended' | 'skipped' }>
    >('/api/order/manual', {
      method: 'POST',
      body: { goodsId: item.productId, goodsNo: item.productNo },
    })

    if (response.success && response.data) {
      const order = response.data
      if (order.success) {
        const amountText =
          typeof order.orderAmount === 'number' ? `，应付 ¥${order.orderAmount.toFixed(2)}` : ''
        toast.success(
          `已创建订单 ${order.orderSn ?? ''}（${order.num ?? 0} 件${amountText}），请到一手 App 付款`
        )
      } else {
        toast.error(order.message || '下单失败')
      }
    } else {
      toast.error(response.error?.message || '下单失败')
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '网络请求失败')
  } finally {
    orderingId.value = ''
  }
}

const formatSeenPrice = (price: number): string => (price > 0 ? price.toFixed(2) : '-')

const pad2 = (value: number) => String(value).padStart(2, '0')

const formatSeenTime = (iso: string): string => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '-'
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

const formatSeenClock = (iso: string): string => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '-'
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** 批量停止：只处理当前筛选结果里的运行中任务 */
const handleStopAll = async () => {
  const count = runningInView.value.length
  if (count === 0) return
  const confirmed = await confirmRestart(
    `确定停止当前筛选结果里的 ${count} 个运行中任务吗？任务会保留在列表中，可随时重新启动。`,
    '停止运行中任务'
  )
  if (confirmed) await stopAllRunning()
}

/** 批量重新启动：只处理当前筛选结果里的已停止任务 */
const handleRestartStoppedAll = async () => {
  const count = stoppedInView.value.length
  if (count === 0) return
  const confirmed = await confirmRestart(
    `确定重新启动当前筛选结果里的 ${count} 个已停止任务吗？任务会按当前激活账号重新开始，监控进度与记录会重置。`,
    '重新启动已停止任务'
  )
  if (confirmed) await restartAllStopped()
}

onMounted(async () => {
  await fetchTasks()
  // 服务端可能还有上一轮没抓完的全量抓取，接上它的进度
  void resumeRunningScan()
})
</script>

<style scoped>
/*
 * 累计商品列表：卡片左右边缘与上方标题行对齐，滚动条落在右侧空白且不压图片。
 * 用负 margin 把容器向两侧各撑 0.5rem，再用等额 padding 把内容拉回原位——
 * 净效果是卡片与标题同宽对齐，同时右侧留出一条滚动条槽（悬浮滚动条 iOS/macOS
 * 默认盖在最右列图片上，这条槽让它落在空白处）。不用 both-edges，否则左侧会
 * 白白多留一条滚动条宽、把内容挤窄，看着比标题缩一圈。
 * overflow 容器上的负 margin 只扩展可滚动区、不改变 padding box 的定位基准。
 */
.seen-list-scroll {
  scrollbar-gutter: stable;
  margin-left: -0.5rem;
  margin-right: -0.5rem;
  padding-left: 0.5rem;
  padding-right: 0.5rem;
}
</style>
