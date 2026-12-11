import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { firstTake, sampleId, takes, variants } from './acoustic'
import { INSTRUMENTS } from './engine'
import { KIT, kitFile } from './kit'

test('all dynamics and plucks used in playback are also available for loops and offline playback', () => {
  for (const [inst, { lo, hi }] of Object.entries(INSTRUMENTS)) {
    for (let base = lo; base <= hi; base += 3) {
      const ids = new Set<number>()
      for (let velocity = 0; velocity <= 127; velocity++) {
        const first = firstTake(inst, velocity / 127)
        for (let i = 0; i < variants(inst, base, first); i++) ids.add(first + i)
      }
      expect([...ids]).toEqual(takes(inst, base))
      for (const id of ids) {
        expect(existsSync(new URL(`../../public/samples/${sampleId(inst, base, id)}.mp3`, import.meta.url))).toBe(true)
      }
    }
  }
  for (const [drum, piece] of Object.entries(KIT)) {
    piece.layers.forEach((names, layer) => names.forEach((_, rr) => {
      expect(existsSync(new URL(`../../public${kitFile(drum, layer, rr)}`, import.meta.url))).toBe(true)
    }))
  }
})

test('quiet comping, inner voices, top notes and accents use different piano recordings', () => {
  expect([0.3, 0.39, 0.48, 0.62].map(v => firstTake('piano', v))).toEqual([3, 5, 7, 10])
  expect(firstTake('bass', 0.6)).not.toBe(firstTake('bass', 0.8))
  expect(sampleId('epiano', 60, firstTake('epiano', 0.5))).toBe('epiano/60')
})

test('nylon guitar uses two finger positions above the open A and picked accents', () => {
  const finger = firstTake('guitar', .5)
  expect(variants('guitar', 43, finger)).toBe(1)
  expect(variants('guitar', 61, finger)).toBe(2)
  expect([.5, .7, .9].map(v => firstTake('guitar', v))).toEqual([1, 3, 4])
})
