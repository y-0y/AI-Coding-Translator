<script setup lang="ts">
import { ref } from 'vue'
import { List } from 'lucide-vue-next'

export interface TurnEntry {
  id: string
  title: string
  /** Start of the turn's answer (translated when available). */
  preview: string
}
defineProps<{ turns: TurnEntry[]; current: string }>()
const emit = defineEmits<{ jump: [id: string] }>()

const menu = ref<HTMLDetailsElement | null>(null)
function close(restoreFocus = false): void {
  if (!menu.value?.open) return
  menu.value.open = false
  if (restoreFocus) menu.value.querySelector('summary')?.focus()
}
</script>

<template>
  <details v-if="turns.length" ref="menu" class="turn-directory" @keydown.esc.stop="close(true)" @focusout="!menu?.contains($event.relatedTarget as Node | null) && close()">
    <summary class="btn btn-ghost btn-sm" aria-label="提问目录"><List /><span>目录</span><span class="muted mono">{{ turns.length }}</span></summary>
    <nav aria-label="提问目录" class="turn-menu">
      <button v-for="t in turns" :key="t.id" type="button" :title="t.preview" :class="{ active: current === t.id }" :aria-current="current === t.id ? 'location' : undefined" @click="emit('jump', t.id); close(true)">
        {{ t.title }}
      </button>
    </nav>
  </details>
</template>
