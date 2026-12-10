// Keeps the native Windows caption buttons (minimize / maximize / close, drawn by Windows over the
// top-right corner) in the colours and height of the toolbar under them. Themes set the colours with
// `--titlebar-bg` / `--titlebar-fg`; while a dialog's scrim covers the window the buttons dim with it.
import { composite, parseRgb, toHex } from './title-bar-color'

let zoom = 1
let probe: HTMLElement | null = null
let sent = ''
/** Live list of dialog scrims; looked up on first use, not at import. */
const overlays = (): HTMLCollectionOf<Element> => document.getElementsByClassName('overlay')

export function syncTitleBar(): void {
  if (!probe) {
    probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;color:var(--titlebar-bg);background-color:var(--titlebar-fg)'
    probe.setAttribute('aria-hidden', 'true')
    document.body.append(probe)
  }
  const style = getComputedStyle(probe)
  let bg = parseRgb(style.color)
  const fg = parseRgb(style.backgroundColor)
  if (!bg || !fg) return
  const open = overlays()
  const scrim = open.length ? parseRgb(getComputedStyle(open[open.length - 1]).backgroundColor) : null
  if (scrim) bg = composite(bg, scrim)
  const height = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--titlebar-h')) || 52
  const next = { color: toHex(bg), symbolColor: toHex(scrim ? composite(fg, scrim) : fg), height: Math.round(height * zoom) }
  const key = JSON.stringify(next)
  if (key === sent) return
  sent = key
  void window.act.setTitleBar(next)
}

/** Ctrl + wheel zoom scales the toolbar; the overlay is sized in device-independent pixels. */
export function setTitleBarZoom(factor: number): void {
  zoom = factor
  syncTitleBar()
}

/** Re-sync when a dialog opens or closes (cheap: compares the number of `.overlay` elements). */
export function watchTitleBar(): void {
  const open = overlays()
  let count = open.length
  new MutationObserver(() => {
    if (open.length === count) return
    count = open.length
    syncTitleBar()
  }).observe(document.body, { childList: true, subtree: true })
}
