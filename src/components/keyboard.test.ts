import { describe, expect, test } from 'bun:test'
import { moveIndex, searchNavigation } from './keyboard'

describe('library keyboard navigation', () => {
  const plain = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false }

  test('browse and open results without taking keys used to edit the query', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter']) {
      expect(searchNavigation({ ...plain, key })).toBe(true)
      for (const mod of Object.keys(plain)) expect(searchNavigation({ ...plain, key, [mod]: true })).toBe(false)
    }
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End', '/', ' ', 'f', 'Backspace']) {
      expect(searchNavigation({ ...plain, key })).toBe(false)
    }
  })

  test('arrows enter a filtered list at either end and wrap', () => {
    expect(moveIndex('ArrowDown', -1, 3)).toBe(0)
    expect(moveIndex('ArrowUp', -1, 3)).toBe(2)
    expect(moveIndex('ArrowUp', 0, 3)).toBe(2)
    expect(moveIndex('ArrowDown', 2, 3)).toBe(0)
    expect(moveIndex('ArrowDown', 0, 1)).toBe(0)
    expect(moveIndex('ArrowUp', -1, 0)).toBeNull()
  })

  test('pages and extended selections stop at the edge', () => {
    expect(moveIndex('Home', 1250, 2513)).toBe(0)
    expect(moveIndex('End', 0, 2513)).toBe(2512)
    expect(moveIndex('PageDown', 12, 100, 25)).toBe(37)
    expect(moveIndex('PageDown', 98, 100, 25)).toBe(99)
    expect(moveIndex('PageUp', 12, 100, 25)).toBe(0)
    expect(moveIndex('ArrowUp', 0, 3, 1, false)).toBe(0)
    expect(moveIndex('ArrowDown', 2, 3, 1, false)).toBe(2)
  })
})
