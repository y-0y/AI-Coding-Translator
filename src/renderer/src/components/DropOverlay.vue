<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { FileDown, FileImage, FileCode, FileText, FileType } from 'lucide-vue-next'

const emit = defineEmits<{ drop: [paths: string[]] }>()

type Kind = 'markdown' | 'text' | 'pdf' | 'docx' | 'image'
const KINDS: Array<{ kind: Kind; label: string; ext: string; icon: unknown }> = [
  { kind: 'markdown', label: 'Markdown', ext: '.md', icon: FileText },
  { kind: 'text', label: '文本 / 代码', ext: '.txt .json .ts …', icon: FileCode },
  { kind: 'pdf', label: 'PDF', ext: '.pdf', icon: FileType },
  { kind: 'docx', label: 'Word', ext: '.docx', icon: FileText },
  { kind: 'image', label: '图片', ext: '.png .jpg …', icon: FileImage }
]

const visible = ref(false)
const count = ref(0)
/** Format of the dragged file when the browser reports a MIME type (it often doesn't for .md / code). */
const hinted = ref<Kind | null>(null)
let depth = 0

const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')

function kindOf(mime: string): Kind | null {
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.includes('wordprocessingml')) return 'docx'
  if (mime === 'text/markdown') return 'markdown'
  if (mime.startsWith('text/') || mime === 'application/json') return 'text'
  return null
}

function onEnter(e: DragEvent): void {
  if (!carriesFiles(e)) return
  e.preventDefault()
  depth++
  if (visible.value) return
  const items = [...(e.dataTransfer?.items ?? [])].filter((i) => i.kind === 'file')
  count.value = items.length
  hinted.value = items.length === 1 ? kindOf(items[0].type) : null
  visible.value = true
}
function onOver(e: DragEvent): void {
  if (!carriesFiles(e)) return
  // Without this the drop event never fires; "copy" shows the + cursor instead of a move.
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}
function onLeave(e: DragEvent): void {
  if (!carriesFiles(e)) return
  depth = Math.max(0, depth - 1)
  // relatedTarget null = the pointer left the window (dragleave also fires between child elements).
  if (depth === 0 || !e.relatedTarget) hide()
}
function onDrop(e: DragEvent): void {
  if (!carriesFiles(e)) return
  e.preventDefault()
  hide()
  const paths = [...(e.dataTransfer?.files ?? [])].map((f) => window.act.pathForDroppedFile(f)).filter(Boolean)
  emit('drop', paths)
}
function hide(): void {
  depth = 0
  visible.value = false
}

onMounted(() => {
  window.addEventListener('dragenter', onEnter)
  window.addEventListener('dragover', onOver)
  window.addEventListener('dragleave', onLeave)
  window.addEventListener('drop', onDrop)
})
onUnmounted(() => {
  window.removeEventListener('dragenter', onEnter)
  window.removeEventListener('dragover', onOver)
  window.removeEventListener('dragleave', onLeave)
  window.removeEventListener('drop', onDrop)
})
</script>

<template>
  <Transition name="drop-fade">
    <div v-if="visible" class="overlay drop-overlay" aria-live="polite">
      <div class="dialog drop-card" role="status">
        <div class="drop-zone">
          <span class="drop-icon"><FileDown aria-hidden="true" /></span>
          <strong class="drop-title">松开以打开预览</strong>
          <span class="drop-sub">{{ count > 1 ? `拖入了 ${count} 个文件，将打开第一个` : '文件在右侧预览面板中只读显示，不会被修改' }}</span>
        </div>
        <ul class="drop-kinds" aria-label="支持预览的格式">
          <li v-for="k in KINDS" :key="k.kind" class="drop-kind" :class="{ hinted: hinted === k.kind }">
            <component :is="k.icon" aria-hidden="true" />
            <span class="drop-kind-label">{{ k.label }}</span>
            <span class="drop-kind-ext">{{ k.ext }}</span>
          </li>
        </ul>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/* Purely visual: the window-level listeners above receive the drop, so nothing here may catch pointer events. */
.drop-overlay { pointer-events: none; z-index: 60; }
.drop-card { width: min(600px, calc(100vw - 48px)); gap: 14px; padding: 16px; }

.drop-zone {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 40px 20px 34px;
  border: 1.5px dashed var(--tahoe-accent-border, hsl(var(--primary) / 0.35));
  border-radius: 14px;
  background: var(--tahoe-accent-soft, hsl(var(--primary) / 0.06));
  text-align: center;
  animation: drop-breathe 1.8s ease-in-out infinite;
}
.drop-icon {
  display: grid; place-items: center; width: 56px; height: 56px; margin-bottom: 8px;
  border-radius: 16px;
  color: hsl(var(--primary-foreground));
  background: var(--tahoe-primary-grad, hsl(var(--primary)));
  box-shadow: var(--tahoe-primary-shadow, none);
  animation: drop-bob 1.4s var(--ease-apple, ease-in-out) infinite alternate;
}
.drop-icon svg { width: 28px; height: 28px; }
.drop-title { font-size: 15px; font-weight: 650; letter-spacing: -0.01em; color: hsl(var(--foreground)); }
.drop-sub { font-size: 12.5px; color: hsl(var(--muted-foreground)); }

.drop-kinds { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.drop-kind {
  display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0;
  padding: 12px 6px 10px;
  border-radius: 12px;
  background: var(--tahoe-well, hsl(var(--muted)));
  box-shadow: inset 0 0 0 1px var(--tahoe-hairline, hsl(var(--border)));
  color: hsl(var(--muted-foreground));
  transition: background var(--dur-fast, 140ms), color var(--dur-fast, 140ms), box-shadow var(--dur-fast, 140ms), transform var(--dur-base, 220ms) var(--ease-apple, ease);
}
.drop-kind svg { width: 20px; height: 20px; margin-bottom: 2px; }
.drop-kind-label { font-size: 12.5px; font-weight: 600; color: hsl(var(--foreground)); }
.drop-kind-ext { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-apple-mono, monospace); font-size: 10.5px; }
.drop-kind.hinted {
  color: var(--tahoe-accent-text, hsl(var(--primary)));
  background: var(--tahoe-accent-soft, hsl(var(--primary) / 0.1));
  box-shadow: inset 0 0 0 1.5px var(--tahoe-accent-border, hsl(var(--primary) / 0.4));
  transform: translateY(-2px);
}

@media (max-width: 560px) {
  .drop-kinds { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

.drop-fade-enter-active, .drop-fade-leave-active { transition: opacity var(--dur-fast, 140ms) ease-out; }
.drop-fade-enter-from, .drop-fade-leave-to { opacity: 0; }

@keyframes drop-bob { to { transform: translateY(-4px); } }
@keyframes drop-breathe { 50% { border-color: hsl(var(--primary) / 0.6); } }
@media (prefers-reduced-motion: reduce) {
  .drop-zone, .drop-icon { animation: none; }
}
</style>
