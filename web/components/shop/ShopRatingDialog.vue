<template>
  <UiDialog
    :open="open"
    title="店铺评分"
    size="sm"
    @update:open="emit('update:open', $event)"
  >
    <div v-if="shop?.supplyId" class="space-y-4">
      <!-- 店铺信息 -->
      <div class="flex items-center gap-3 rounded-lg bg-gray-50 p-3">
        <img
          v-if="shop.image"
          :src="shop.image"
          alt="店铺图标"
          class="w-12 h-12 rounded-lg object-cover border border-gray-200 flex-shrink-0"
        >
        <div class="min-w-0">
          <p class="text-sm font-medium text-gray-900 truncate">
            {{ shop.name || '该店铺' }}
          </p>
          <p v-if="shop.market" class="text-xs text-gray-500">
            {{ shop.market }}
          </p>
        </div>
      </div>

      <!-- 星级选择：完全由 draft 驱动，不用 hover 预览（触屏 mouseleave 不触发会卡住） -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-2">星级</label>
        <div class="flex items-center gap-1">
          <button
            v-for="n in 5"
            :key="n"
            type="button"
            class="p-1 rounded transition-transform active:scale-110 focus:outline-none focus:ring-2 focus:ring-blue-500"
            :aria-label="`${n} 星`"
            :aria-pressed="draft === n"
            @click="draft = n"
          >
            <svg
              class="w-9 h-9 transition-colors"
              :class="n <= draft ? 'text-amber-400' : 'text-gray-200'"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
            </svg>
          </button>
          <span class="ml-2 text-sm font-medium text-gray-600">
            {{ ratingMeta(draft) }}
          </span>
        </div>
        <p
          v-if="draft === 1"
          class="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs leading-5 text-red-700"
        >
          评 1 星会拉黑该店铺：之后该店铺的商品不再被抓取，也不会出现在 Tab 监控的累计记录里。
        </p>
      </div>

      <!-- 店铺分类：手动选择，与店铺列表编辑共用一份 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-2">店铺分类</label>
        <UiSelect
          v-model="categoryDraft"
          :options="SHOP_CATEGORY_SELECT_OPTIONS"
          placeholder="选择店铺分类（可选）"
          aria-label="店铺分类"
        />
      </div>

      <!-- 备注：与店铺评分列表里的备注共用一份 -->
      <div>
        <label class="block text-sm font-medium text-gray-700 mb-2">备注</label>
        <UiTextarea
          v-model="noteDraft"
          :rows="3"
          :max-length="2000"
          placeholder="记录档口特点、拿货体验等（可选）"
        />
      </div>

      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
    </div>

    <template #footer>
      <div class="flex justify-end gap-3">
        <UiButton variant="outline" :disabled="saving" @click="emit('update:open', false)">
          取消
        </UiButton>
        <UiButton :loading="saving" @click="handleSave">
          保存评分
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
/** 店铺评分弹窗：按 supplyId upsert，评 1 星即拉黑（与商品详情页同一套口径） */
import { SHOP_CATEGORY_SELECT_OPTIONS } from '@/utils/shopCategories'

interface ShopRatingTarget {
  supplyId: string
  name?: string
  market?: string
  image?: string
}

const props = withDefaults(
  defineProps<{
    open: boolean
    shop?: ShopRatingTarget | null
    /** 已保存的评分，0 = 未评分 */
    rating?: number
    /** 已保存的备注，打开时回显 */
    note?: string
    /** 已保存的分类，打开时回显 */
    category?: string
  }>(),
  { shop: null, rating: 0, note: '', category: '' }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  /** 保存成功，带回新评分、新备注与新分类 */
  saved: [rating: number, note: string, category: string]
}>()

const toast = useToast()
const draft = ref(0)
const noteDraft = ref('')
const categoryDraft = ref('')
const error = ref('')
const saving = ref(false)

const ratingMeta = (value: number): string =>
  ({ 1: '1 星 · 拉黑', 2: '2 星 · 谨慎下单', 3: '3 星 · 一般', 4: '4 星 · 值得回购', 5: '5 星 · 强烈推荐' })[
    value
  ] ?? '选择星级'

// 每次打开回显已保存评分；没评过分保持未选（0），避免默认 5 星被误存
watch(
  () => props.open,
  open => {
    if (!open) return
    draft.value = props.rating || 0
    noteDraft.value = props.note || ''
    categoryDraft.value = props.category || ''
    error.value = ''
  }
)

const handleSave = async () => {
  const shop = props.shop
  if (!shop?.supplyId || saving.value) return

  if (draft.value < 1 || draft.value > 5) {
    error.value = '请先选择星级'
    return
  }

  saving.value = true
  error.value = ''
  try {
    const response = await $fetch<{ success: boolean; error?: { message?: string } }>(
      '/api/shops/rate',
      {
        method: 'POST',
        body: {
          supplyId: shop.supplyId,
          name: shop.name || '',
          marketName: shop.market || '',
          image: shop.image || '',
          rating: draft.value,
          note: noteDraft.value.trim(),
          category: categoryDraft.value,
        },
      }
    )
    if (!response.success) {
      error.value = response.error?.message || '评分保存失败'
      return
    }

    emit('saved', draft.value, noteDraft.value.trim(), categoryDraft.value)
    emit('update:open', false)
    toast.success(draft.value === 1 ? '已标记 1 星，该店铺商品将不再抓取' : '评分已保存')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '网络请求失败'
  } finally {
    saving.value = false
  }
}
</script>
