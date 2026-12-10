export const ZOOM_KEY = 'act.windowZoom'
export const MIN_ZOOM = 0.7
export const MAX_ZOOM = 1.5

export function loadWindowZoom(saved: string | null): number {
  const value = Number(saved)
  return value >= MIN_ZOOM && value <= MAX_ZOOM ? value : 1
}

/** One step per wheel notch; smaller trackpad deltas accumulate. */
export function zoomStep(delta: number, value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round((value - Math.sign(delta) * 0.1) * 10) / 10))
}
