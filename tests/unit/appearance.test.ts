import { describe, expect, it } from 'vitest'
import { contrastRatio, resolveAppearance, type Appearance } from '../../src/renderer/src/appearance-tokens'

function hslToHex(hsl: string): string {
  const [hStr, sStr, lStr] = hsl.trim().split(/\s+/)
  const h = parseFloat(hStr) / 360
  const s = parseFloat(sStr) / 100
  const l = parseFloat(lStr) / 100
  const hue2rgb = (p: number, q: number, t: number): number => {
    const tt = (t + 1) % 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  let r: number, g: number, b: number
  if (s === 0) {
    r = g = b = l
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    r = hue2rgb(p, q, h + 1 / 3)
    g = hue2rgb(p, q, h)
    b = hue2rgb(p, q, h - 1 / 3)
  }
  return `#${[r, g, b].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`
}

const base = (overrides: Partial<Appearance> = {}): Appearance => ({
  mode: 'light',
  theme: 'macos',
  accent: '',
  background: '',
  foreground: '',
  font: 'system',
  ...overrides
})

describe('appearance contrast and surface polarity', () => {
  it('adapts foreground and surface polarity when setting a white background in dark mode', () => {
    const resolved = resolveAppearance(base({ mode: 'dark', background: '#ffffff' }), true)
    expect(resolved.scheme).toBe('dark')
    expect(resolved.surface).toBe('light')
    expect(resolved.customBg).toBe(true)
    const fg = resolved.vars['--foreground']!
    expect(contrastRatio('#ffffff', hslToHex(fg))).toBeGreaterThanOrEqual(4.5)
    const mutedFg = resolved.vars['--muted-foreground']!
    expect(contrastRatio('#ffffff', hslToHex(mutedFg))).toBeGreaterThanOrEqual(4.5)
  })

  it('adapts foreground and surface polarity when setting a black background in light mode', () => {
    const resolved = resolveAppearance(base({ mode: 'light', background: '#000000' }), false)
    expect(resolved.scheme).toBe('light')
    expect(resolved.surface).toBe('dark')
    expect(resolved.customBg).toBe(true)
    const fg = resolved.vars['--foreground']!
    expect(contrastRatio('#000000', hslToHex(fg))).toBeGreaterThanOrEqual(4.5)
    const mutedFg = resolved.vars['--muted-foreground']!
    expect(contrastRatio('#000000', hslToHex(mutedFg))).toBeGreaterThanOrEqual(4.5)
  })

  it('guards against unreadable custom foreground + background combinations', () => {
    const lightConflict = resolveAppearance(base({ mode: 'dark', background: '#ffffff', foreground: '#f7f7f7' }), true)
    expect(contrastRatio('#ffffff', hslToHex(lightConflict.vars['--foreground']!))).toBeGreaterThanOrEqual(4.5)

    const darkConflict = resolveAppearance(base({ mode: 'light', background: '#080808', foreground: '#121212' }), false)
    expect(contrastRatio('#080808', hslToHex(darkConflict.vars['--foreground']!))).toBeGreaterThanOrEqual(4.5)

    const defaultBgConflict = resolveAppearance(base({ mode: 'dark', foreground: '#101010' }), true)
    expect(contrastRatio('#16181e', hslToHex(defaultBgConflict.vars['--foreground']!))).toBeGreaterThanOrEqual(4.5)

    const smallText = resolveAppearance(base({ mode: 'light', background: '#ffffff', foreground: '#888888' }), false)
    expect(contrastRatio('#ffffff', hslToHex(smallText.vars['--foreground']!))).toBeGreaterThanOrEqual(4.5)
  })

  it('preserves readable custom foreground colors', () => {
    const resolved = resolveAppearance(base({ mode: 'light', background: '#fdf6e3', foreground: '#433422' }), false)
    const fg = resolved.vars['--foreground']!
    expect(contrastRatio('#fdf6e3', hslToHex(fg))).toBeGreaterThanOrEqual(4.5)
    expect(hslToHex(fg)).toBe('#433422')
  })
})
