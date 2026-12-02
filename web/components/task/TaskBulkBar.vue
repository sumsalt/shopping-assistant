<template>
  <div class="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 pointer-events-none">
    <div
      class="pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur"
    >
      <div class="text-sm text-gray-700">
        已选 <span class="font-semibold text-gray-900">{{ selected }}</span> 个
        <span v-if="completedCount > 0" class="text-gray-400">
          · 当前列表 {{ completedCount }} 个已完成
        </span>
      </div>

      <div class="ml-auto flex items-center gap-2">
        <UiButton
          v-if="completedCount > 0"
          variant="ghost"
          size="sm"
          :disabled="loading"
          @click="emit('toggleAll')"
        >
          {{ allCompletedSelected ? '取消全选' : '全选已完成' }}
        </UiButton>
        <UiButton variant="outline" size="sm" :disabled="loading" @click="emit('cancel')">
          取消
        </UiButton>
        <UiButton
          variant="danger"
          size="sm"
          :loading="loading"
          :disabled="selected === 0"
          @click="emit('remove')"
        >
          删除所选
        </UiButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 批量删除操作条
 *
 * 固定在视口底部，五个任务列表页共用。只展示「已选数量 + 全选已完成 + 删除」，
 * 运行中的任务不在可选范围内，由卡片上的禁用勾选框与页面逻辑共同保证。
 */
defineProps<{
  /** 已选数量 */
  selected: number
  /** 当前筛选结果里「已完成」的任务数（全选只覆盖这一批） */
  completedCount: number
  /** 当前列表里的已完成任务是否已全部选中 */
  allCompletedSelected: boolean
  loading?: boolean
}>()

const emit = defineEmits<{
  toggleAll: []
  cancel: []
  remove: []
}>()
</script>
