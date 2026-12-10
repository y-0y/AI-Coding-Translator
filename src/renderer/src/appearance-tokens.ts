// Pure appearance & WCAG contrast helpers (no DOM dependencies).
export type AppearanceMode = 'system' | 'light' | 'dark'
export type AppearanceTheme = 'sage' | 'macos' | 'warm' | 'neutral' | 'blue'
export type AppearanceFont = 'system' | 'yahei' | 'dengxian' | 'kaiti' | 'arial' | 'georgia'

export interface Appearance {
  mode: AppearanceMode
  theme: AppearanceTheme
  accent: string
  background: string
  foreground: string
  font: AppearanceFont
}

export interface ResolvedAppearance {
  scheme: 'light' | 'dark'
  surface: 'light' | 'dark'
  customBg: boolean
  vars: Record<string, string | null>
  fontFamily: string
}

export const DEFAULT_APPEARANCE_THEME: AppearanceTheme = 'sage'
export const LIGHT_TEXT_HSL = '240 12% 96%'
export const DARK_TEXT_HSL = '240 4% 12%'
export const LIGHT_MUTED_HSL = '240 6% 70%'
export const DARK_MUTED_HSL = '240 4% 36%'
const MIN_TEXT_CONTRAST = 4.5

export function toHsl(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const lightness = (max + min) / 2
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1))
  let hue = 0
  if (delta) {
    if (max === r) hue = ((g - b) / delta) % 6
    else if (max === g) hue = (b - r) / delta + 2
    else hue = (r - g) / delta + 4
  }
  return `${(hue * 60 + 360) % 360} ${saturation * 100}% ${lightness * 100}%`
}

export function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

export function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA)
  const lb = relativeLuminance(hexB)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export function readableText(hex: string): string {
  return relativeLuminance(hex) > 0.179 ? '0 0% 0%' : '0 0% 100%'
}

export function resolveAppearance(a: Appearance, systemDark: boolean): ResolvedAppearance {
  const dark = a.mode === 'dark' || (a.mode === 'system' && systemDark)
  const surfaceDark = a.background ? relativeLuminance(a.background) <= 0.179 : dark
  const vars: Record<string, string | null> = {
    '--background': a.background ? toHsl(a.background) : null,
    '--card': a.background ? toHsl(a.background) : null,
    '--primary': a.accent ? toHsl(a.accent) : null,
    '--ring': a.accent ? toHsl(a.accent) : null,
    '--primary-foreground': a.accent ? readableText(a.accent) : null
  }

  const effectiveBgHex = a.background || (dark ? '#16181e' : '#ffffff')
  if (a.foreground && contrastRatio(effectiveBgHex, a.foreground) >= MIN_TEXT_CONTRAST) {
    vars['--foreground'] = toHsl(a.foreground)
    vars['--muted-foreground'] = surfaceDark ? LIGHT_MUTED_HSL : DARK_MUTED_HSL
  } else if (a.background || a.foreground) {
    vars['--foreground'] = surfaceDark ? LIGHT_TEXT_HSL : DARK_TEXT_HSL
    vars['--muted-foreground'] = surfaceDark ? LIGHT_MUTED_HSL : DARK_MUTED_HSL
  } else {
    vars['--foreground'] = null
    vars['--muted-foreground'] = null
  }

  const fontFamilies: Record<AppearanceFont, string> = {
    system: '',
    yahei: '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    dengxian: 'DengXian, "Microsoft YaHei UI", sans-serif',
    kaiti: 'KaiTi, "楷体", "Microsoft YaHei UI", serif',
    arial: 'Arial, "Microsoft YaHei UI", sans-serif',
    georgia: 'Georgia, "Microsoft YaHei UI", serif'
  }

  return {
    scheme: dark ? 'dark' : 'light',
    surface: surfaceDark ? 'dark' : 'light',
    customBg: Boolean(a.background),
    vars,
    fontFamily: fontFamilies[a.font]
  }
}
