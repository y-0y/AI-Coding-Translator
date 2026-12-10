<script setup lang="ts">
// Pictures attached to a user question: thumbnails, click for full size.
// Inline images arrive as data: URLs; local files are loaded on demand by the main process.
import { onMounted, ref } from 'vue'
import { ImageOff, X } from 'lucide-vue-next'
import type { PromptImage } from '../../../shared/types'

const props = defineProps<{ sessionId: string; eventId: string; images: PromptImage[] }>()

/** undefined = loading, null = not available. */
const urls = ref<Array<string | null | undefined>>(props.images.map((i) => i.src))
const open = ref<string | null>(null)

onMounted(() => {
  props.images.forEach((img, i) => {
    if (img.src) return
    window.act
      .loadPromptImage(props.sessionId, props.eventId, i)
      .catch(() => null)
      .then((u) => (urls.value[i] = u))
  })
})
</script>

<template>
  <div class="prompt-images">
    <template v-for="(u, i) in urls" :key="i">
      <button v-if="u" type="button" class="prompt-image" title="点击查看大图" @click="open = u"><img :src="u" alt="提问中的图片" /></button>
      <span v-else-if="u === null" class="prompt-image missing" :title="images[i].path ?? ''"><ImageOff />图片已不存在</span>
      <span v-else class="prompt-image loading" />
    </template>
  </div>
  <Teleport to="body">
    <div v-if="open" class="overlay image-viewer" @click="open = null">
      <img :src="open" alt="提问中的图片" />
      <button type="button" class="btn btn-ghost btn-icon viewer-close" aria-label="关闭" @click.stop="open = null"><X /></button>
    </div>
  </Teleport>
</template>
