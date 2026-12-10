<script setup lang="ts">
// What is running right now. The full list lives in the sidebar; this pane only answers
// "what needs my attention" and shows where the sessions come from.
import { ChevronRight, Inbox, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import type { Agent } from '../../../shared/types'
import { AGENT_NAMES, formatExactTime, timeAgo, type RecentEntry } from '../welcome'
import { PROVIDER_ICONS } from '../provider-icons'

defineProps<{
  entries: RecentEntry[]
  counts: Record<'all' | Agent, number>
  sourceFilter: Agent | null
  loading: boolean
  refreshing: boolean
  error: string
  now: number
}>()
const emit = defineEmits<{ open: [entry: RecentEntry]; refresh: []; 'update:sourceFilter': [filter: Agent | null] }>()

const sources: Array<{ id: Agent | null; label: string }> = [
  { id: null, label: '全部' },
  { id: 'codex', label: AGENT_NAMES.codex },
  { id: 'claude', label: AGENT_NAMES.claude },
  { id: 'antigravity', label: AGENT_NAMES.antigravity },
  { id: 'pi', label: AGENT_NAMES.pi }
]
const working = (entry: RecentEntry): boolean => entry.activity === 'working'
</script>

<template>
  <section class="home-surface" aria-label="正在进行的会话">
    <div class="home-scroll">
      <div class="home-container">
        <header class="home-header">
          <div class="home-title-block">
            <div class="home-eyebrow">
              <span class="home-live-dot" :class="{ syncing: refreshing }" aria-hidden="true" />
              <span>本机只读 · 自动同步</span>
              <span class="home-eyebrow-sep" aria-hidden="true">·</span>
              <span>近 3 天记录</span>
            </div>
            <div class="home-title-row">
              <h1 class="home-title">{{ sourceFilter ? `${AGENT_NAMES[sourceFilter]} 会话` : '正在进行' }}</h1>
              <span v-if="!loading" class="home-count-summary">{{ entries.length }} 个进行中 · 共 {{ counts[sourceFilter ?? 'all'] }} 个会话</span>
            </div>
          </div>
          <div class="home-header-actions">
            <button type="button" class="home-refresh-btn" :disabled="refreshing" aria-label="刷新会话列表" @click="emit('refresh')">
              <RefreshCw :class="{ spin: refreshing }" aria-hidden="true" />
              <span>刷新</span>
            </button>
          </div>
        </header>

        <div class="home-source-tabs" role="group" aria-label="按来源筛选">
          <button
            v-for="source in sources"
            :key="source.id ?? 'all'"
            type="button"
            class="home-source-tab"
            :class="{ active: sourceFilter === source.id }"
            :data-agent="source.id ?? 'all'"
            :aria-pressed="sourceFilter === source.id"
            @click="emit('update:sourceFilter', source.id)"
          >
            <span v-if="source.id" class="source-dot" aria-hidden="true" />
            <span>{{ source.label }}</span>
            <span class="source-count">{{ counts[source.id ?? 'all'] }}</span>
          </button>
        </div>

        <div v-if="error" class="home-error" role="status">
          <TriangleAlert aria-hidden="true" />
          <span class="home-error-text">{{ error }}</span>
          <button type="button" class="btn btn-outline btn-xs" @click="emit('refresh')">重试</button>
        </div>

        <div v-if="loading && !entries.length && !error" class="home-skeletons" aria-busy="true" aria-label="正在查找本机会话">
          <div v-for="n in 2" :key="n" class="home-skeleton-row">
            <span class="sk-avatar" />
            <span class="sk-lines"><span class="sk-title" /><span class="sk-meta" /></span>
            <span class="sk-time" />
          </div>
        </div>

        <div v-else-if="entries.length" class="home-groups">
          <section class="home-group kind-active">
            <div class="home-group-list">
              <article
                v-for="entry in entries"
                :key="entry.key"
                class="session-row"
                :data-agent="entry.agent"
                :data-activity="entry.activity ?? 'idle'"
              >
                <div class="session-avatar" :data-agent="entry.agent" :data-activity="entry.activity ?? 'idle'" aria-hidden="true">
                  <img class="provider-icon" :data-agent="entry.agent" :src="PROVIDER_ICONS[entry.agent]" alt="" />
                  <span class="avatar-status-dot" :data-activity="entry.activity" />
                </div>
                <div class="session-body">
                  <div class="session-top">
                    <button type="button" class="session-title-btn" :data-session-key="entry.key" :title="entry.title" @click="emit('open', entry)">
                      <span class="session-title">{{ entry.title }}</span>
                    </button>
                    <span v-if="working(entry)" class="session-pill working"><span class="pulse-dot" aria-hidden="true" />正在运行</span>
                    <span v-else class="session-pill waiting"><span class="pulse-dot" aria-hidden="true" />等待你操作</span>
                  </div>
                  <p v-if="entry.subtitle" class="session-subtitle">{{ entry.subtitle }}</p>
                  <div class="session-meta">
                    <span class="session-agent-tag" :data-agent="entry.agent">{{ AGENT_NAMES[entry.agent] }}</span>
                    <span v-if="entry.origin" class="session-origin" :title="entry.rawOrigin && entry.rawOrigin !== entry.origin ? entry.rawOrigin : undefined">{{ entry.origin }}</span>
                    <span v-if="entry.folder" class="session-folder-chip" :title="entry.cwd"><span>{{ entry.folder }}</span></span>
                  </div>
                </div>
                <div class="session-end">
                  <time class="session-time" :data-activity="entry.activity" :title="formatExactTime(entry.at)">{{ timeAgo(entry.at, now) }}</time>
                  <ChevronRight class="session-chevron" aria-hidden="true" />
                </div>
              </article>
            </div>
          </section>
        </div>

        <div v-else-if="!error" class="home-empty">
          <span class="home-empty-icon" aria-hidden="true"><Inbox /></span>
          <h2>暂时没有进行中的会话</h2>
          <p>在 Codex、Claude Code、Antigravity 或 Pi CLI 里开始任务后，这里会实时出现；左侧列表可以回看最近的会话。</p>
          <p class="home-empty-hint">按 <kbd>?</kbd> 查看键盘操作，<kbd>Ctrl</kbd> + <kbd>K</kbd> 筛选会话。</p>
        </div>
      </div>
    </div>
  </section>
</template>
