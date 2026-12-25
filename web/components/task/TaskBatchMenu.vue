<template>
  <div ref="rootEl" class="relative">
    <UiButton
      variant="outline"
      size="sm"
      :disabled="busy"
      :aria-expanded="open"
      aria-haspopup="menu"
      @click="open = !open"
    >
      批量操作
      <svg
        class="ml-1 h-4 w-4 transition-transform"
        :class="open ? 'rotate-180' : ''"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
      >
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
      </svg>
    </UiButton>

    <div
      v-if="open"
      class="absolute right-0 z-40 mt-1.5 w-72 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg"
      role="menu"
    >
      <button
        type="button"
        role="menuitem"
        :disabled="runningCount === 0"
        class="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 enabled:hover:bg-gray-50"
        @click="trigger('stopRunning')"
      >
        <span class="min-w-0">
          <span class="block text-sm text-gray-900">停止运行中</span>
          <span class="mt-0.5 block text-xs text-gray-500">
            停止当前筛选结果里运行中的任务，可随时重新启动
          </span>
        </span>
        <span
          class="mt-0.5 shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-xs font-medium tabular-nums text-gray-600"
        >
          {{ runningCount }}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        :disabled="stoppedCount === 0"
        class="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 enabled:hover:bg-gray-50"
        @click="trigger('restartStopped')"
      >
        <span class="min-w-0">
          <span class="block text-sm text-gray-900">重新启动已停止</span>
          <span class="mt-0.5 block text-xs text-gray-500">
            重新发起当前筛选结果里已停止的任务
          </span>
        </span>
        <span
          class="mt-0.5 shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-xs font-medium tabular-nums text-gray-600"
        >
          {{ stoppedCount }}
        </span>
      </button>

      <button
        v-if="allowRestartRunning"
        type="button"
        role="menuitem"
        :disabled="runningCount === 0"
        class="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 enabled:hover:bg-gray-50"
        @click="trigger('restartRunning')"
      >
        <span class="min-w-0">
          <span class="block text-sm text-gray-900">重发运行中</span>
          <span class="mt-0.5 block text-xs text-gray-500">
            按当前账号重新发起运行中的任务，监控进度与记录会重置
          </span>
        </span>
        <span
          class="mt-0.5 shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-xs font-medium tabular-nums text-gray-600"
        >
          {{ runningCount }}
        </span>
      </button>

      <div class="my-1 h-px bg-gray-100" />

      <button
        type="button"
        role="menuitem"
        :disabled="deletableCount === 0 && !bulkMode"
        class="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-red-600 transition-colors disabled:cursor-not-allowed disabled:opacity-50 enabled:hover:bg-red-50"
        @click="trigger('toggleBulk')"
      >
        <span class="min-w-0">
          <span class="block text-sm">{{ bulkMode ? '退出批量选择' : '批量删除' }}</span>
          <span class="mt-0.5 block text-xs text-gray-500">
            {{
              bulkMode
                ? '退出后不再显示任务勾选框'
                : `勾选当前筛选结果里已结束的任务删除（共 ${deletableCount} 个）`
            }}
          </span>
        </span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 任务批量操作菜单
 *
 * 把「停止运行中 / 重新启动已停止 / 重发运行中 / 批量删除」收进一个菜单，
 * 避免任务列表头部堆满按钮。所有动作的作用范围都是当前筛选结果。
 */
const props = withDefaults(
  defineProps<{
    /** 当前筛选结果里运行中的任务数 */
    runningCount: number
    /** 当前筛选结果里已停止的任务数 */
    stoppedCount: number
    /** 当前筛选结果里非运行中的任务数（可删除） */
    deletableCount: number
    /** 是否支持「重发运行中」（仅原地重建语义的任务类型开启） */
    allowRestartRunning?: boolean
    /** 是否处于批量删除选择模式 */
    bulkMode?: boolean
    /** 批量请求进行中：暂时禁用菜单触发器 */
    busy?: boolean
  }>(),
  {
    allowRestartRunning: false,
    bulkMode: false,
    busy: false,
  }
)

type MenuAction = 'stopRunning' | 'restartStopped' | 'restartRunning' | 'toggleBulk'

const emit = defineEmits<{
  stopRunning: []
  restartStopped: []
  restartRunning: []
  toggleBulk: []
}>()

const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)

const close = () => {
  open.value = false
}

const handlePointerDown = (event: MouseEvent) => {
  if (!open.value) return
  if (rootEl.value?.contains(event.target as Node)) return
  close()
}

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') close()
}

onMounted(() => {
  document.addEventListener('mousedown', handlePointerDown)
  document.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handlePointerDown)
  document.removeEventListener('keydown', handleKeydown)
})

const trigger = (action: MenuAction) => {
  close()
  if (props.busy) return
  if (action === 'stopRunning') emit('stopRunning')
  else if (action === 'restartStopped') emit('restartStopped')
  else if (action === 'restartRunning') emit('restartRunning')
  else emit('toggleBulk')
}
</script>
