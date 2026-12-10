<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, type Component } from 'vue'
import { Check, Copy, Eye, EyeOff, Info, Languages, LoaderCircle, MonitorCog, PlugZap, Trash2, X } from 'lucide-vue-next'
import type { AppInfo, TranslationSettingsView } from '../../../shared/types'
import appIcon from '../../../../resources/icon.png'
import { loadTextSize, saveTextSize, TEXT_SIZES } from '../display-prefs'
import { describeIpcError } from '../ipc-error'
import { appearanceColor, DEFAULT_APPEARANCE_THEME, loadAppearance, saveAppearance, type AppearanceMode, type AppearanceTheme } from '../appearance'

const props = defineProps<{ info: AppInfo | null }>()
const emit = defineEmits<{ close: [] }>()

type Page = 'translation' | 'display' | 'about'
const PAGES: Array<{ id: Page; label: string; icon: Component }> = [
  { id: 'translation', label: '翻译服务', icon: Languages },
  { id: 'display', label: '外观与字体', icon: MonitorCog },
  { id: 'about', label: '关于与环境', icon: Info }
]
const PAGE_TITLES: Record<Page, string> = {
  translation: '翻译服务与缓存',
  display: '外观与阅读排版',
  about: '关于 AI Coding Translator'
}
const page = ref<Page>('translation')
const closeButton = ref<HTMLButtonElement | null>(null)

// ---------- translation ----------
const current = ref<TranslationSettingsView | null>(null)
const enabled = ref(false)
const baseUrl = ref('')
const model = ref('')
const apiKey = ref('') // write-only: cleared after saving, never filled from storage
const showKey = ref(false)
const removeKey = ref(false)
const status = ref('')
const error = ref('')
const busy = ref(false)

const PRESETS = [
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { label: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { label: '本机 Ollama', baseUrl: 'http://localhost:11434/v1' }
]

const serviceLabel = computed(() => {
  const saved = current.value
  if (!saved) return error.value ? '翻译配置不可用' : '正在读取翻译配置…'
  return saved.enabled ? saved.model || '待配置模型' : '远程翻译已关'
})

const host = computed(() => {
  try {
    return new URL(baseUrl.value).host
  } catch {
    return ''
  }
})

onMounted(async () => {
  closeButton.value?.focus()
  try {
    const s = await window.act.getTranslationSettings()
    current.value = s
    enabled.value = s.enabled
    baseUrl.value = s.baseUrl
    model.value = s.model
  } catch (e) {
    error.value = describeIpcError(e)
  }
})

/** Every action re-enables the buttons and shows a reason, whatever happens. */
async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
  error.value = ''
  busy.value = true
  try {
    return await action()
  } catch (e) {
    status.value = ''
    error.value = describeIpcError(e)
    return undefined
  } finally {
    busy.value = false
  }
}

async function save(): Promise<boolean> {
  status.value = '正在保存…'
  const r = await run(() =>
    window.act.saveTranslationSettings({
      enabled: enabled.value,
      baseUrl: baseUrl.value,
      model: model.value,
      apiKey: removeKey.value ? '' : apiKey.value ? apiKey.value : undefined
    })
  )
  if (!r) return false
  if (!r.ok) {
    status.value = ''
    error.value = r.error
    return false
  }
  // Clear the typed key only after it was stored, so a failure does not force retyping.
  apiKey.value = ''
  showKey.value = false
  removeKey.value = false
  current.value = r.settings
  status.value = '已保存'
  return true
}

async function test(): Promise<void> {
  if (!(await save())) return
  status.value = '正在测试连接…（最长约 60 秒）'
  const r = await run(() => window.act.testTranslation())
  if (!r) return
  if (r.ok) status.value = `连接成功（以下只是固定测试句的翻译，与你的项目无关）\n测试句：${r.sample}\n译文：${r.translated}`
  else {
    status.value = ''
    error.value = `测试失败：${r.error}`
  }
}

const cacheNote = ref('')
async function clearCache(): Promise<void> {
  await window.act.clearTranslationCache()
  cacheNote.value = '翻译缓存已清空'
}

// ---------- display ----------
const textSize = ref(loadTextSize())
const appearance = reactive(loadAppearance())
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(systemTheme.matches)
const updateSystemTheme = (event: MediaQueryListEvent): void => { systemDark.value = event.matches }
onMounted(() => systemTheme.addEventListener('change', updateSystemTheme))
onUnmounted(() => systemTheme.removeEventListener('change', updateSystemTheme))
const MODES: Array<{ value: AppearanceMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]
const THEMES: Record<AppearanceTheme, { name: string; description: string; rail: string; paper: string; accent: string }> = {
  sage: { name: '豆绿素笺', description: '纸感背景', rail: '#d5e0ce', paper: '#f8f9eb', accent: '#8b5728' },
  warm: { name: '暖杏', description: '柔和暖白', rail: '#f1e7dc', paper: '#fcf9f5', accent: '#9a5430' },
  neutral: { name: '简约灰', description: '中性纯白', rail: '#f3f4f6', paper: '#fff', accent: '#27272a' },
  blue: { name: '雾蓝', description: '清冷浅蓝', rail: '#e6eff8', paper: '#f8fbff', accent: '#2c598d' },
  macos: { name: '液态玻璃', description: 'macOS Tahoe', rail: '#e8edf6', paper: '#fff', accent: '#007aff' }
}
const SWATCHES = [
  { field: 'accent', token: 'primary', label: '强调色' },
  { field: 'background', token: 'background', label: '背景' },
  { field: 'foreground', token: 'foreground', label: '文字' }
] as const

function changeMode(mode: AppearanceMode): void {
  appearance.mode = mode
  // Clear custom canvas/text overrides on explicit mode switch so Light/Dark mode takes full effect.
  appearance.background = ''
  appearance.foreground = ''
  saveAppearance(appearance)
}

function changeTheme(theme: AppearanceTheme): void {
  appearance.theme = theme
  appearance.accent = ''
  appearance.background = ''
  appearance.foreground = ''
  saveAppearance(appearance)
}

function setColor(field: 'accent' | 'background' | 'foreground', event: Event): void {
  appearance[field] = (event.target as HTMLInputElement).value
  saveAppearance(appearance)
}

function resetAppearance(): void {
  Object.assign(appearance, { mode: 'system', theme: DEFAULT_APPEARANCE_THEME, accent: '', background: '', foreground: '', font: 'system' })
  saveAppearance(appearance)
  setTextSize(1)
}

function setTextSize(v: number): void {
  textSize.value = v
  saveTextSize(v)
}

// ---------- about ----------
/** Version line for bug reports: app, detected CLIs. */
const versionText = computed(() => {
  const i = props.info
  if (!i) return ''
  return [`AI Coding Translator ${i.appVersion}`, `Codex CLI：${i.codex?.version ?? '未安装'}`, `Claude Code：${i.claude?.version ?? '未安装'}`].join('\n')
})
const copied = ref(false)
async function copyVersion(): Promise<void> {
  await navigator.clipboard.writeText(versionText.value)
  copied.value = true
  setTimeout(() => (copied.value = false), 2000)
}
</script>

<template>
  <div class="overlay settings-overlay" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section class="settings-shell" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <aside class="settings-nav">
        <h2>偏好设置</h2>
        <nav class="settings-links" aria-label="设置分类">
          <button v-for="p in PAGES" :key="p.id" type="button" class="settings-link" :aria-current="page === p.id ? 'page' : undefined" @click="page = p.id; showKey = false">
            <component :is="p.icon" aria-hidden="true" /><span>{{ p.label }}</span>
          </button>
        </nav>
        <div class="settings-summary">
          <div class="settings-model" :title="serviceLabel"><span class="settings-dot" :class="{ online: current?.enabled && current.model }" />{{ serviceLabel }}</div>
          <div class="settings-version mono">{{ info ? `v${info.appVersion} · ` : '' }}{{ THEMES[appearance.theme].name }}</div>
        </div>
      </aside>

      <div class="settings-content">
        <header class="settings-header">
          <h1 id="settings-title">{{ PAGE_TITLES[page] }}</h1>
          <button ref="closeButton" type="button" class="btn btn-ghost btn-icon settings-close" aria-label="关闭" title="关闭设置" @click="emit('close')"><X /></button>
        </header>

        <div :key="page" class="settings-main">
          <template v-if="page === 'translation'">
            <label class="settings-row">
              <span class="settings-field">
                <span class="settings-label">启用远程翻译</span>
                <span class="settings-description">实时翻译英文输出，关闭后显示原文和中文操作模板</span>
              </span>
              <input v-model="enabled" type="checkbox" class="switch" role="switch" aria-label="启用远程翻译" />
            </label>

            <div class="settings-row settings-form-row">
              <div class="settings-field">
                <label for="base-url" class="settings-label">服务地址</label>
                <span class="settings-description">兼容 OpenAI <code>/chat/completions</code></span>
              </div>
              <div class="settings-field">
                <input id="base-url" v-model="baseUrl" class="input mono" type="text" placeholder="https://api.openai.com/v1" spellcheck="false" />
                <div class="settings-presets">
                  <span>快选</span>
                  <button v-for="p in PRESETS" :key="p.label" type="button" :aria-pressed="baseUrl === p.baseUrl" @click="baseUrl = p.baseUrl">{{ p.label }}</button>
                </div>
              </div>
            </div>

            <div class="settings-row settings-form-row">
              <div class="settings-field">
                <label for="model" class="settings-label">模型名称</label>
                <span class="settings-description">服务商提供的模型 ID</span>
              </div>
              <input id="model" v-model="model" class="input mono" type="text" placeholder="例如 deepseek-flash、gpt-4o-mini" spellcheck="false" />
            </div>

            <div class="settings-row settings-form-row">
              <div class="settings-field">
                <label for="api-key" class="settings-label">API Key</label>
                <span v-if="current?.keyStorage === 'memory'" class="settings-description settings-warning">系统加密不可用，只保存在本次运行的内存中</span>
                <span v-else class="settings-description">Windows 系统加密保存，不传给 CLI</span>
              </div>
              <div class="settings-field">
                <div class="settings-secret">
                  <input id="api-key" v-model="apiKey" class="input" :type="showKey ? 'text' : 'password'" autocomplete="off" spellcheck="false" :disabled="removeKey" :placeholder="current?.hasKey ? '已保存 · 留空则保持不变' : '本机服务可留空'" />
                  <button type="button" class="btn btn-ghost btn-icon" :disabled="!apiKey || removeKey" :aria-label="showKey ? '隐藏本次输入的 Key' : '显示本次输入的 Key'" :title="showKey ? '隐藏本次输入的 Key' : '显示本次输入的 Key'" @click="showKey = !showKey"><EyeOff v-if="showKey" /><Eye v-else /></button>
                </div>
                <label v-if="current?.hasKey" class="settings-check"><input v-model="removeKey" type="checkbox" @change="showKey = false" />删除已保存的 Key</label>
              </div>
            </div>

            <div class="settings-row">
              <div class="settings-field">
                <span class="settings-label">本地翻译缓存</span>
                <span class="settings-description" role="status">{{ cacheNote || '24 小时内相同内容直接复用，不重复请求' }}</span>
              </div>
              <button type="button" class="btn btn-outline" @click="clearCache"><Trash2 />清空</button>
            </div>

            <p class="settings-note">
              只翻译 Agent 的英文说明、回答与你的英文提问。发送<template v-if="enabled && host">至 <code>{{ host }}</code></template>前，代码、路径、文件名、命令、URL 和疑似密钥会先在本机替换为占位符。已是中文或包含私钥的消息不会发送。
            </p>
          </template>

          <template v-else-if="page === 'display'">
            <div class="settings-row">
              <div class="settings-field">
                <span class="settings-label">界面模式</span>
                <span class="settings-description">浅色、深色或自动跟随系统</span>
              </div>
              <div class="segmented settings-modes" role="group" aria-label="界面模式">
                <button v-for="m in MODES" :key="m.value" type="button" :class="{ active: appearance.mode === m.value }" :aria-pressed="appearance.mode === m.value" @click="changeMode(m.value)">{{ m.label }}</button>
              </div>
            </div>

            <div class="settings-row settings-full-row">
              <div class="settings-row-heading">
                <span id="settings-themes" class="settings-label">配色主题</span>
                <span class="settings-description">切换后立即采用主题默认配色</span>
              </div>
              <div class="settings-theme-grid" role="group" aria-labelledby="settings-themes">
                <button v-for="(theme, id) in THEMES" :key="id" type="button" class="settings-theme" :aria-pressed="appearance.theme === id" :style="{ '--sample-rail': theme.rail, '--sample-paper': theme.paper, '--sample-accent': theme.accent }" @click="changeTheme(id)">
                  <span class="settings-theme-sample" aria-hidden="true" />
                  <span class="settings-theme-name">{{ theme.name }}</span>
                  <span class="settings-description">{{ theme.description }}</span>
                </button>
              </div>
            </div>

            <div class="settings-row settings-full-row">
              <span id="settings-colors" class="settings-label">微调颜色</span>
              <div class="settings-color-grid" :data-scheme="appearance.mode === 'system' ? (systemDark ? 'dark' : 'light') : appearance.mode" role="group" aria-labelledby="settings-colors">
                <label v-for="color in SWATCHES" :key="color.field" class="settings-color">
                  <span>{{ color.label }}</span>
                  <span class="settings-color-value mono">
                    <input type="color" :value="appearance[color.field] || appearanceColor(color.token)" @input="setColor(color.field, $event)" />
                    <span aria-hidden="true">{{ (appearance[color.field] || appearanceColor(color.token)).toUpperCase() }}</span>
                  </span>
                </label>
              </div>
            </div>

            <div class="settings-row settings-form-row">
              <div class="settings-field">
                <span class="settings-label">字体与字号</span>
                <span class="settings-description">字号用于时间线和输入框</span>
              </div>
              <div class="settings-type-grid">
                <select id="appearance-font" v-model="appearance.font" class="select" aria-label="字体" @change="saveAppearance(appearance)">
                  <option value="system">系统默认字体</option>
                  <option value="yahei">微软雅黑</option>
                  <option value="dengxian">等线</option>
                  <option value="kaiti">楷体</option>
                  <option value="arial">Arial</option>
                  <option value="georgia">Georgia</option>
                </select>
                <select id="text-size" class="select" :value="textSize" aria-label="文字大小" @change="setTextSize(Number(($event.target as HTMLSelectElement).value))">
                  <option v-for="s in TEXT_SIZES" :key="s.value" :value="s.value">{{ s.label }}</option>
                </select>
              </div>
            </div>
          </template>

          <template v-else>
            <div class="settings-row settings-about">
              <img :src="appIcon" alt="" class="settings-app-icon" />
              <div class="settings-field">
                <span class="settings-label settings-app-name">AI Coding Translator</span>
                <span class="settings-description">AI 编程助手的中文实时时间线<template v-if="info"> · 版本 {{ info.appVersion }}</template></span>
              </div>
              <button type="button" class="btn btn-outline" :disabled="!info" @click="copyVersion"><Check v-if="copied" /><Copy v-else />{{ copied ? '已复制' : '复制版本信息' }}</button>
            </div>
            <div class="settings-row">
              <span class="settings-label">Codex CLI</span>
              <span class="settings-cli mono" :class="{ online: info?.codex }"><span class="settings-dot" :class="{ online: info?.codex }" />{{ info?.codex?.version ?? '未检测到' }}</span>
            </div>
            <div class="settings-row">
              <span class="settings-label">Claude Code</span>
              <span class="settings-cli mono" :class="{ online: info?.claude }"><span class="settings-dot" :class="{ online: info?.claude }" />{{ info?.claude?.version ?? '未检测到' }}</span>
            </div>
            <p class="settings-note">会话与事件用在本地界面显示，CLI 配置保持原样。API Key 保存在本机。</p>
          </template>
        </div>

        <footer v-if="page === 'translation'" class="settings-footer">
          <p class="settings-feedback result" :class="{ ok: status && !busy, err: error }" role="status">{{ error || status || '保存后生效。测试连接会先保存当前设置。' }}</p>
          <div class="settings-actions">
            <button type="button" class="btn btn-outline" :disabled="busy" @click="test">
              <LoaderCircle v-if="busy" class="spin" /><PlugZap v-else />测试连接
            </button>
            <button type="button" class="btn btn-primary" :disabled="busy" @click="save">保存</button>
          </div>
        </footer>
        <footer v-else-if="page === 'display'" class="settings-footer">
          <span class="settings-description">外观改动立即生效</span>
          <button type="button" class="btn btn-outline" @click="resetAppearance">重置默认外观</button>
        </footer>
      </div>
    </section>
  </div>
</template>
