import { expect, test } from 'bun:test'
import { generate, resetGenerators, STYLES, type MeasureInput } from './styles'

const styles = STYLES.filter(s => !['swing', 'balladSwing', 'twofeel', 'waltz', 'bossa', 'samba'].includes(s.family))
const bar = (beats: number, barInPhrase = 0): MeasureInput => ({
  beats, barInPhrase, next: { root: 'F', quality: '7' },
  chords: [{ beat: 0, beats, chord: { root: 'C', quality: '^7' } }],
  first: !barInPhrase, lastOfChorus: false, rich: false, pad: false,
})

test('grooves sound every written change, release at breaks and cover a doubled bar', () => {
  for (const style of styles) {
    for (const count of [2, 4, 8]) {
      const m = bar(count)
      m.chords = ['C', 'D', null, 'G'].map((root, i) => ({
        beat: i * count / 4, beats: count / 4, chord: root ? { root, quality: '7' } : null,
      }))
      resetGenerators()
      for (const density of [-1, 0, 1]) {
        const part = generate(style, { ...m, density }, style.tempo).notes.filter(n => n.track === 'chords')
        for (const ch of m.chords) {
          const end = ch.beat + ch.beats
          const hits = part.filter(n => n.t >= ch.beat && n.t < end)
          expect(hits.length > 0, style.id).toBe(!!ch.chord)
          for (const n of hits) {
            expect(n.t + n.d, style.id).toBeLessThanOrEqual(end)
            expect(n.d).toBeGreaterThan(0)
            expect(n.notes.length).toBeGreaterThan(0)
          }
        }
      }
    }
  }
})

test('density changes the comping independently of the drummer and bass player', () => {
  for (const style of styles) {
    const play = (density: number) => {
      resetGenerators()
      const bars = Array.from({ length: 4 }, (_, i) => generate(style, { ...bar(4, i), density }, style.tempo))
      return {
        band: bars.map(b => [b.drums, b.notes.filter(n => n.track === 'bass')]),
        hits: bars.flatMap(b => b.notes.filter(n => n.track === 'chords')),
      }
    }
    const sparse = play(-1), normal = play(0), busy = play(1)
    expect(sparse.band, style.id).toEqual(busy.band)
    expect(sparse.hits.length, style.id).toBeLessThan(normal.hits.length)
    expect(busy.hits.length, style.id).toBeGreaterThan(normal.hits.length)
    expect(play(0).hits, style.id).toEqual(normal.hits)
  }
})

test('a change can be pushed with the bass, but never into a break or the end of a loop', () => {
  const style = styles.find(s => s.id === 'Pop-Disco')!
  const phrase = (m: MeasureInput) => {
    resetGenerators()
    return generate(style, m, style.tempo).notes.filter(n => n.track === 'chords')
  }
  const m = bar(4)
  const open = phrase(m)
  expect(open.at(-1)!.notes).not.toEqual(open[0].notes)
  for (const muted of [{ ...m, next: null }, { ...m, blockEnd: true }]) {
    const notes = phrase(muted)
    expect(notes.at(-1)!.notes).toEqual(notes[0].notes)
  }
})

test('the 12/8 accompaniment uses the last dotted beat of a six-quarter bar', () => {
  for (const style of styles.filter(s => s.family === 'afro')) {
    resetGenerators()
    const { notes } = generate(style, bar(6, 1), style.tempo)
    expect(notes.some(n => n.track === 'chords' && n.t === 4.5)).toBe(true)
  }
})

test('nylon bossa answers the first bar, leaves space for bass and respects breaks', () => {
  const bossa = STYLES.find(s => s.id === 'Jazz-Bossa Nova')!
  const play = (m: MeasureInput, bass = true) => generate(bossa, { ...m, nylon: true, bass }, 130)
    .notes.filter(n => n.track === 'chords')
  resetGenerators()
  const first = play(bar(4))
  expect(first.map(n => n.t)).toEqual([0, 1.5, 3])
  expect(play(bar(4, 1)).map(n => n.t)).toEqual([1, 2.5])
  const solo = play(bar(4), false)
  expect(solo[0].notes.slice(1)).toEqual(first[0].notes)
  expect(first[0].notes.length).toBeGreaterThanOrEqual(3)
  const split = play({ ...bar(4), chords: [
    { beat: 0, beats: 1, chord: { root: 'F', quality: '7' } },
    { beat: 1, beats: 2, chord: null },
    { beat: 3, beats: 1, chord: { root: 'C', quality: '^7' } },
  ] })
  expect(split.map(n => n.t)).toEqual([0, 3])
  expect(split[0].d).toBeLessThan(1)
})

test('Latin chords follow the early bass change even between attacks', () => {
  for (const style of STYLES.filter(s => s.family === 'latin')) {
    const m = { ...bar(4), next: { root: 'Gb', quality: '^7' } }
    for (const blockEnd of [false, true]) {
      resetGenerators()
      const part = generate(style, { ...m, blockEnd }, style.tempo).notes
      const strokes = part.filter(n => n.track === 'chords')
      const last = strokes.at(-1)!
      expect(last.t).toBe(3.5)
      expect(last.notes.join() === strokes[0].notes.join()).toBe(blockEnd)
      if (!blockEnd) for (const hit of strokes.filter(n => n.t < 3)) expect(hit.t + hit.d).toBeLessThanOrEqual(3)
    }
  }
})

test('the last bass note and chord agree at rock and disco loop edges', () => {
  for (const style of styles.filter(s => ['rock', 'disco'].includes(s.family))) {
    for (const blockEnd of [false, true]) {
      resetGenerators()
      const m = { ...bar(4), next: { root: 'Gb', quality: '^7' }, blockEnd }
      const { notes } = generate(style, m, style.tempo)
      const bass = notes.filter(n => n.track === 'bass').at(-1)!
      expect(bass.notes[0] % 12).toBe(blockEnd ? 0 : 6)
      const hits = notes.filter(n => n.track === 'chords')
      if (blockEnd) expect(hits.at(-1)!.notes).toEqual(hits[0].notes)
      else for (const hit of hits.filter(n => n.t < 3.5)) expect(hit.t + hit.d).toBeLessThanOrEqual(3.5)
    }
  }
})

test('bass pickups respect the start and end of written breaks', () => {
  for (const style of STYLES.filter(s => ['latin', 'afro', 'rock', 'disco', 'bossa', 'samba'].includes(s.family))) {
    for (const rest of [0, 2]) {
      const m = { ...bar(4), chords: [0, 2].map(beat => ({
        beat, beats: 2, chord: beat === rest ? null : { root: 'C', quality: '^7' },
      })) }
      resetGenerators()
      for (const n of generate(style, m, style.tempo).notes.filter(n => n.track === 'bass')) {
        expect(n.t >= rest + 2 || n.t + n.d <= rest, style.id).toBe(true)
      }
    }
  }
})

test('one-beat disco changes follow each bass pickup without doubling every attack', () => {
  const style = STYLES.find(s => s.id === 'Pop-Disco')!
  const m = { ...bar(4), next: null, chords: ['C', 'Gb', 'C', 'Gb'].map((root, beat) => ({
    beat, beats: 1, chord: { root, quality: '^7' },
  })) }
  resetGenerators()
  const { notes } = generate(style, m, 120)
  const chords = notes.filter(n => n.track === 'chords')
  expect(chords.map(n => n.t)).toEqual([0, .5, 1.5, 2.5, 3.5])
  for (const stroke of chords) {
    const bass = notes.find(n => n.track === 'bass' && n.t === stroke.t)!
    expect(stroke.notes.some(n => n % 12 === bass.notes[0] % 12)).toBe(true)
  }
})

test('straight ballad accents stay even and cannot create an extra reply on a short chord', () => {
  const strokes = (id: string, m: MeasureInput) => {
    resetGenerators()
    const style = STYLES.find(s => s.id === id)!
    return generate(style, m, 60).notes.filter(n => n.track === 'chords').map(n => n.t)
  }
  expect(strokes('Jazz-Ballad Even', { ...bar(4, 1), cue: 3 })).toEqual([0, 1.5])
  expect(strokes('Pop-Ballad', { ...bar(2), cue: 2 })).toEqual([0])
})
