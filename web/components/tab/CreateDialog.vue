<template>
  <UiDialog :open="open" title="新增 Tab 监控" size="lg" @update:open="emit('update:open', $event)">
    <form id="tabMonitorForm" @submit.prevent="handleSubmit">
      <div class="space-y-5">
        <!-- 监控来源：Tab 商品 / 优惠券 / 专题商品 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">监控类型</label>
          <div class="grid grid-cols-3 gap-3">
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

        <!-- 活动模板：优惠券档位 / 分类 Tab 列表都从活动页实时拉取（专题直接填专题 ID） -->
        <div v-if="form.source !== 'special'">
          <label class="block text-sm font-medium text-gray-700 mb-1.5">
            {{ form.source === 'coupon' ? '优惠券活动' : '活动模板' }}
          </label>
          <UiSelect
            v-if="form.source === 'coupon'"
            v-model="couponTemplateId"
            :options="couponTemplateOptions"
            @change="handleCouponTemplateChange"
          />
          <UiSelect
            v-else
            v-model="tabTemplateId"
            :options="tabTemplateOptions"
            @change="handleTabTemplateChange"
          />
          <p class="mt-1.5 text-xs text-gray-500">
            {{
              form.source === 'coupon'
                ? '不同活动对应不同模板，选定后从该活动页实时拉取当天可领的券档位'
                : '不同活动对应不同模板，选定后从该活动页实时拉取分类 Tab 列表'
            }}
          </p>
        </div>

        <!-- 快速选择：优惠券用实时券列表，Tab 用模板 tabList + 常用 Tab，专题用常用专题 -->
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <label class="block text-sm font-medium text-gray-700">
              {{ form.source === 'coupon' ? '选择优惠券' : form.source === 'special' ? '选择专题' : '选择 Tab' }}
            </label>
            <button
              v-if="form.source !== 'special'"
              type="button"
              class="inline-flex items-center gap-1 text-xs text-blue-600 transition-colors hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="optionsLoading"
              @click="handleRefreshOptions"
            >
              <svg
                class="w-3.5 h-3.5"
                :class="optionsLoading ? 'animate-spin' : ''"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              {{ optionsLoading ? '拉取中…' : '刷新' }}
            </button>
          </div>

          <UiSelect
            v-if="form.source === 'coupon'"
            v-model="selectedOption"
            :options="couponOptions"
            :placeholder="couponLoading ? '正在拉取券列表…' : '-- 请选择优惠券 --'"
            :disabled="couponLoading || couponOptions.length === 0"
            @change="handleSelectFromDropdown"
          />
          <UiSelect
            v-else-if="form.source === 'special'"
            v-model="selectedOption"
            :options="specialOptions"
            placeholder="-- 请选择专题 --"
            @change="handleSelectFromDropdown"
          />
          <UiSelect
            v-else
            v-model="selectedOption"
            :options="tabOptions"
            :placeholder="tabLoading ? '正在拉取 Tab 列表…' : '-- 请选择 --'"
            :disabled="tabLoading || tabOptions.length === 0"
            @change="handleSelectFromDropdown"
          />

          <template v-if="form.source === 'coupon'">
            <p v-if="couponError" class="mt-1.5 text-xs text-amber-600">{{ couponError }}</p>
            <p v-else-if="selectedCoupon" class="mt-1.5 text-xs text-gray-500">
              <span v-if="selectedCouponState" class="font-medium text-gray-700">{{ selectedCouponState }}</span>
              <template v-if="selectedCouponState"> · </template>
              券 ID {{ selectedCoupon.couponId }}
              <template v-if="selectedCouponWindow"> · {{ selectedCouponWindow }}</template>
              <template v-if="selectedCouponPicked"> · {{ selectedCouponPicked }}</template>
            </p>
            <p v-else class="mt-1.5 text-xs text-gray-500">
              券 ID 每天随活动变化，这里从一手活动页实时拉取；拉不到时可在下方手动填写。
            </p>
            <p v-if="outsideCouponWindow" class="mt-1 text-xs leading-relaxed text-amber-600">
              {{ outsideCouponHint }}
            </p>
          </template>
          <template v-else-if="form.source === 'special'">
            <p class="mt-1.5 text-xs text-gray-500">
              选定专题后自动填充专题 ID 和名称，也可在下方手动填写。
            </p>
          </template>
          <template v-else>
            <p v-if="tabError" class="mt-1.5 text-xs text-amber-600">{{ tabError }}</p>
            <p v-else-if="selectedTemplateTab" class="mt-1.5 text-xs text-gray-500">
              活动模板 {{ tabTemplateId }} · {{ selectedTemplateTab.name }}（Tab ID {{ selectedTemplateTab.id }}）
            </p>
            <p v-else class="mt-1.5 text-xs text-gray-500">
              选定活动模板后从这里实时拉取分类 Tab；也可在下方手动填写 Tab ID。
            </p>
          </template>
        </div>

        <!-- ID 和名称 -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">
              {{ idLabel }} <span class="text-red-500">*</span>
            </label>
            <input
              v-model="form.tabId"
              type="text"
              :placeholder="idPlaceholder"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
              required
            />
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">
              {{ nameLabel }} <span class="text-red-500">*</span>
            </label>
            <input
              v-model="form.tabName"
              type="text"
              :placeholder="namePlaceholder"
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

        <!-- 检测间隔、监控时长、全量抓取周期 -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">检测间隔（秒）</label>
            <input
              v-model.number="form.interval"
              type="number"
              min="1"
              :placeholder="`默认 ${defaultInterval} 秒`"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
            />
            <p class="mt-1 text-xs text-gray-500">
              <template v-if="form.source === 'special'">
                专题监控默认 {{ DEFAULT_TAB_INTERVAL_SECONDS }} 秒，最低 1 秒
              </template>
              <template v-else>
                3 折模板默认 {{ DEFAULT_TAB_THREE_OFF_INTERVAL_SECONDS }} 秒，其他模板默认
                {{ DEFAULT_TAB_INTERVAL_SECONDS }} 秒，最低 1 秒
              </template>
            </p>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">监控时长</label>
            <UiSelect v-model="form.duration" :options="TASK_DURATION_OPTIONS" />
            <p class="mt-1 text-xs text-gray-500">到时间自动结束任务</p>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1.5">全量抓取周期（次首页）</label>
            <input
              v-model.number="form.fullScanEvery"
              type="number"
              min="1"
              :placeholder="`默认 ${DEFAULT_TAB_FULL_SCAN_EVERY} 次`"
              class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
            />
            <p class="mt-1 text-xs text-gray-500">
              默认 {{ DEFAULT_TAB_FULL_SCAN_EVERY }} 次；每抓取 N 次首页后翻页全量抓取一次
            </p>
          </div>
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

        <!-- 排序方式（优惠券接口枚举与 Tab 不同，不展示，提交时固定 sort=0；专题用专题接口枚举） -->
        <div v-if="form.source !== 'coupon'">
          <label class="block text-sm font-medium text-gray-700 mb-1.5">排序方式</label>
          <UiSelect
            v-model="form.sort"
            :options="form.source === 'special' ? SPECIAL_SORT_OPTIONS : SORT_OPTIONS"
          />
          <p class="mt-1 text-xs text-gray-500">
            {{
              form.source === 'special'
                ? '专题接口支持综合 / 销量 / 批发价 / 上新排序，只影响抓取顺序，不改变监控范围'
                : '只影响抓取到的商品顺序，不改变监控范围；选「全部」时不传排序参数'
            }}
          </p>
        </div>

        <!-- 折扣自动下单 -->
        <div class="rounded-lg border border-gray-200 p-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <label class="block text-sm font-medium text-gray-700">折扣自动下单</label>
              <p class="mt-0.5 text-xs leading-relaxed text-gray-500">
                折扣 ≤ 设定值（拿货价 ÷ 原价 × 10）的商品自动下单；每翻一页，满足条件的商品合并成一单，每个商品固定买 5 件。
              </p>
            </div>
            <UiSwitch v-model="form.autoOrderEnabled" />
          </div>
          <div v-if="form.autoOrderEnabled" class="mt-3">
            <label class="block text-sm font-medium text-gray-700 mb-1.5">触发折扣（折）</label>
            <input
              v-model.number="form.autoOrderDiscount"
              type="number"
              min="0.1"
              max="10"
              step="0.1"
              placeholder="默认 1.1 折"
              class="w-full sm:w-40 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
            />
            <p class="mt-1 text-xs leading-relaxed text-gray-500">
              默认 1.1 折；同一商品在任务内只下一次单。初始化、每日重建基线和手动全量抓取不会下单。
            </p>
          </div>
        </div>

        <!-- 触发阈值 -->
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1.5">
            累计新增多少件商品后提醒
          </label>
          <input
            v-model.number="form.minChangeCount"
            type="number"
            min="1"
            placeholder="默认 2"
            class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
          />
          <p class="mt-1 text-xs text-gray-500">
            任务内按商品去重累计，凑够这个数量才发一次邮件；同一商品反复上下架只记一次。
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
import {
  DEFAULT_TAB_FULL_SCAN_EVERY,
  DEFAULT_TAB_INTERVAL_SECONDS,
  DEFAULT_TAB_THREE_OFF_INTERVAL_SECONDS,
  SPECIAL_SORT,
  TAB_SORT,
  defaultTabIntervalFor,
} from '@core/contract'
import { DEFAULT_DURATION_BY_KIND, TASK_DURATION_OPTIONS } from '@/utils/selectOptions'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  created: []
}>()

/** 常用 Tab 的快捷选项；也允许直接手填 ID */
const TAB_OPTIONS = [
  // 2000-1100（模板 125386）、800-400（模板 120509）、冬款红包（模板 138950）
  // 以及 3折（108603）、5折（108526）、8折（108528）的分类 Tab 都已改为选活动模板后
  // 实时拉取 tabList，不再写死
  { id: '91613', name: '周三秒杀' },
  { id: '191067', name: '社群秒杀' },
]

/** 常用专题快捷选项；也允许直接手填专题 ID */
const SPECIAL_OPTIONS = [{ id: '622089', name: '超低价XH-ZX' }]

/** 常用优惠券快捷选项：券 ID 每天变化，已改为从一手活动模板实时拉取（见 useCouponList） */

const SOURCES = [
  {
    value: 'tab' as const,
    label: 'Tab 商品',
  },
  {
    value: 'coupon' as const,
    label: '优惠券',
  },
  {
    value: 'special' as const,
    label: '专题商品',
  },
]

/**
 * 优惠券活动模板
 *
 * 每个活动页对应一个 templateId，券 ID / 档位都从该模板接口实时拉取；
 * preferred 是打开弹窗时默认选中的档位（找不到就退回当前领取中的第一档）。
 */
const COUPON_TEMPLATES = [
  {
    id: '120509',
    label: '800-400',
    description: '活动模板 120509',
    preferredThreshold: 800,
    preferredReduce: 400,
  },
  {
    id: '138950',
    label: '冬款红包',
    description: '活动模板 138950',
    preferredThreshold: 1000,
    preferredReduce: 500,
  },
  {
    id: '125386',
    label: '2000-1100',
    description: '活动模板 125386',
    preferredThreshold: 2000,
    preferredReduce: 1100,
  },
]

/**
 * Tab 监控可用的活动模板
 *
 * 选定模板后从 /template/getNewTemplateH5 实时拉取 tabList，再选具体分类 Tab。
 * 2000-1100（125386）、800-400（120509）、冬款红包（138950）与优惠券共用；
 * 3折（108603）、5折（108526）、8折（108528）只有 Tab 没有券，仅出现在这里。
 */
const TAB_TEMPLATES = [
  {
    id: '125386',
    label: '2000-1100',
    description: '活动模板 125386',
  },
  {
    id: '120509',
    label: '800-400',
    description: '活动模板 120509',
  },
  {
    id: '138950',
    label: '冬款红包',
    description: '活动模板 138950',
  },
  {
    id: '108603',
    label: '3折',
    description: '活动模板 108603',
  },
  {
    id: '108526',
    label: '5折',
    description: '活动模板 108526',
  },
  {
    id: '108528',
    label: '8折',
    description: '活动模板 108528',
  },
]

const defaultForm = () => ({
  source: 'tab' as 'tab' | 'coupon' | 'special',
  tabId: '',
  tabName: '',
  interval: DEFAULT_TAB_INTERVAL_SECONDS,
  duration: DEFAULT_DURATION_BY_KIND.tab,
  fullScanEvery: DEFAULT_TAB_FULL_SCAN_EVERY,
  sort: 1,
  minChangeCount: 2,
  dailyResetTimes: ['04:00', '16:40'] as string[],
  /** 折扣自动下单：默认开启，默认 1.1 折 */
  autoOrderEnabled: true,
  autoOrderDiscount: 1.1,
})

/** 排序方式选项：与平台 sort 枚举一致，默认仍为爆款（1） */
const SORT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: TAB_SORT.ALL, label: '全部' },
  { value: TAB_SORT.NORMAL, label: '综合' },
  { value: TAB_SORT.HOT, label: '爆款' },
  { value: TAB_SORT.PRICE_ASC, label: '批发价升' },
  { value: TAB_SORT.PRICE_DESC, label: '批发价降' },
  { value: TAB_SORT.NEW, label: '上新' },
  { value: TAB_SORT.SALE, label: '销量' },
]

/** 专题商品接口排序选项（0~5） */
const SPECIAL_SORT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: SPECIAL_SORT.NORMAL, label: '综合' },
  { value: SPECIAL_SORT.SALE, label: '销量' },
  { value: SPECIAL_SORT.SALE_ALT, label: '销量（并列项不同）' },
  { value: SPECIAL_SORT.PRICE_ASC, label: '批发价升' },
  { value: SPECIAL_SORT.PRICE_DESC, label: '批发价降' },
  { value: SPECIAL_SORT.NEW, label: '上新' },
]

const form = ref(defaultForm())
const selectedOption = ref('')
const couponTemplateId = ref(COUPON_TEMPLATES[0].id)
const couponTemplateOptions = COUPON_TEMPLATES.map(template => ({
  value: template.id,
  label: template.label,
  description: template.description,
}))
const tabTemplateId = ref(TAB_TEMPLATES[0].id)
const tabTemplateOptions = TAB_TEMPLATES.map(template => ({
  value: template.id,
  label: template.label,
  description: template.description,
}))

const idLabel = computed(() => {
  if (form.value.source === 'coupon') return '优惠券 ID'
  if (form.value.source === 'special') return '专题 ID'
  return 'Tab ID'
})

const nameLabel = computed(() => {
  if (form.value.source === 'coupon') return '优惠券名称'
  if (form.value.source === 'special') return '专题名称'
  return 'Tab 名称'
})

const idPlaceholder = computed(() => {
  if (form.value.source === 'coupon') return '选择券后自动填充，也可手动输入'
  if (form.value.source === 'special') return '例如：622089（一手专题页链接里的 id）'
  return '选择模板 Tab 或常用项后自动填充，也可手动输入'
})

const namePlaceholder = computed(() => {
  if (form.value.source === 'coupon') return '例如：夏季上新券'
  if (form.value.source === 'special') return '例如：超低价专区'
  return '例如：羽绒服专区'
})

/** 当前来源 / 模板对应的默认检测间隔：3 折模板 30 秒，专题与其余模板 60 秒 */
const defaultInterval = computed(() =>
  form.value.source === 'special'
    ? DEFAULT_TAB_INTERVAL_SECONDS
    : defaultTabIntervalFor(
        form.value.source === 'coupon' ? couponTemplateId.value : tabTemplateId.value
      )
)

const { createTabMonitorTask, isLoading: isCreating } = useTabMonitor()

/** 券列表：券 ID 每天变化，打开弹窗/切到优惠券时实时拉取 */
const {
  coupons,
  activeCouponIds,
  isLoading: couponLoading,
  error: couponError,
  load: loadCoupons,
} = useCouponList()

/** 活动模板分类 Tab：先选模板，再实时拉取 tabList */
const {
  tabs: templateTabs,
  isLoading: tabLoading,
  error: tabError,
  load: loadTemplateTabs,
} = useTemplateTabs()

/** 当前选中活动模板拉到的 Tab（名称带活动前缀，如「2000-1100-羽绒服」） */
const templateTabChoices = computed(() => {
  const template = TAB_TEMPLATES.find(item => item.id === tabTemplateId.value)
  const prefix = template?.label ?? ''
  return templateTabs.value.map(tab => ({
    id: tab.tabId,
    name: prefix ? `${prefix}-${tab.tabName}` : tab.tabName,
  }))
})

/** 合并模板 Tab 与常用预设：模板实时结果优先，同 ID 去重 */
const tabChoices = computed(() => {
  const seen = new Set<string>()
  const merged: Array<{ id: string; name: string }> = []
  for (const tab of [...templateTabChoices.value, ...TAB_OPTIONS]) {
    if (seen.has(tab.id)) continue
    seen.add(tab.id)
    merged.push(tab)
  }
  return merged
})

const tabOptions = computed(() =>
  tabChoices.value.map(tab => ({
    value: tab.id,
    label: `${tab.name} (ID: ${tab.id})`,
  }))
)

const specialOptions = computed(() =>
  SPECIAL_OPTIONS.map(item => ({
    value: item.id,
    label: `${item.name} (ID: ${item.id})`,
  }))
)

/** 当前选中的项来自活动模板（用于提示来源模板） */
const selectedTemplateTab = computed(() =>
  templateTabChoices.value.find(tab => tab.id === selectedOption.value)
)

const optionsLoading = computed(() => {
  if (form.value.source === 'coupon') return couponLoading.value
  if (form.value.source === 'special') return false
  return tabLoading.value
})

const pad2 = (value: number) => String(value).padStart(2, '0')

/** 短时间文案：11-30 18:00 */
const formatShortTime = (ms: number): string => {
  const date = new Date(ms)
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** 领取时间窗口文案：领券 11-30 18:00 ~ 12-01 07:00 */
const formatCouponWindow = (coupon: { pickStartAt?: number; pickEndAt?: number }): string => {
  if (!coupon.pickStartAt || !coupon.pickEndAt) return ''
  return `领券 ${formatShortTime(coupon.pickStartAt)} ~ ${formatShortTime(coupon.pickEndAt)}`
}

/** 券的时段文案：领取中 / 12-01 18:00 开领 / 已结束 */
const couponStateText = (coupon: { state: string; pickStartAt?: number }): string => {
  if (coupon.state === 'active') return '领取中'
  if (coupon.state === 'upcoming' && coupon.pickStartAt) return `${formatShortTime(coupon.pickStartAt)} 开领`
  if (coupon.state === 'ended') return '已结束'
  return ''
}

/**
 * 下拉里实际展示的券
 *
 * 接口一次返回整期发放计划（一天一张，34 个 coupon_id），全列出来没法选。
 * 只保留「领取中」和「最近一场即将开始」两批：前者能立刻用，后者是下一场的备选。
 */
const visibleCoupons = computed(() => {
  const active = coupons.value.filter(coupon => coupon.state === 'active')
  const upcoming = coupons.value.filter(coupon => coupon.state === 'upcoming')
  const nextStart = upcoming.reduce(
    (min, coupon) => Math.min(min, coupon.pickStartAt ?? Number.POSITIVE_INFINITY),
    Number.POSITIVE_INFINITY
  )
  const nearest = upcoming.filter(
    coupon => (coupon.pickStartAt ?? Number.POSITIVE_INFINITY) === nextStart
  )
  const unknown = coupons.value.filter(coupon => coupon.state === 'unknown').slice(0, 3)
  return [...active, ...nearest, ...unknown]
})

/** 券下拉选项：同一 coupon_id 下多档（200/400/800）逐条展示，value 用「券 ID + 档位」保证唯一 */
const couponOptions = computed(() =>
  visibleCoupons.value.map(coupon => {
    const stateText = couponStateText(coupon)
    const windowText = formatCouponWindow(coupon)
    return {
      value: `${coupon.couponId}:${coupon.threshold}:${coupon.reduce}`,
      label: `${coupon.label}（券 ID ${coupon.couponId}）`,
      description: [stateText, windowText].filter(Boolean).join(' · ') || undefined,
    }
  })
)

/** 当前不在领券时间（活动楼层为空、整期计划里也没有正在领的券） */
const outsideCouponWindow = computed(
  () => !couponLoading.value && coupons.value.length > 0 && activeCouponIds.value.length === 0
)

/** 最近一场券的开领时间文案，用于「不在领券时间」提示 */
const nextCouponOpenText = computed(() => {
  const next = coupons.value.find(coupon => coupon.state === 'upcoming' && coupon.pickStartAt)
  return next?.pickStartAt ? formatShortTime(next.pickStartAt) : ''
})

/** 不在领券时间时的提示文案 */
const outsideCouponHint = computed(() =>
  nextCouponOpenText.value
    ? `当前不在领券时间（最近一场 ${nextCouponOpenText.value} 开领），默认选中的是下一场券，到点后才能领到。`
    : '当前不在领券时间，默认选中的券暂不可领，到点后才能领到。'
)

/** 当前选中的券档位（用于展示券 ID / 领取窗口） */
const selectedCoupon = computed(() =>
  coupons.value.find(
    coupon => `${coupon.couponId}:${coupon.threshold}:${coupon.reduce}` === selectedOption.value
  )
)

const selectedCouponWindow = computed(() =>
  selectedCoupon.value ? formatCouponWindow(selectedCoupon.value) : ''
)

const selectedCouponPicked = computed(() => {
  const coupon = selectedCoupon.value
  if (!coupon || coupon.pickedNumber === undefined) return ''
  const total = coupon.pickMax && coupon.pickMax > 0 ? ` / ${coupon.pickMax}` : ''
  return `已领 ${coupon.pickedNumber}${total}`
})

/** 选中券的时段文案，放在「券 ID」后面 */
const selectedCouponState = computed(() =>
  selectedCoupon.value ? couponStateText(selectedCoupon.value) : ''
)

/** 拉券列表，成功后默认选中「满800减400」（这个弹窗最常见的场景），没有则不预选 */
const loadCouponList = async (force = false) => {
  const previous = selectedOption.value
  await loadCoupons(force, couponTemplateId.value)
  if (coupons.value.length === 0) return
  // 刷新后旧选择仍然有效就保留，避免把用户刚选的券顶掉
  if (previous && couponOptions.value.some(option => option.value === previous)) return
  applyPreferredCoupon()
}

const applyPreferredCoupon = () => {
  const template = COUPON_TEMPLATES.find(item => item.id === couponTemplateId.value)
  const preferredThreshold = template?.preferredThreshold ?? 800
  const preferredReduce = template?.preferredReduce ?? 400
  const isPreferred = (coupon: { threshold: number; reduce: number }) =>
    coupon.threshold === preferredThreshold && coupon.reduce === preferredReduce
  // 优先正在领取的目标档位（如 800-400 / 满1000减500）；不在领券时间时退到最近一场
  const active = coupons.value.filter(coupon => coupon.state === 'active')
  const preferred =
    active.find(isPreferred) ||
    active[0] ||
    visibleCoupons.value.find(isPreferred) ||
    visibleCoupons.value[0]
  if (!preferred) return
  selectedOption.value = `${preferred.couponId}:${preferred.threshold}:${preferred.reduce}`
  form.value.tabId = preferred.couponId
  form.value.tabName = preferred.label
}

/** 切换优惠券活动：清掉上一个活动的券选择，重新拉该模板的券列表 */
const handleCouponTemplateChange = () => {
  selectedOption.value = ''
  form.value.tabId = ''
  form.value.tabName = ''
  void loadCouponList(true)
}

/** 拉取活动模板的分类 Tab 列表；保留仍然有效的旧选择 */
const loadTabList = async (force = false) => {
  const previous = selectedOption.value
  await loadTemplateTabs(force, tabTemplateId.value)
  if (previous && tabOptions.value.some(option => option.value === previous)) return
  if (previous) selectedOption.value = ''
}

/** 切换活动模板（Tab）：清掉上一个活动的 Tab 选择，重新拉取 tabList */
const handleTabTemplateChange = () => {
  selectedOption.value = ''
  form.value.tabId = ''
  form.value.tabName = ''
  void loadTabList(true)
}

/** 刷新当前监控类型对应的候选列表 */
const handleRefreshOptions = () => {
  if (form.value.source === 'coupon') {
    void loadCouponList(true)
  } else {
    void loadTabList(true)
  }
}

const handleSelectFromDropdown = () => {
  if (form.value.source === 'coupon') {
    const selected = selectedCoupon.value
    if (!selected) return
    form.value.tabId = selected.couponId
    form.value.tabName = selected.label
    return
  }

  if (form.value.source === 'special') {
    const selected = SPECIAL_OPTIONS.find(item => item.id === selectedOption.value)
    if (!selected) return
    form.value.tabId = selected.id
    form.value.tabName = selected.name
    return
  }

  const selected = tabChoices.value.find(item => item.id === selectedOption.value)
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
  const isSpecial = form.value.source === 'special'
  // 重建时刻：去空、去重、排序后提交（服务端也会再校验一层）
  const resetTimes = Array.from(
    new Set(form.value.dailyResetTimes.map(t => String(t).trim()).filter(t => /^\d{1,2}:\d{2}$/.test(t)))
  ).sort()
  const taskId = await createTabMonitorTask({
    ...form.value,
    dailyResetTimes: resetTimes.length > 0 ? resetTimes : ['04:00', '16:40'],
    autoOrder: {
      enabled: form.value.autoOrderEnabled,
      maxDiscount: form.value.autoOrderDiscount,
    },
    // coupon 模式下 tabId 即券 ID，同时透传 couponId；排序按抓包默认 0
    // special 模式下 tabId 即专题 ID，同时透传 specialId 与专题排序
    ...(isCoupon
      ? { couponId: form.value.tabId.trim(), sort: 0 }
      : isSpecial
        ? {
            source: 'special' as const,
            specialId: form.value.tabId.trim(),
            sort: form.value.sort,
          }
        : selectedTemplateTab.value
          ? { templateId: tabTemplateId.value }
          : {}),
  })
  if (!taskId) return

  form.value = defaultForm()
  selectedOption.value = ''
  emit('created')
}

// 切换监控类型时清空 ID/名称与快捷选择，避免 Tab 与券参数互相残留；
// 切到优惠券时立即拉一次券列表（券 ID 每天变化，不能沿用上次的）
watch(
  () => form.value.source,
  source => {
    form.value.tabId = ''
    form.value.tabName = ''
    form.value.sort = source === 'coupon' ? 0 : source === 'special' ? SPECIAL_SORT.NORMAL : 1
    selectedOption.value = ''
    if (source === 'coupon') void loadCouponList()
    else if (source === 'tab') void loadTabList()
  }
)

// 切换来源或活动模板时，把检测间隔重置为该模板的默认值
watch(defaultInterval, value => {
  form.value.interval = value
})

// 每次打开都回到干净状态，避免上次的残留参数
watch(
  () => props.open,
  open => {
    if (open) {
      const previousSource = form.value.source
      form.value = defaultForm()
      selectedOption.value = ''
      couponTemplateId.value = COUPON_TEMPLATES[0].id
      tabTemplateId.value = TAB_TEMPLATES[0].id
      // 上一个来源是优惠券时，source watcher 会负责拉 Tab 列表；否则这里直接拉
      if (previousSource === 'tab') void loadTabList()
    }
  }
)
</script>
