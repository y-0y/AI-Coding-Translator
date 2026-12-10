<script setup lang="ts">
// A run of tool steps collapsed to one line; click to see every step.
// Stays open while something waits for the user's approval.
// History step descriptions are translated only once this line is on screen (not all at once on open).
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ChevronRight, ListTree, LoaderCircle } from 'lucide-vue-next'
import type { TimelineItem } from '../../../shared/types'
import { groupStatus } from '../step-groups'
import TimelineCard from './TimelineCard.vue'

const props = defineProps<{ items: TimelineItem[]; label: string }>()
const open = ref(false)
const status = computed(() => groupStatus(props.items))
const shown = computed(() => open.value || status.value.waiting)

const root = ref<HTMLElement | null>(null)
const asked = new Set<string>()
let observer: IntersectionObserver | undefined
onMounted(() => {
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return
    for (const i of props.items) {
      if (!i.event.history || !i.event.technical?.description || i.descriptionZh || asked.has(i.event.id)) continue
      asked.add(i.event.id)
      void window.act.retryTranslation(i.event.sessionId, i.event.id).catch(() => {})
    }
  })
  if (root.value) observer.observe(root.value)
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <div ref="root" class="step-group" :class="{ open: shown }">
    <button type="button" class="step-group-head" :aria-expanded="shown" @click="open = !open">
      <ListTree class="step-group-icon" aria-hidden="true" />
      <span class="step-group-text">{{ label }}</span>
      <ChevronRight class="chev" />
      <span v-if="status.waiting" class="badge warning pulse"><span class="dot" />等待你批准</span>
      <LoaderCircle v-else-if="status.running" class="spin run-icon" />
      <span v-if="status.failed" class="badge destructive" title="Agent 执行的操作本身返回了错误（不是翻译错误）。展开可查看命令与输出。">
        <span class="dot" />{{ status.exitCode ? `执行失败 · 退出码 ${status.exitCode}` : status.failed === 1 ? '执行失败' : `${status.failed} 个操作失败` }}
      </span>
    </button>
    <div v-if="shown" class="step-group-list">
      <TimelineCard v-for="item in items" :key="item.event.id" :item="item" />
    </div>
  </div>
</template>
