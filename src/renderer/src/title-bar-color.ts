// Pure colour helpers for the native caption-button overlay (see title-bar.ts).

export type Rgba = [r: number, g: number, b: number, a: number]

/** Parses a computed CSS colour: `rgb(r, g, b)`, `rgba(r, g, b, a)` or the space-separated form. */
export function parseRgb(css: string): Rgba | null {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(css.trim())
  if (!m) return null
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha]
}

/** `top` composited over an opaque `base` (a dialog scrim over the toolbar). */
export function composite(base: Rgba, top: Rgba): Rgba {
  const a = top[3]
  return [0, 1, 2].map((i) => base[i] * (1 - a) + top[i] * a).concat(1) as Rgba
}

export function toHex(c: Rgba): string {
  return `#${c.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`
}
