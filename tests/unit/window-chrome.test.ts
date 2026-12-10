import { describe, expect, it } from 'vitest'
import { TITLE_BAR_HEIGHT, titleBarStyle } from '../../src/main/window-chrome'
import { composite, parseRgb, toHex } from '../../src/renderer/src/title-bar-color'

describe('titleBarStyle (window:titleBar entry check)', () => {
  it('accepts hex colours and a whole-pixel height', () => {
    expect(titleBarStyle({ color: '#FBFBFB', symbolColor: '#1c1c1e', height: 78 })).toEqual({ color: '#FBFBFB', symbolColor: '#1c1c1e', height: 78 })
  })

  it('covers the toolbar at every Ctrl + wheel zoom step (70 %–150 %)', () => {
    for (const zoom of [0.7, 1, 1.5]) {
      expect(titleBarStyle({ color: '#ffffff', symbolColor: '#000000', height: Math.round(TITLE_BAR_HEIGHT * zoom) })).not.toBeNull()
    }
  })

  it('rejects anything else', () => {
    for (const input of [
      null,
      'red',
      { color: 'red', symbolColor: '#000000', height: 52 },
      { color: '#fff', symbolColor: '#000000', height: 52 },
      { color: '#ffffff', symbolColor: 'url(x)', height: 52 },
      { color: '#ffffff', symbolColor: '#000000', height: 52.5 },
      { color: '#ffffff', symbolColor: '#000000', height: 4000 },
      { color: '#ffffff', symbolColor: '#000000', height: '52' }
    ]) {
      expect(titleBarStyle(input)).toBeNull()
    }
  })
})

describe('title bar colours', () => {
  it('parses computed colours in both syntaxes', () => {
    expect(parseRgb('rgb(251, 251, 251)')).toEqual([251, 251, 251, 1])
    expect(parseRgb('rgba(0, 0, 0, 0.16)')).toEqual([0, 0, 0, 0.16])
    expect(parseRgb('rgb(0 0 0 / 38%)')).toEqual([0, 0, 0, 0.38])
    expect(parseRgb('color(srgb 1 1 1)')).toBeNull()
  })

  it('dims the caption buttons like the dialog scrim dims the toolbar', () => {
    // #fbfbfb under rgba(0, 0, 0, 0.16) -> 251 * 0.84 = 210.84
    expect(toHex(composite([251, 251, 251, 1], [0, 0, 0, 0.16]))).toBe('#d3d3d3')
    expect(toHex(composite([251, 251, 251, 1], [0, 0, 0, 0]))).toBe('#fbfbfb')
  })
})
