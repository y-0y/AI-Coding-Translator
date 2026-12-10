import { expect, it } from 'vitest'
import { zoomStep } from '../../src/renderer/src/wheel-zoom'

it('zooms in and out in bounded, stable steps', () => {
  expect(zoomStep(-100, 1)).toBe(1.1)
  expect(zoomStep(100, 1)).toBe(0.9)
  expect(zoomStep(-100, 1.5)).toBe(1.5)
  expect(zoomStep(100, 0.7)).toBe(0.7)
})
