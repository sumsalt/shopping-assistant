<template>
  <UiDialog :open="open" title="新增 Tab 监控" size="lg" @update:open="emit('update:open', $event)">
    <form id="tabMonitorForm" @submit.prevent="handleSubmit">
      <div class="space-y-5">
        <!-- 监控来源：Tab 商品 / 优惠券 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">监控类型</label>
          <div class="grid grid-cols-2 gap-3">
            <label
              v-for="option in SOURCES"
              :key="option.value"
              class="flex items-center gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors"
              :class="form.source === option.value ? 'border-blue-500 bg-blue-50/60' : 'border-gray-200 hover:border-gray-300'"
            >
              <input
                v-model="form.source"
                type="radio"
                :value="option.value"
                class="w-4 h-4 text-blue-600 border-gray-300 focus:ring-blue-500"
              />
              <span class="text-sm font-medium text-gray-900">{{ option.label }}</span>
            </label>
          </div>
        </div>

        <!-- 快速选择：Tab 用常用 Tab 列表，优惠券用券列表 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">快速选择</label>
          <UiSelect
            v-model="selectedOption"
            :options="currentOptions"
            placeholder="-- 请选择 --"
            @change="handleSelectFromDropdown"
          />
        </div>

        <!-- ID 和名称 -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">
              {{ form.source === 'coupon' ? '优惠券 ID' : 'Tab ID' }} <span class="text-red-500">*</span>
            </label>
            <input
              v-model="form.tabId"
              type="text"
              :placeholder="form.source === 'coupon' ? '例如：281914' : '请输入 Tab ID'"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
              required
            />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">
              {{ form.source === 'coupon' ? '优惠券名称' : 'Tab 名称' }} <span class="text-red-500">*</span>
            </label>
            <input
              v-model="form.tabName"
              type="text"
              :placeholder="form.source === 'coupon' ? '例如：夏季上新券' : '例如：羽绒服专区'"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
              required
            />
          </div>
        </div>

        <!-- 优惠券匿名提示 -->
        <div
          v-if="form.source === 'coupon'"
          class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800"
        >
          未配置账户时也能监控优惠券上新（商品名 / 图片 / 店铺正常），但价格显示为「登录可见」、部分券商品不可见；配置账户后可获取真实拿货价。
        </div>

        <!-- 检测间隔、监控时长 -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">检测间隔（秒）</label>
            <input
              v-model.number="form.interval"
              type="number"
              min="10"
              placeholder="默认 60 秒"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
            />
            <p class="mt-1 text-xs text-gray-500">建议 60 秒以上，避免频繁请求</p>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">监控时长（秒）</label>
            <input
              v-model.number="form.duration"
              type="number"
              min="0"
              placeholder="默认 604800 秒（7 天）"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
            />
            <p class="mt-1 text-xs text-gray-500">
              0 表示无限监控
              <span v-if="form.duration > 0" class="text-gray-400">· 约 {{ formatDuration(form.duration) }}</span>
            </p>
          </div>
        </div>

        <!-- 监控模式 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">监控模式</label>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              v-for="option in MODES"
              :key="option.value"
              class="flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors"
              :class="form.mode === option.value ? 'border-blue-500 bg-blue-50/60' : 'border-gray-200 hover:border-gray-300'"
            >
              <input
                v-model="form.mode"
                type="radio"
                :value="option.value"
                class="mt-0.5 w-4 h-4 text-blue-600 border-gray-300 focus:ring-blue-500"
              />
              <span>
                <span class="block text-sm font-medium text-gray-900">{{ option.label }}</span>
                <span class="block mt-1 text-xs text-gray-500 leading-relaxed">{{ option.desc }}</span>
              </span>
            </label>
          </div>
          <p class="mt-2 text-xs text-gray-500">
            每轮先只查第一页；第一页出现新商品时，自动翻页抓取全部商品；没有新商品的轮次只看第一页。
          </p>
        </div>

        <!-- 每日重建时间：可配置一个或多个时刻，到点清空已记录商品并全量重建 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">每日重建时间</label>
          <div class="space-y-2">
            <div
              v-for="(time, index) in form.dailyResetTimes"
              :key="index"
              class="flex items-center gap-2"
            >
              <input
                v-model="form.dailyResetTimes[index]"
                type="time"
                class="w-32 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
              />
              <button
                type="button"
                class="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                :disabled="form.dailyResetTimes.length <= 1"
                title="删除该时间"
                @click="removeResetTime(index)"
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
          <button
            type="button"
            class="mt-2 inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 disabled:opacity-40 disabled:cursor-not-allowed"
            :disabled="form.dailyResetTimes.length >= 10"
            @click="addResetTime"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
            </svg>
            添加时间
          </button>
          <p class="mt-1 text-xs text-gray-500">
            任务跨天运行时，每天到这些时刻会清空已记录商品并重新抓取一次，以当时的在售商品作为新一轮的起点。可配置一个或多个。
          </p>
        </div>

        <!-- 价格排序方式（优惠券接口枚举与 Tab 不同，不展示，提交时固定 sort=0） -->
        <div v-if="form.source !== 'coupon'">
          <label class="block text-sm font-medium text-gray-700 mb-1.5">价格排序方式</label>
          <UiSelect v-model="form.sort" :options="SORT_OPTIONS" />
          <p class="mt-1 text-xs text-gray-500">只影响抓取到的商品顺序，不改变监控范围</p>
        </div>

        <!-- 触发阈值 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">
            {{ form.mode === 'accumulate' ? '累计新增多少件商品后提醒' : '每轮变化多少件商品后提醒' }}
          </label>
          <input
            v-model.number="form.minChangeCount"
            type="number"
            min="1"
            placeholder="默认 2"
            class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
          />
          <p class="mt-1 text-xs text-gray-500">
            <template v-if="form.mode === 'accumulate'">
              任务内按商品去重累计，凑够这个数量才发一次邮件；同一商品反复上下架只记一次。
            </template>
            <template v-else>
              每轮与上一轮对比，新增和下架商品合计达到这个数量就发一次邮件；反复上下架会反复提醒。
            </template>
          </p>
        </div>

      </div>
    </form>

    <template #footer>
      <div class="flex items-center justify-end gap-3">
        <UiButton type="button" variant="outline" @click="emit('update:open', false)">取消</UiButton>
        <UiButton type="submit" form="tabMonitorForm" :loading="isCreating" :disabled="isCreating">
          创建监控
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import { formatDuration } from '@/utils/taskFormat'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  created: []
}>()

/** 常用 Tab 的快捷选项；也允许直接手填 ID */
const TAB_OPTIONS = [
  { id: '146453', name: '2000-1100-羽绒服' },
  { id: '133353', name: '2000-1100-外套' },
  { id: '33713', name: '3折-19元封顶' },
  { id: '78820', name: '3折-39元封顶' },
  { id: '78821', name: '3折-79元封顶' },
  { id: '78822', name: '3折-更多超值' },
  { id: '33478', name: '5折-19元封顶' },
  { id: '78823', name: '5折-39元封顶' },
  { id: '78824', name: '5折-79元封顶' },
  { id: '78825', name: '5折-更多超值' },
  { id: '91342', name: '800-400-上装预告' },
  { id: '91343', name: '800-400-下装预告' },
  { id: '91344', name: '800-400-裙装预告' },
  { id: '91345', name: '800-400-其他预告' },
  { id: '91613', name: '周三秒杀' },
]

/** 常用优惠券快捷选项；也允许直接手填 ID */
const COUPON_OPTIONS = [
  { id: '281914', name: '800-400' },
]

const SOURCES = [
  {
    value: 'tab' as const,
    label: 'Tab 商品',
  },
  {
    value: 'coupon' as const,
    label: '优惠券',
  },
]

const MODES = [
  {
    value: 'accumulate' as const,
    label: '累计新商品',
    desc: '记住任务内出现过的所有商品，累计够数量才提醒一次；反复上下架不重复提醒。',
  },
  {
    value: 'diff' as const,
    label: '逐轮对比',
    desc: '第一页出现新商品时翻页抓全部，和上一轮全量对比，新增 + 下架达到数量就提醒。',
  },
]

const defaultForm = () => ({
  source: 'tab' as 'tab' | 'coupon',
  tabId: '',
  tabName: '',
  interval: 60,
  duration: 604800,
  sort: 1,
  mode: 'accumulate' as 'accumulate' | 'diff',
  minChangeCount: 2,
  dailyResetTimes: ['04:00', '16:40'] as string[],
})

const tabOptions = TAB_OPTIONS.map(tab => ({
  value: tab.id,
  label: `${tab.name} (ID: ${tab.id})`,
}))
const couponOptions = COUPON_OPTIONS.map(coupon => ({
  value: coupon.id,
  label: `${coupon.name} (ID: ${coupon.id})`,
}))

/** 价格排序方式 */
const SORT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: '默认排序' },
  { value: 3, label: '从高到低' },
  { value: 4, label: '从低到高' },
]

const form = ref(defaultForm())
const selectedOption = ref('')

const { createTabMonitorTask, isLoading: isCreating } = useTabMonitor()

// 快速选择选项随监控类型切换
const currentOptions = computed(() =>
  form.value.source === 'coupon' ? couponOptions : tabOptions
)

const handleSelectFromDropdown = () => {
  const list = form.value.source === 'coupon' ? COUPON_OPTIONS : TAB_OPTIONS
  const selected = list.find(item => item.id === selectedOption.value)
  if (!selected) return
  form.value.tabId = selected.id
  form.value.tabName = selected.name
}

/** 添加一个重建时刻（默认 00:00，最多 10 个） */
const addResetTime = () => {
  if (form.value.dailyResetTimes.length >= 10) return
  form.value.dailyResetTimes.push('00:00')
}

/** 删除一个重建时刻，至少保留一个 */
const removeResetTime = (index: number) => {
  if (form.value.dailyResetTimes.length <= 1) return
  form.value.dailyResetTimes.splice(index, 1)
}

const handleSubmit = async () => {
  if (!form.value.tabId.trim() || !form.value.tabName.trim()) return

  const isCoupon = form.value.source === 'coupon'
  // 重建时刻：去空、去重、排序后提交（服务端也会再校验一层）
  const resetTimes = Array.from(
    new Set(form.value.dailyResetTimes.map(t => String(t).trim()).filter(t => /^\d{1,2}:\d{2}$/.test(t)))
  ).sort()
  const taskId = await createTabMonitorTask({
    ...form.value,
    dailyResetTimes: resetTimes.length > 0 ? resetTimes : ['04:00', '16:40'],
    // coupon 模式下 tabId 即券 ID，同时透传 couponId；排序按抓包默认 0
    ...(isCoupon
      ? { couponId: form.value.tabId.trim(), sort: 0 }
      : {}),
  })
  if (!taskId) return

  form.value = defaultForm()
  selectedOption.value = ''
  emit('created')
}

// 切换监控类型时清空 ID/名称与快捷选择，避免 Tab 与券参数互相残留
watch(
  () => form.value.source,
  () => {
    form.value.tabId = ''
    form.value.tabName = ''
    form.value.sort = form.value.source === 'coupon' ? 0 : 1
    selectedOption.value = ''
  }
)

// 每次打开都回到干净状态，避免上次的残留参数
watch(
  () => props.open,
  open => {
    if (open) {
      form.value = defaultForm()
      selectedOption.value = ''
    }
  }
)
</script>
