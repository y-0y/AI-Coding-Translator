// Display preferences (renderer only, remembered in localStorage).

/** Text size of the timeline and the input box. */
export const TEXT_SIZES = [
  { value: 0.9, label: '小 90%' },
  { value: 1, label: '标准 100%' },
  { value: 1.15, label: '大 115%' },
  { value: 1.3, label: '特大 130%' }
] as const

const KEY = 'act.textSize'

export function loadTextSize(): number {
  const v = Number(localStorage.getItem(KEY))
  return TEXT_SIZES.some((s) => s.value === v) ? v : 1
}

export function applyTextSize(v: number): void {
  document.documentElement.style.setProperty('--content-zoom', String(v))
}

export function saveTextSize(v: number): void {
  localStorage.setItem(KEY, String(v))
  applyTextSize(v)
}
