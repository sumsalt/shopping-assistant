<template>
  <UiDialog :open="show" size="md" :close-on-click-backdrop="false" @update:open="handleOpenChange">
    <div class="space-y-3">
      <div class="flex items-start gap-3">
        <div class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-amber-100">
          <svg class="h-5 w-5 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
        </div>
        <div class="min-w-0 flex-1">
          <h3 class="text-lg font-semibold text-gray-900">{{ title }}</h3>
          <p class="mt-2 text-sm leading-6 text-gray-600">{{ message }}</p>
        </div>
      </div>

      <div
        v-if="mainAvailable"
        class="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-700"
      >
        改到主服务器出口创建时，任务使用主服务器出口当前绑定的账号与凭证；创建后不会出现在当前代理出口的筛选列表里（需在主服务器入口查看）。
      </div>
      <div
        v-else
        class="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-5 text-gray-500"
      >
        尚未配置可用的主服务器直连出口线路，如需切换请先到「系统配置 → 出口线路」添加无代理地址的直连线路。
      </div>
    </div>

    <template #footer>
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:gap-3">
        <UiButton variant="outline" class="sm:flex-1" @click="emit('cancel')">取消</UiButton>
        <UiButton variant="outline" class="sm:flex-1" @click="emit('proxy')">
          仍用代理出口创建
        </UiButton>
        <UiButton v-if="mainAvailable" variant="primary" class="sm:flex-1" @click="emit('main')">
          在主服务器出口创建
        </UiButton>
      </div>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import UiDialog from './Dialog.vue'
import UiButton from './Button.vue'

interface Props {
  show: boolean
  /** 任务类型名称，例如「Tab 监控」「价格监控」「到货监控」 */
  taskLabel: string
  /** 当前代理出口展示名（线路名称，缺省为 key） */
  proxyLabel: string
  /** 是否存在可用的主服务器直连出口线路 */
  mainAvailable: boolean
  /** 是否强烈建议主服务器出口（Tab 监控） */
  preferMain?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  preferMain: false,
})

const emit = defineEmits<{
  cancel: []
  proxy: []
  main: []
  'update:show': [value: boolean]
}>()

const title = computed(() =>
  props.preferMain
    ? `${props.taskLabel}建议创建在主服务器出口`
    : `当前在代理出口创建${props.taskLabel}`
)

const message = computed(() => {
  if (props.preferMain) {
    return `当前访问入口是代理出口「${props.proxyLabel}」，${props.taskLabel}会高频抓取，绑定到代理出口会占用代理带宽并和同出口的其他任务抢请求闸门。建议改到主服务器出口创建。`
  }
  return `当前访问入口是代理出口「${props.proxyLabel}」，创建的任务默认会绑定该代理出口运行。建议改到主服务器出口创建，或确认仍使用当前代理出口。`
})

const handleOpenChange = (value: boolean) => {
  if (!value) emit('cancel')
}
</script>
