<script setup lang="ts">
// The one session list: search, filters and the grouped rows. Always mounted, so the list and the
// open conversation stay side by side (the overview pane only shows what is running right now).
import { computed, ref } from 'vue'
import { Folder, LoaderCircle, Search, X } from 'lucide-vue-next'
import { AGENT_NAMES, compactTimeAgo, formatExactTime, isEntryBusy, timeAgo, type RecentEntry, type SessionGroup } from '../welcome'
import { PROVIDER_ICONS } from '../provider-icons'
import { isTypingTarget, nextRowIndex } from '../shortcuts'

const props = defineProps<{
  groups: SessionGroup[]
  activeKey: string
  openKeys: ReadonlySet<string>
  openingKey: string
  query: string
  groupMode: 'time' | 'project'
  onlyActive: boolean
  showAutomated: boolean
  automatedCount: number
  projects: Array<{ key: string; label: string }>
  projectFilter: string
  now: number
}>()
const emit = defineEmits<{
  open: [entry: RecentEntry]
  'update:query': [value: string]
  'update:groupMode': [mode: 'time' | 'project']
  'update:onlyActive': [value: boolean]
  'update:showAutomated': [value: boolean]
  'update:projectFilter': [value: string]
}>()

const root = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const rows = computed(() => props.groups.flatMap((group) => group.entries))

function focusSearch(): void {
  searchEl.value?.focus()
  searchEl.value?.select()
}

function clearSearch(): void {
  emit('update:query', '')
  focusSearch()
}

function escapeSearch(event: KeyboardEvent): void {
  if (!props.query) return
  event.stopPropagation()
  emit('update:query', '')
}

function focusEntry(key: string): void {
  const target = root.value?.querySelector<HTMLButtonElement>(`[data-session-key="${CSS.escape(key)}"]`) ?? searchEl.value
  target?.focus()
}

/** Arrow keys and j/k move between rows, so the list does not need a Tab press per session. */
function onListKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return
  const buttons = [...(root.value?.querySelectorAll<HTMLButtonElement>('.side-row-main') ?? [])]
  const next = nextRowIndex(buttons.findIndex((button) => button === document.activeElement), event.key, buttons.length)
  if (next < 0) return
  event.preventDefault()
  buttons[next].focus()
}

defineExpose({ focusSearch, focusEntry })
</script>

<template>
  <aside ref="root" class="sidebar" aria-label="会话列表" @keydown="onListKeydown">
    <div class="side-search">
      <Search class="side-search-icon" aria-hidden="true" />
      <input
        ref="searchEl"
        class="side-search-input"
        type="search"
        :value="query"
        placeholder="筛选会话…"
        aria-label="筛选会话"
        @input="emit('update:query', ($event.target as HTMLInputElement).value)"
        @keydown.esc="escapeSearch"
      />
      <button v-if="query" type="button" class="side-search-clear" aria-label="清除搜索" @click="clearSearch"><X /></button>
    </div>

    <div class="side-controls">
      <div class="side-switch" role="group" aria-label="分组方式">
        <button type="button" :class="{ active: groupMode === 'time' }" :aria-pressed="groupMode === 'time'" @click="emit('update:groupMode', 'time')">时间</button>
        <button type="button" :class="{ active: groupMode === 'project' }" :aria-pressed="groupMode === 'project'" @click="emit('update:groupMode', 'project')">项目</button>
      </div>
      <div class="side-filters" role="group" aria-label="会话筛选">
        <button type="button" class="side-filter" :aria-pressed="onlyActive" title="只看正在运行或等待操作的会话" @click="emit('update:onlyActive', !onlyActive)">进行中</button>
        <button type="button" class="side-filter" :aria-pressed="showAutomated" title="显示自动运行记录" :aria-label="automatedCount ? `显示自动运行（${automatedCount} 条）` : '显示自动运行'" @click="emit('update:showAutomated', !showAutomated)">
          自动<span v-if="automatedCount" class="side-filter-count">{{ automatedCount }}</span>
        </button>
      </div>
    </div>

    <select
      v-if="groupMode === 'project' && (projects.length > 1 || projectFilter)"
      class="side-project"
      :value="projectFilter"
      aria-label="按项目筛选"
      @change="emit('update:projectFilter', ($event.target as HTMLSelectElement).value)"
    >
      <option value="">全部项目（{{ projects.length }}）</option>
      <option v-for="project in projects" :key="project.key" :value="project.key">{{ project.label }}</option>
    </select>

    <div class="side-list">
      <section v-for="group in groups" :key="group.id" class="side-session-group" :aria-label="group.label">
        <div class="side-group-head" role="heading" aria-level="2" :title="group.meta">
          <Folder v-if="group.kind === 'project'" class="side-group-folder" aria-hidden="true" />
          <span class="side-group-label">{{ group.label }}</span>
          <span class="side-group-count">{{ group.entries.length }}</span>
        </div>
        <div v-for="entry in group.entries" :key="entry.key" class="side-row" :class="{ active: activeKey === entry.key, following: openKeys.has(entry.key) && activeKey !== entry.key }" :data-agent="entry.agent">
          <button
            type="button"
            class="side-row-main"
            :data-session-key="entry.key"
            :title="`${entry.title}\n${AGENT_NAMES[entry.agent]} · ${entry.folder} · ${formatExactTime(entry.at)}`"
            :aria-current="activeKey === entry.key ? 'true' : undefined"
            :aria-busy="openingKey === entry.key"
            @click="emit('open', entry)"
          >
            <span class="side-row-icon" :data-agent="entry.agent">
              <img class="provider-icon" :data-agent="entry.agent" :src="PROVIDER_ICONS[entry.agent]" :alt="AGENT_NAMES[entry.agent]" />
              <LoaderCircle v-if="openingKey === entry.key" class="side-row-indicator spin" role="img" aria-label="正在打开" />
              <span v-else-if="isEntryBusy(entry)" class="side-row-indicator" :data-activity="entry.activity" role="img"
                :aria-label="entry.activity === 'working' ? '正在运行' : '等待你操作'"
                :title="entry.activity === 'working' ? '正在运行' : '等待你操作'" />
            </span>
            <span class="side-row-title">{{ entry.title }}</span>
            <time class="side-row-time" :datetime="new Date(entry.at).toISOString()" :aria-label="timeAgo(entry.at, now)">{{ compactTimeAgo(entry.at, now) }}</time>
          </button>
        </div>
      </section>
      <p v-if="!rows.length" class="side-empty">没有匹配的会话</p>
    </div>
  </aside>
</template>
