<script setup lang="ts">
import { computed, ref, type Component } from 'vue'
import {
  Ban,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  Copy,
  FileText,
  Languages,
  LoaderCircle,
  MessageCircleQuestion,
  RotateCw,
  ShieldAlert,
  SquareTerminal,
  Wrench
} from 'lucide-vue-next'
import type { TimelineItem, ZhSegment } from '../../../shared/types'
import MarkdownView from './MarkdownView.vue'
import PromptImages from './PromptImages.vue'
import { withoutImageMarkers } from '../step-groups'
import { AGENT_NAMES } from '../welcome'

const props = defineProps<{ item: TimelineItem; language?: 'zh' | 'bilingual' | 'original' }>()
const emit = defineEmits<{ retry: [eventId: string]; openFile: [target: string]; fileMenu: [target: string] }>()

const STATE: Record<string, { label: string; tone: string }> = {
  unknown: { label: '结果未知', tone: 'secondary' },
  running: { label: '进行中', tone: 'info pulse' },
  completed: { label: '已结束', tone: 'success' },
  failed: { label: '失败', tone: 'destructive' },
  'waiting-user': { label: '等待你操作', tone: 'warning pulse' },
  cancelled: { label: '已拒绝/取消', tone: 'destructive' }
}
const TURN_STATE: Record<string, string> = {
  running: '处理中',
  completed: '已完成',
  cancelled: '被中断',
  failed: '失败',
  unknown: ''
}
const KIND_ICON: Record<string, Component> = {
  'file-operation': FileText,
  command: SquareTerminal,
  tool: Wrench,
  question: MessageCircleQuestion,
  approval: ShieldAlert,
  error: CircleAlert
}
const TECH_LABEL: Record<string, string> = {
  command: '命令',
  fullCommand: '完整命令',
  cwd: '工作目录',
  path: '路径',
  movePath: '目标路径',
  exitCode: '退出码',
  tool: '工具',
  server: '服务',
  url: '网址',
  query: '关键词',
  pattern: '模式',
  scope: '范围',
  notification_type: '通知类型'
}

const ev = computed(() => props.item.event)
const tr = computed(() => props.item.translation)
const showOriginal = ref(false)
const bilingual = computed(() => props.language === 'bilingual')
const messageBody = computed(() => props.language === 'original' ? ev.value.originalText : translatedText.value ?? ev.value.originalText)
/** First line of the original, shown under the translation in Chinese mode. */
const originalPreview = computed(() => ev.value.originalText.trim().split(/\r?\n/).find((l) => l.trim())?.replace(/[#*`>_]/g, '').trim() ?? '')
const isText = computed(() => ev.value.kind === 'message' || ev.value.kind === 'final')
const isTurn = computed(() => ev.value.kind === 'turn')
// Only real Codex turns (they carry the upstream turn id) are the user's questions; dividers are not.
const prompt = computed(() => (isTurn.value && ev.value.upstreamId ? ev.value.originalText.trim() : ''))
const translatedText = computed(() => (isText.value && tr.value.status === 'success' ? (tr.value.segments ?? []).map((s) => s.v).join('') : undefined))
/**
 * Chinese line of a question bubble: what the user typed in the composer, or the translation of an
 * English question typed directly in the Codex window. Undefined = single line (already Chinese,
 * or no translation available).
 */
const promptZh = computed(() => {
  if (!prompt.value) return undefined
  if (props.item.userSource) return props.item.userSource
  const t = tr.value
  // The CLI's "[Image #1]" markers stay in the English line (exactly as received), not in the Chinese one.
  return t.status === 'success' && t.tier !== 'T0' ? withoutImageMarkers((t.segments ?? []).map((s) => s.v).join('')) : undefined
})
const promptTranslating = computed(() => !!prompt.value && !promptZh.value && (tr.value.status === 'translating' || tr.value.status === 'queued'))
const time = computed(() => new Date(ev.value.observedAt).toLocaleTimeString('zh-CN', { hour12: false }))
const technical = computed(() => Object.entries(ev.value.technical ?? {}))
const hasDetails = computed(() => technical.value.length > 0 || ev.value.output !== undefined || !!ev.value.originalText || !!ev.value.note?.length)

const stepIcon = computed<Component>(() => {
  const s = ev.value.executionState
  if (s === 'waiting-user') return ShieldAlert
  if (s === 'running') return LoaderCircle
  if (s === 'cancelled') return Ban
  return KIND_ICON[ev.value.kind] ?? CircleDashed
})

const copy = (s: string): Promise<void> => navigator.clipboard.writeText(s)
const segKey = (s: ZhSegment, i: number): string => `${i}-${s.t}`
</script>

<template>
  <!-- Question and its original share the same bubble. -->
  <div v-if="isTurn && ev.upstreamId && (prompt || ev.images?.length)" class="tl-turn" :data-turn="ev.id">
    <PromptImages v-if="ev.images?.length" :session-id="ev.sessionId" :event-id="ev.id" :images="ev.images" />
    <div v-if="prompt" class="bubble">
      <span v-if="bilingual" class="bilingual-label">{{ promptZh ? (item.userSource ? '中文原稿' : '中文译文') : '原文' }}</span>
      <MarkdownView class="zh" :lang="bilingual ? (promptZh ? 'zh-CN' : '') : undefined" :source="language === 'original' ? prompt : promptZh || prompt" />
      <template v-if="promptZh && (bilingual || !language)">
        <span v-if="bilingual" class="bilingual-label bilingual-label-original">原文</span>
        <MarkdownView :class="{ en: !language }" :lang="bilingual ? '' : undefined" :source="prompt" />
      </template>
      <div v-if="promptTranslating" class="pending">翻译中…</div>
    </div>
    <div class="meta">
      <span>你</span>
      <span v-if="TURN_STATE[ev.executionState]">· {{ TURN_STATE[ev.executionState] }}</span>
      <span>· {{ time }}</span>
    </div>
  </div>

  <!-- Turn without a captured prompt, or a session notice -->
  <div v-else-if="isTurn" class="tl-divider">
    <template v-for="(s, i) in tr.segments ?? []" :key="segKey(s, i)">{{ s.v }}</template>
    <span>· {{ time }}</span>
  </div>

  <!-- Agent prose with both versions together in bilingual mode. -->
  <article v-else-if="isText" class="tl-message" :class="{ final: ev.kind === 'final', progress: ev.progress }" :title="`${AGENT_NAMES[ev.agent]} · ${ev.kind === 'final' ? '最终回答' : '说明'} · ${time}`">
    <span v-if="bilingual" class="bilingual-label">{{ translatedText === undefined ? '原文' : '中文译文' }}</span>
    <MarkdownView class="body" :class="{ untranslated: translatedText === undefined }" :lang="bilingual ? (translatedText === undefined ? '' : 'zh-CN') : undefined" :source="messageBody" preview-links @open-file="emit('openFile', $event)" @file-menu="emit('fileMenu', $event)" />
    <template v-if="translatedText !== undefined && language !== 'original'">
      <span v-if="bilingual" class="bilingual-label bilingual-label-original">原文</span>
      <MarkdownView v-if="showOriginal || bilingual" class="body" :class="{ 'original-full': !bilingual }" :lang="bilingual ? '' : undefined" :source="ev.originalText" preview-links @open-file="emit('openFile', $event)" @file-menu="emit('fileMenu', $event)" />
      <button v-else type="button" class="original-line" title="显示英文原文" @click="showOriginal = true">
        <span>{{ originalPreview }}</span><ChevronRight />
      </button>
    </template>
    <div class="msg-actions">
      <button type="button" class="act" @click="copy(messageBody)"><Copy />复制</button>
      <button v-if="translatedText !== undefined && (!language || language === 'zh')" type="button" class="act" @click="showOriginal = !showOriginal"><Languages />{{ showOriginal ? '收起原文' : '原文' }}</button>
      <button v-if="tr.status === 'on-demand'" type="button" class="act strong" title="连接前的历史消息不自动翻译：只翻译你要读的部分" @click="emit('retry', ev.id)"><Languages />翻译</button>
      <button v-if="tr.status === 'failed'" type="button" class="act keep" :title="tr.reason" @click="emit('retry', ev.id)"><RotateCw />重试</button>
      <span v-if="tr.status === 'translating' || tr.status === 'queued'" class="act-note pulse-text">{{ tr.status === 'queued' ? '等待翻译…' : '翻译中…' }}</span>
      <span v-else-if="tr.status === 'failed'" class="act-note err">翻译失败：{{ tr.reason }}</span>
      <span v-else-if="tr.status === 'skipped' && tr.reason" class="act-note on-hover">{{ tr.reason }}</span>
    </div>
  </article>

  <!-- The operation itself is the disclosure control. -->
  <component
    v-else
    :is="hasDetails ? 'details' : 'div'"
    class="tl-step"
    :class="`state-${ev.executionState}`"
    :open="hasDetails && ev.executionState === 'waiting-user' ? true : undefined"
  >
    <component :is="hasDetails ? 'summary' : 'div'" class="step-line" :title="hasDetails ? undefined : time">
      <component :is="stepIcon" class="step-icon" :class="{ spin: ev.executionState === 'running' }" aria-hidden="true" />
      <span class="step-title">
        <template v-for="(s, i) in tr.segments ?? []" :key="segKey(s, i)">
          <code v-if="s.t === 'code'">{{ s.v }}</code>
          <span v-else-if="s.t === 'en'" class="en">“{{ s.v }}”</span>
          <span v-else>{{ s.v }}</span>
        </template>
        <span v-if="!tr.segments?.length">{{ ev.originalText }}</span>
      </span>
      <span v-if="ev.executionState !== 'completed'" class="badge" :class="STATE[ev.executionState].tone"><span class="dot" />{{ STATE[ev.executionState].label }}</span>
      <ChevronRight v-if="hasDetails" class="step-chevron" aria-hidden="true" />
    </component>
    <div v-if="hasDetails" class="step-details">
      <div v-if="ev.note" class="note">
        <template v-for="(s, i) in ev.note" :key="segKey(s, i)">
          <code v-if="s.t === 'code'">{{ s.v }}</code>
          <span v-else-if="s.t === 'en'" class="en">“{{ s.v }}”</span>
          <span v-else>{{ s.v }}</span>
        </template>
      </div>
      <div v-if="technical.length" class="kv">
        <template v-for="[k, v] in technical" :key="k">
          <span class="k">{{ TECH_LABEL[k] ?? k }}</span>
          <code>{{ v }}</code>
          <button type="button" class="btn btn-ghost btn-xs" title="复制原样内容" @click="copy(v)"><Copy /></button>
        </template>
      </div>
      <pre v-if="ev.output !== undefined">{{ ev.output }}</pre>
      <pre v-else-if="ev.originalText && !technical.length">{{ ev.originalText }}</pre>
      <div class="step-meta">{{ time }}<span v-if="ev.outputTruncated"> · 输出已截断</span></div>
    </div>
  </component>
</template>
