<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Copy, X } from 'lucide-vue-next'
import type { BackgroundCommand, BackgroundCommandStatus } from '../../../shared/types'

const props = defineProps<{ sessionId: string; projectDir: string; commands: BackgroundCommand[]; now: number }>()
const emit = defineEmits<{ close: [] }>()
const selectedId = ref('')
const selected = computed(() => props.commands.find((command) => command.id === selectedId.value) ?? props.commands[0])
const output = ref<{ text: string; truncated: boolean } | null>(null)
const loading = ref(false)
const copied = ref(false)
const closeButton = ref<HTMLButtonElement>()
const dialog = ref<HTMLElement>()
const widthKey = 'act.backgroundDialogWidth'
const heightKey = 'act.backgroundDialogHeight'
const width = ref(Number(localStorage.getItem(widthKey)) || 1280)
const height = ref(Number(localStorage.getItem(heightKey)) || 860)
let drag: { pointerId: number; x: number; y: number; width: number; height: number } | undefined
onMounted(() => closeButton.value?.focus())
const labels: Record<BackgroundCommandStatus, string> = {
  running: '运行中', completed: '已完成', failed: '失败', cancelled: '已停止', unknown: '状态未知'
}

function elapsed(command: BackgroundCommand): string {
  const seconds = Math.max(0, Math.floor(((command.endedAt ?? props.now) - command.startedAt) / 1000))
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

watch([() => props.sessionId, () => selected.value?.id, () => selected.value?.status], ([sessionId, taskId, status], previous, onCleanup) => {
  if (!taskId) return
  if (previous?.[0] !== sessionId || previous?.[1] !== taskId) {
    output.value = null
    loading.value = true
    copied.value = false
  }
  let cancelled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => { cancelled = true; clearTimeout(timer) })
  const refresh = async (): Promise<void> => {
    const result = await window.act.readBackgroundOutput(sessionId, taskId).catch(() => null)
    if (cancelled) return
    output.value = result
    loading.value = false
    if (status === 'running') timer = setTimeout(refresh, 1000)
  }
  void refresh()
}, { immediate: true })

async function copyCommand(command: string): Promise<void> {
  await navigator.clipboard.writeText(command)
  if (selected.value?.command === command) copied.value = true
}

function startResize(event: PointerEvent): void {
  if (event.button !== 0 || drag || !dialog.value) return
  drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, width: dialog.value.offsetWidth, height: dialog.value.offsetHeight }
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function moveResize(event: PointerEvent): void {
  if (!drag || drag.pointerId !== event.pointerId) return
  // The dialog stays centered, so each edge moves by half the change in size.
  width.value = drag.width + 2 * (event.clientX - drag.x)
  height.value = drag.height + 2 * (event.clientY - drag.y)
}

function saveSize(): void {
  if (!dialog.value) return
  width.value = dialog.value.offsetWidth
  height.value = dialog.value.offsetHeight
  localStorage.setItem(widthKey, String(width.value))
  localStorage.setItem(heightKey, String(height.value))
}

function endResize(event: PointerEvent): void {
  if (drag?.pointerId !== event.pointerId) return
  drag = undefined
  saveSize()
}

async function resizeWithKey(event: KeyboardEvent): Promise<void> {
  if (!dialog.value || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  const step = 24
  width.value = dialog.value.offsetWidth + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0)
  height.value = dialog.value.offsetHeight + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0)
  await nextTick()
  saveSize()
}

function resetSize(): void {
  width.value = 1280
  height.value = 860
  localStorage.removeItem(widthKey)
  localStorage.removeItem(heightKey)
}
</script>

<template>
  <div class="overlay" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="dialog bg-commands" :style="{ '--bg-width': width + 'px', '--bg-height': height + 'px' }" role="dialog" aria-modal="true" aria-labelledby="bg-commands-title">
      <header class="dialog-header">
        <h2 id="bg-commands-title">后台命令</h2>
        <p>如需停止，请回到 Claude 终端，使用 /tasks 管理。</p>
      </header>
      <button ref="closeButton" type="button" class="btn btn-ghost btn-icon dialog-close" aria-label="关闭后台命令" @click="emit('close')"><X /></button>
      <div class="bg-commands-body">
        <div class="bg-command-list" aria-label="后台命令列表">
          <button v-for="command in commands" :key="command.id" type="button" :class="{ active: selected?.id === command.id }" :aria-pressed="selected?.id === command.id" @click="selectedId = command.id">
            <strong :title="command.title">{{ command.title }}</strong>
            <small><span class="bg-status-dot" :data-status="command.status" />{{ labels[command.status] }} · {{ elapsed(command) }}</small>
            <small>{{ new Date(command.startedAt).toLocaleString('zh-CN', { hour12: false }) }}</small>
          </button>
        </div>
        <div v-if="selected" class="bg-command-details">
          <div class="bg-command-label">
            <span>命令</span>
            <button type="button" class="btn btn-ghost btn-xs" @click="copyCommand(selected.command)"><Copy />{{ copied ? '已复制' : '复制命令' }}</button>
          </div>
          <pre class="bg-command-code">{{ selected.command }}</pre>
          <div class="bg-command-label">文件夹</div>
          <div class="bg-command-cwd">{{ selected.cwd ?? projectDir }}</div>
          <div class="bg-command-label bg-output-label">输出<span v-if="output?.truncated">显示最后 64 KB</span></div>
          <pre v-if="output?.text" class="bg-output">{{ output.text }}</pre>
          <p v-else class="bg-output bg-output-empty muted">{{ loading ? '正在读取输出…' : output ? '命令暂未产生输出' : '暂无可读取的本地输出' }}</p>
        </div>
      </div>
      <button
        type="button"
        class="bg-resize-handle"
        aria-label="调整后台命令窗口大小"
        title="拖动或使用方向键调整大小，双击恢复默认"
        @pointerdown="startResize"
        @pointermove="moveResize"
        @pointerup="endResize"
        @pointercancel="endResize"
        @lostpointercapture="endResize"
        @keydown="resizeWithKey"
        @dblclick="resetSize"
      />
    </section>
  </div>
</template>
