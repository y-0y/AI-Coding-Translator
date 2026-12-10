// Appearance preferences are local to this application.
import {
  DEFAULT_APPEARANCE_THEME,
  resolveAppearance,
  type Appearance,
  type AppearanceFont,
  type AppearanceMode,
  type AppearanceTheme
} from './appearance-tokens'
import { syncTitleBar } from './title-bar'

export { DEFAULT_APPEARANCE_THEME, type Appearance, type AppearanceFont, type AppearanceMode, type AppearanceTheme }

const prefix = 'act.appearance.'
const SAGE_MIGRATION_KEY = prefix + 'sageDefaultV1'
const modes: AppearanceMode[] = ['system', 'light', 'dark']
const themes: AppearanceTheme[] = ['sage', 'macos', 'warm', 'neutral', 'blue']
const fonts: AppearanceFont[] = ['system', 'yahei', 'dengxian', 'kaiti', 'arial', 'georgia']
const color = (value: string | null): string => value && /^#[0-9a-f]{6}$/i.test(value) ? value : ''

export function loadAppearance(): Appearance {
  if (!localStorage.getItem(SAGE_MIGRATION_KEY)) {
    localStorage.setItem(SAGE_MIGRATION_KEY, '1')
    localStorage.setItem(prefix + 'theme', DEFAULT_APPEARANCE_THEME)
    localStorage.removeItem(prefix + 'accent')
    localStorage.removeItem(prefix + 'background')
    localStorage.removeItem(prefix + 'foreground')
  }
  const mode = localStorage.getItem(prefix + 'mode') as AppearanceMode
  const theme = localStorage.getItem(prefix + 'theme') as AppearanceTheme
  const font = localStorage.getItem(prefix + 'font') as AppearanceFont
  return {
    mode: modes.includes(mode) ? mode : 'system',
    theme: themes.includes(theme) ? theme : DEFAULT_APPEARANCE_THEME,
    accent: color(localStorage.getItem(prefix + 'accent')),
    background: color(localStorage.getItem(prefix + 'background')),
    foreground: color(localStorage.getItem(prefix + 'foreground')),
    font: fonts.includes(font) ? font : 'system'
  }
}

export function applyAppearance(a: Appearance): void {
  const root = document.documentElement
  const resolved = resolveAppearance(a, window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.dataset.scheme = resolved.scheme
  root.dataset.surface = resolved.surface
  root.dataset.customBg = resolved.customBg ? '1' : '0'
  root.dataset.theme = a.theme
  root.style.colorScheme = resolved.surface
  for (const [name, value] of Object.entries(resolved.vars)) {
    if (value !== null) root.style.setProperty(name, value)
    else root.style.removeProperty(name)
  }
  root.style.fontFamily = resolved.fontFamily
  syncTitleBar()
}

export function saveAppearance(a: Appearance): void {
  for (const [key, value] of Object.entries(a)) {
    if (value) localStorage.setItem(prefix + key, value)
    else localStorage.removeItem(prefix + key)
  }
  applyAppearance(a)
}

export function appearanceColor(name: 'primary' | 'background' | 'foreground'): string {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = `hsl(${getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()})`
  return ctx.fillStyle
}

export function detectPlatform(): 'darwin' | 'win32' | 'other' {
  if (typeof navigator === 'undefined') return 'other'
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`
  if (/mac/i.test(ua)) return 'darwin'
  if (/win/i.test(ua)) return 'win32'
  return 'other'
}

export function initAppearance(): void {
  document.documentElement.dataset.platform = detectPlatform()
  applyAppearance(loadAppearance())
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyAppearance(loadAppearance()))
}
