<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { Code, ExternalLink, Eye, FileImage, FileText, RotateCw, X } from 'lucide-vue-next'
import DOMPurify from 'dompurify'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PreviewResult } from '../../../shared/types'
import MarkdownView from './MarkdownView.vue'

const props = defineProps<{ result: PreviewResult | null; loading: boolean; sessionId: string }>()
const emit = defineEmits<{ close: []; refresh: []; openFile: [target: string, baseFile: string]; fileMenu: [target: string, baseFile?: string] }>()
const file = computed(() => props.result?.ok ? props.result : null)
const name = computed(() => file.value?.path.split(/[\\/]/).pop() ?? '文件预览')
const source = ref(false)
const pdfContainer = ref<HTMLElement | null>(null)
const pdfError = ref('')
const pdfRendering = ref(false)
const pdfPages = ref(0)
const pdfZoom = ref(100)
const openError = ref('')
let generation = 0
GlobalWorkerOptions.workerSrc = pdfWorker

watch(() => props.result, async () => {
  const current = ++generation
  source.value = false
  pdfError.value = ''
  pdfRendering.value = false
  pdfPages.value = 0
  pdfZoom.value = 100
  openError.value = ''
  if (file.value?.kind !== 'pdf' || !file.value.bytes) return
  pdfRendering.value = true
  const task = getDocument({ data: new Uint8Array(file.value.bytes) })
  try {
    const pdf = await task.promise
    if (current === generation) pdfPages.value = pdf.numPages
    await nextTick()
    if (current !== generation) return
    if (pdfContainer.value) pdfContainer.value.replaceChildren()
    for (let pageNumber = 1; pageNumber <= pdf.numPages && current === generation; pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      if (current !== generation || !pdfContainer.value) break
      const viewport = page.getViewport({ scale: 1.5 })
      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      const wrapper = document.createElement('div')
      wrapper.className = 'preview-pdf-page'
      const label = document.createElement('div')
      label.className = 'preview-pdf-label'
      label.textContent = `第 ${pageNumber} / ${pdf.numPages} 页`
      wrapper.append(canvas, label)
      pdfContainer.value.appendChild(wrapper)
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise
    }
  } catch (error) {
    if (current === generation) pdfError.value = `PDF 无法显示：${(error as Error).message}`
  } finally {
    await task.destroy()
    if (current === generation) pdfRendering.value = false
  }
}, { immediate: true })
onUnmounted(() => { generation++ })

const documentHtml = computed(() => DOMPurify.sanitize(file.value?.kind === 'docx' ? file.value.text ?? '' : '', { FORBID_TAGS: ['style', 'iframe', 'form'], FORBID_ATTR: ['style'] }))
async function openExternal(): Promise<void> {
  if (file.value) openError.value = await window.act.openPreviewFile(file.value.path)
}
</script>

<template>
  <aside class="file-preview" aria-label="文件预览">
    <!-- Close sits on the left: on the right it would stand next to the window's own close button. -->
    <header class="file-preview-head">
      <button type="button" class="btn btn-ghost btn-sm btn-icon preview-close" title="关闭预览" aria-label="关闭预览" @click="emit('close')"><X /></button>
      <span class="file-preview-title" :title="file?.path" @contextmenu.prevent="file && emit('fileMenu', file.path)">
        <component :is="file?.kind === 'image' ? FileImage : FileText" class="file-preview-icon" aria-hidden="true" />
        <span class="file-preview-name">{{ name }}</span>
      </span>
      <div v-if="file?.kind === 'markdown'" class="segmented" role="group" aria-label="显示方式">
        <button type="button" :class="{ active: !source }" :aria-pressed="!source" title="预览" @click="source = false"><Eye class="seg-icon" aria-hidden="true" /><span class="seg-label">预览</span></button>
        <button type="button" :class="{ active: source }" :aria-pressed="source" title="源码" @click="source = true"><Code class="seg-icon" aria-hidden="true" /><span class="seg-label">源码</span></button>
      </div>
      <template v-if="file?.kind === 'pdf' && pdfPages">
        <span class="preview-page-count">{{ pdfPages }} 页</span>
        <div class="segmented" role="group" aria-label="PDF 缩放">
          <button type="button" :disabled="pdfZoom <= 75" aria-label="缩小 PDF" @click="pdfZoom -= 25">−</button>
          <span class="segmented-value">{{ pdfZoom }}%</span>
          <button type="button" :disabled="pdfZoom >= 200" aria-label="放大 PDF" @click="pdfZoom += 25">＋</button>
        </div>
      </template>
      <button v-if="file" type="button" class="btn btn-ghost btn-sm btn-icon" title="刷新" aria-label="刷新文件" @click="emit('refresh')"><RotateCw /></button>
      <button v-if="file" type="button" class="btn btn-ghost btn-sm btn-icon" title="用系统应用打开" aria-label="用系统应用打开" @click="openExternal"><ExternalLink /></button>
    </header>
    <div class="file-preview-body">
      <!-- Shown instead of the toolbar title when the pane is narrow (see .file-preview container rules). -->
      <div v-if="file" class="file-preview-caption" :title="file.path" @contextmenu.prevent="emit('fileMenu', file.path)">
        <component :is="file.kind === 'image' ? FileImage : FileText" aria-hidden="true" /><span>{{ name }}</span>
      </div>
      <p v-if="loading" class="muted">正在读取文件…</p>
      <p v-else-if="result && !result.ok" class="preview-error">{{ result.error }}</p>
      <template v-else-if="file">
        <p v-if="openError || pdfError" class="preview-error">{{ openError || pdfError }}</p>
        <p v-if="pdfRendering" class="muted">正在渲染 PDF…</p>
        <MarkdownView v-if="file.kind === 'markdown' && !source" :source="file.text ?? ''" :session-id="sessionId" :base-file="file.path" preview-links @open-file="emit('openFile', $event, file.path)" @file-menu="emit('fileMenu', $event, file.path)" />
        <pre v-else-if="file.kind === 'markdown' || file.kind === 'text'" class="preview-source">{{ file.text }}</pre>
        <div v-else-if="file.kind === 'docx'" class="md preview-document" v-html="documentHtml" />
        <div v-else-if="file.kind === 'pdf'" ref="pdfContainer" class="preview-pdf" :style="{ '--pdf-zoom': `${pdfZoom}%` }" />
        <img v-else-if="file.kind === 'image'" class="preview-markdown-image" :src="file.text" :alt="name" />
        <p v-else class="muted">此格式可使用右上角按钮在系统应用中打开。</p>
      </template>
    </div>
  </aside>
</template>
