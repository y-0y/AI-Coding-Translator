// The app draws its own toolbar in place of the Windows title bar. Windows keeps drawing the native
// minimize / maximize / close buttons (snap layouts included) as an overlay in the top-right corner;
// the renderer keeps their colours and height in step with the toolbar under them.

/** Toolbar height in CSS pixels at 100 % zoom; must match `--titlebar-h` in the renderer styles. */
export const TITLE_BAR_HEIGHT = 52

export interface TitleBarStyle {
  color: string
  symbolColor: string
  height: number
}

const HEX = /^#[0-9a-f]{6}$/i

/** IPC entry check for `window:titleBar`. Returns null for anything that is not a valid style. */
export function titleBarStyle(input: unknown): TitleBarStyle | null {
  if (!input || typeof input !== 'object') return null
  const { color, symbolColor, height } = input as Record<string, unknown>
  if (typeof color !== 'string' || !HEX.test(color) || typeof symbolColor !== 'string' || !HEX.test(symbolColor)) return null
  // 52 px at 70 %–150 % zoom, with room to spare.
  if (typeof height !== 'number' || !Number.isInteger(height) || height < 24 || height > 96) return null
  return { color, symbolColor, height }
}
