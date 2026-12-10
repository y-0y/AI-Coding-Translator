import { describe, expect, it } from 'vitest'
import { isTypingTarget, neighbourIndex, nextRowIndex } from '../../src/renderer/src/shortcuts'

describe('row focus', () => {
  it('walks the list with arrows and j/k, and stops at both ends', () => {
    expect(nextRowIndex(0, 'ArrowDown', 5)).toBe(1)
    expect(nextRowIndex(0, 'j', 5)).toBe(1)
    expect(nextRowIndex(3, 'ArrowUp', 5)).toBe(2)
    expect(nextRowIndex(3, 'k', 5)).toBe(2)
    expect(nextRowIndex(4, 'ArrowDown', 5)).toBe(4)
    expect(nextRowIndex(0, 'ArrowUp', 5)).toBe(0)
  })

  it('jumps to the ends with Home/End and g/G', () => {
    expect(nextRowIndex(2, 'Home', 5)).toBe(0)
    expect(nextRowIndex(2, 'g', 5)).toBe(0)
    expect(nextRowIndex(2, 'End', 5)).toBe(4)
    expect(nextRowIndex(2, 'G', 5)).toBe(4)
  })

  it('enters the list from the ends when nothing is focused', () => {
    expect(nextRowIndex(-1, 'ArrowDown', 5)).toBe(0)
    expect(nextRowIndex(-1, 'ArrowUp', 5)).toBe(4)
  })

  it('ignores other keys and empty lists', () => {
    expect(nextRowIndex(1, 'Enter', 5)).toBe(-1)
    expect(nextRowIndex(1, 'a', 5)).toBe(-1)
    expect(nextRowIndex(1, 'ArrowDown', 0)).toBe(-1)
  })
})

describe('session switching', () => {
  it('moves to the neighbour without wrapping', () => {
    expect(neighbourIndex(1, 1, 4)).toBe(2)
    expect(neighbourIndex(1, -1, 4)).toBe(0)
    expect(neighbourIndex(3, 1, 4)).toBe(-1)
    expect(neighbourIndex(0, -1, 4)).toBe(-1)
    expect(neighbourIndex(-1, 1, 4)).toBe(-1)
  })
})

describe('typing guard', () => {
  it('keeps global shortcuts out of text fields', () => {
    const field = (tagName: string, isContentEditable = false): EventTarget => ({ tagName, isContentEditable }) as unknown as EventTarget
    expect(isTypingTarget(field('INPUT'))).toBe(true)
    expect(isTypingTarget(field('TEXTAREA'))).toBe(true)
    expect(isTypingTarget(field('SELECT'))).toBe(true)
    expect(isTypingTarget(field('DIV', true))).toBe(true)
    expect(isTypingTarget(field('BUTTON'))).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget({} as EventTarget)).toBe(false)
  })
})
