import type { Chord } from '../lib/chords'
import type { MeasureInput, NoteEvent } from './styles'
import { pianoVoices } from './voicing'

// One bar of a phrase, in eighth-note slots. -1 anticipates the downbeat.
// The first two bars ask a question, the next two echo it and change the ending.
const HEAD = [
  [[0, 5], [-1], [1, 5], [0]],
  [[0], [1, 4], [0, 3], [-1]],
  [[0, 3], [2], [0, 3], [1, 4]],
  [[1, 4], [0, 5], [-1], [2]],
]
const SOLO = [
  [[0, 3], [-1, 3], [0, 3, 5], [0]],
  [[1, 4], [2, 5], [1, 4], [0, 2, 5]],
  [[0, 2, 5], [-1], [0, 2], [1, 5]],
  [[0], [1, 3, 6], [1, 3], [-1, 4]],
  [[1, 5], [-1, 2], [1, 5], [0, 3]],
  [[0, 3, 6], [1, 4], [0, 3], [-1]],
  [[0, 5], [0, 5], [-1, 3, 5], [2]],
]
const BUSY = [
  [[0, 3, 5], [-1, 2, 5], [0, 3, 5], [1, 4]],
  [[1, 3, 6], [1, 4], [1, 3, 6], [0, 2, 5]],
  [[0, 2, 5], [0, 3], [-1, 2, 5], [0, 3, 6]],
]
const SPARSE = [
  [[0], [-1], [1], [0]],
  [[0], [1], [0], [2]],
  [[1], [0], [-1], [0]],
]

type Stroke = { at: number; stop: number; chord: Chord; bar: number }
const top = (notes: number[]) => notes[notes.length - 1]

// Cost of connecting two actual hand positions. A light echo can keep the
// hand still. Over a change prefer common tones and steps in the inner parts.
function motion(a: number[], b: number[], echo: boolean) {
  const leap = Math.abs(top(a) - top(b))
  let cost = .26 * leap + .13 * Math.abs(a[0] - b[0]) + Math.max(0, leap - 5) ** 2
  for (const note of b) {
    let move = 12
    for (const prev of a) move = Math.min(move, Math.abs(note - prev))
    cost += .23 * move
  }
  if (echo && a.length === b.length && a.every((n, i) => n === b[i])) cost -= .9
  return cost
}

type Path = { notes: number[]; cost: number; prev?: Path }

// Choose the entire line before playing the first chord. A locally easy
// inversion can leave the hand stranded at the next resolution.
function voiceLine(hits: Stroke[], bars: MeasureInput[], last: number[] | undefined, random: () => number) {
  const { rich, chordsRange, bass } = bars[0]
  const center = 66 + random() * 4
  const lift = random() < .5 ? 4 : -4
  let paths: Path[] = last ? [{ notes: last, cost: 0 }] : []
  for (const [i, h] of hits.entries()) {
    const next = hits.find((n, j) => j > i && n.chord !== h.chord)?.chord ?? bars.at(-1)!.next
    const echo = i > 0 && hits[i - 1].chord === h.chord && h.at - hits[i - 1].at < 1.6
    const target = center + lift * Math.sin(Math.PI * h.at / 12) + (random() - .5) * 4
    const size = (rich ? 5 : 4) - Number(!rich && random() < .28)
    const choices = pianoVoices(h.chord, next, chordsRange, !!bass, rich)
    const candidates = choices.map(({ notes, weight }) => ({
      notes,
      cost: weight + .62 * Math.abs(top(notes) - target) + .21 * Math.abs(notes[0] - 54)
        + 1.45 * Math.abs(notes.length - size) + random() * 1.7,
    }))
    candidates.sort((a, b) => a.cost - b.cost)
    paths = candidates.slice(0, 12).map(({ notes, cost }) => {
      let prev: Path | undefined
      let best = Infinity
      for (const p of paths) {
        const stuck = !echo && top(p.notes) === top(notes)
        const c = p.cost + motion(p.notes, notes, echo) + (stuck ? 1.65 : 0)
        if (c < best) { best = c; prev = p }
      }
      return { notes, cost: cost + (prev ? best : 0), prev }
    })
  }
  let end = paths.reduce((a, b) => a.cost < b.cost ? a : b)
  const line: number[][] = []
  for (let i = hits.length - 1; i >= 0; i--) {
    line[i] = end.notes
    end = end.prev!
  }
  return line
}

// Fit the gesture to the written changes first. Split bars share the
// available strokes between changes instead of layering hits on top.
function rhythm(bars: MeasureInput[], figure: number[][], swing: number) {
  const hits: Stroke[] = []
  for (const [bar, m] of bars.entries()) {
    const start = bar * 4
    const slots = figure[bar]
    for (const [j, ch] of m.chords.entries()) {
      if (!ch.chord || ch.beat >= 4) continue
      const from = start + ch.beat
      const stop = start + Math.min(4, m.chords[j + 1]?.beat ?? 4)
      if (stop <= from) continue
      const prev = hits.at(-1)
      // A push belongs to the coming harmony but sounds in the previous
      // bar. Keep the head's third stroke free of another pickup.
      const room = ch.beat > 0 || m.role === 'solo' || (hits.at(-3)?.at ?? -Infinity) < start - 4
      const early = room && prev && prev.stop === from && prev.at <= from - 1.5 && slots.includes(ch.beat * 2 - 1)
      const play = (at: number) => hits.push({ at, stop, chord: ch.chord!, bar })
      if (stop - from <= 2) {
        play(early ? from - 1 + swing : from)
        if (stop - from !== 2 || m.chords.length > 2) continue
        // A chain of half-bar changes still has room for a response.
        // Echo a push on the swung eighth or answer on beat four.
        const busy = m.density === 1 && (ch.beat === 0 ? slots[0] <= 0 : slots[0] > 0)
        // The head answers just once at the start of the phrase. During
        // solos, follow the rhythm of the figure throughout the phrase.
        const reply = m.role !== 'solo' ? bar === 0 && ch.beat === 0
          : slots.length > 1 && (ch.beat === 0 ? early : slots[0] >= 0 && (slots.includes(6) || slots.includes(5)))
        if (busy || (m.density === 0 && reply)) play(from + (early ? swing : 1))
        continue
      }
      const times = slots.map(s => start + Math.floor(s / 2) + (s % 2 ? swing : 0))
        .filter(t => t >= from && t <= stop - .85)
      if (ch.beat === 0 && early) play(start - 1 + swing)
      else if (!times.length || times[0] > from + 1.1 || (m.first && ch.beat === 0 && times[0] > start)) {
        play(from)
        if (times.length && times[0] - from < .9) times.shift()
      }
      for (const t of times) play(t)
    }
  }
  return hits
}

export function swingPianist(random: () => number) {
  let previous: number[][] | undefined
  return (bars: MeasureInput[], tempo: number, swing: number, last?: number[]): NoteEvent[] => {
    const { density = 0, role } = bars[0]
    const head = role !== 'solo'
    const book = density < 0 ? SPARSE : density > 0 ? BUSY : head ? HEAD : SOLO
    const options = book.filter(f => f !== previous)
    previous = options[Math.floor(random() * options.length)]
    const hits = rhythm(bars, previous, swing)
    if (!hits.length) return []
    const line = voiceLine(hits, bars, last, random)
    // A phrase sits a little behind the ride. Move the hands together,
    // leaving a little more freedom on the swung eighths.
    const pocket = .005 + random() * .011
    const times = hits.map(({ at, stop }) => Math.min(stop - .08,
      at + Math.max(0, pocket + (random() - .5) * (Number.isInteger(at) ? .014 : .042)) * tempo / 60))
    const shade = (random() - .5) * .12 + ((bars[0].energy ?? .55) - .55) * .085
    let accent = 0
    return hits.map(({ at, stop, bar }, i) => {
      const t = times[i]
      const space = Math.min(stop, times[i + 1] ?? Infinity) - t
      const pickup = space < 1.5
      const answer = i > 0 && at - hits[i - 1].at < 1.5
      const hold = density < 0 || tempo < 110 || space > 2.85 || answer
        || (head && !pickup && space > 1.85)
      const length = hold ? space * (.54 + .27 * random())
        : pickup ? .45 + random() * .17 : .6 + random() * .36
      const d = Math.max(.06, Math.min(space - .08, length))
      const arc = Math.sin(Math.PI * at / 16)
      const energy = bars[bar].energy ?? .55
      accent = .72 * accent + (random() - .5) * .052
      const touch = .35 + shade + .052 * arc + accent
        + (answer ? .01 : 0) - Math.max(0, .92 - d) * .15 - .012 * (line[i].length - 4)
      return { t, d, v: touch * (.84 + .32 * energy), notes: line[i], track: 'chords',
        roll: (.001 + random() * (d > 1 ? .005 : .002)) }
    })
  }
}
