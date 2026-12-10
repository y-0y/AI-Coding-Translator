<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'

const props = defineProps<{ target: string; sessionId: string; baseFile: string; alt: string }>()
const src = ref('')
let generation = 0
watch(() => [props.target, props.sessionId, props.baseFile], async () => {
  const current = ++generation
  src.value = ''
  if (!/\.(?:png|jpe?g|gif|webp)(?:#.*)?$/i.test(props.target)) return
  const result = await window.act.readPreview(props.sessionId, props.target, props.baseFile)
  if (current === generation && result.ok && result.kind === 'image') src.value = result.text ?? ''
}, { immediate: true })
onUnmounted(() => { generation++ })
</script>

<template>
  <img v-if="src" class="preview-markdown-image" :src="src" :alt="alt" />
  <span v-else>{{ alt }}</span>
</template>
