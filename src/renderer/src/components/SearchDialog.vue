<script setup lang="ts">
// Full-text search over the conversations on this machine (Ctrl+Shift+F).
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { LoaderCircle, Search, TriangleAlert, X } from 'lucide-vue-next'
import type { SearchHit } from '../../../shared/types'
import { AGENT_NAMES, formatExactTime } from '../welcome'

const emit = defineEmits<{ close: []; open: [payload: { hit: SearchHit; query: string }] }>()

const input = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const query = ref('')
const hits = ref<SearchHit[]>([])
const loading = ref(false)
const failure = ref('')
const progress = ref('')
const current = ref(0)
let request = 0
let timer: ReturnType<typeof setTimeout> | undefined

const ROLE: Record<SearchHit['role'], string> = { question: '提问', answer: '回答', step: '步骤' }

interface Group {
  key: string
  agent: SearchHit['agent']
  id: string
  title: string
  cwd: string
  updatedAt: number
  hits: Array<{ hit: SearchHit; index: number }>
}
const groups = computed<Group[]>(() => {
  const out: Group[] = []
  hits.value.forEach((hit, index) => {
    const key = `${hit.agent}:${hit.id}`
    const group = out.find((candidate) => candidate.key === key)
    if (group) group.hits.push({ hit, index })
    else out.push({ key, agent: hit.agent, id: hit.id, title: hit.title || hit.preview || '（无标题）', cwd: hit.cwd, updatedAt: hit.updatedAt, hits: [{ hit, index }] })
  })
  return out
})

async function run(text: string, id: number): Promise<void> {
  try {
    const result = await window.act.searchSessions(text)
    if (id !== request) return
    if (!result.ok) {
      failure.value = result.error
    } else {
      hits.value = result.hits
      progress.value = result.indexed > 0 ? `已读取 ${result.scanned} 个会话（新增索引 ${result.indexed} 个）` : `已搜索 ${result.scanned} 个会话`
    }
  } catch (err) {
    if (id === request) failure.value = String(err)
  } finally {
    if (id === request) loading.value = false
  }
}

watch(query, (value) => {
  clearTimeout(timer)
  const id = ++request
  const text = value.trim()
  hits.value = []
  current.value = 0
  progress.value = ''
  failure.value = ''
  loading.value = text.length >= 2
  if (loading.value) timer = setTimeout(() => void run(text, id), 300)
})
onUnmounted(() => {
  clearTimeout(timer)
  request++
})

function move(step: number): void {
  if (!hits.value.length) return
  current.value = (current.value + step + hits.value.length) % hits.value.length
  void nextTick(() => list.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
}

function open(index: number): void {
  const hit = hits.value[index]
  if (hit) emit('open', { hit, query: query.value.trim() })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'ArrowDown') { event.preventDefault(); move(1) }
  else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1) }
  else if (event.key === 'Enter') { event.preventDefault(); open(current.value) }
}

function parts(text: string): Array<{ text: string; hit: boolean }> {
  const needle = query.value.trim().toLowerCase()
  if (!needle) return [{ text, hit: false }]
  const out: Array<{ text: string; hit: boolean }> = []
  let rest = text
  for (;;) {
    const at = rest.toLowerCase().indexOf(needle)
    if (at < 0) { out.push({ text: rest, hit: false }); return out }
    if (at) out.push({ text: rest.slice(0, at), hit: false })
    out.push({ text: rest.slice(at, at + needle.length), hit: true })
    rest = rest.slice(at + needle.length)
  }
}

onMounted(() => input.value?.focus())
</script>

<template>
  <div class="overlay" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section class="dialog search-dialog" role="dialog" aria-modal="true" aria-labelledby="search-title">
      <header class="dialog-header">
        <h2 id="search-title">全文搜索</h2>
        <p>搜索所有来源的最近会话，范围包括提问、回答和步骤说明。</p>
      </header>
      <button type="button" class="btn btn-ghost btn-icon dialog-close" aria-label="关闭搜索" @click="emit('close')"><X /></button>

      <div class="search-field">
        <Search class="search-field-icon" aria-hidden="true" />
        <input
          ref="input"
          v-model="query"
          class="search-field-input"
          type="search"
          placeholder="输入至少两个字…"
          aria-label="搜索会话正文"
          @keydown="onKeydown"
        />
        <LoaderCircle v-if="loading" class="spin search-field-icon" aria-hidden="true" />
      </div>

      <p v-if="failure" class="search-status err" role="status"><TriangleAlert aria-hidden="true" />{{ failure }}</p>
      <p v-else-if="progress" class="search-status" role="status">{{ hits.length ? progress : `没有匹配的会话内容 · ${progress}` }}</p>

      <div ref="list" class="search-results" role="listbox" aria-label="搜索结果">
        <div v-for="group in groups" :key="group.key" class="search-group">
          <div class="search-group-head">
            <span class="search-group-title" :title="group.title">{{ group.title }}</span>
            <span class="side-tag">{{ AGENT_NAMES[group.agent] }}</span>
            <time class="search-group-time" :title="formatExactTime(group.updatedAt)">{{ formatExactTime(group.updatedAt) }}</time>
          </div>
          <button
            v-for="{ hit, index } in group.hits"
            :key="index"
            type="button"
            role="option"
            class="search-hit"
            :aria-selected="current === index"
            :class="{ active: current === index }"
            @mouseenter="current = index"
            @click="open(index)"
          >
            <span class="search-hit-role" :data-role="hit.role">{{ ROLE[hit.role] }}</span>
            <span class="search-hit-text"><template v-for="(part, i) in parts(hit.snippet)" :key="i"><mark v-if="part.hit">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
          </button>
        </div>
      </div>
      <footer class="search-footer">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 打开并定位</span>
        <span><kbd>Esc</kbd> 关闭</span>
      </footer>
    </section>
  </div>
</template>
