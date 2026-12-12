import { catchMelody } from './melody'
import type { Chord } from '../lib/chords'
import type { MeasureInput, NoteEvent, StyleDef } from './styles'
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

// Keep a recognizable pulse across the four bars. At speed, leave space
// for the walking line. In two, answer the half notes on the weaker beats.
const FAST = [
  [[0], [1, 5], [-1], [2]],
  [[0, 3], [-1], [1, 4], [0]],
  [[1], [0, 5], [1], [-1, 4]],
]
const MEDIUM_UP = [
  [[0, 3], [-1, 4], [1, 4], [0]],
  [[1, 5], [0], [1, 5], [-1]],
  [[0], [2, 5], [0, 3], [2]],
]
const TWO = [
  [[0, 5], [2], [0, 5], [2, 6]],
  [[2, 6], [1], [2, 6], [0]],
  [[0, 3], [2, 5], [0, 3], [2]],
]
const SLOW = [
  [[0, 5], [1, 4], [0, 5], [-1]],
  [[0, 3], [0, 5], [1, 4], [0]],
  [[1, 4], [0, 3, 6], [1, 4], [0, 5]],
]
const BALLAD = [
  [[0], [0, 5], [0], [1, 4]],
  [[0, 5], [0], [0, 5], [0]],
  [[0], [1, 5], [0, 4], [0]],
]
const WALTZ = [
  [[0, 3], [2], [0, 3], [0]],
  [[0], [2, 4], [0], [1, 4]],
  [[1, 4], [0], [1, 4], [-1]],
]
const BOSSA = [
  [[0, 3, 6], [2, 5], [0, 3], [2, 5]],
  [[0, 3], [1, 4], [0, 3, 6], [2, 5]],
  [[0, 3, 6], [2, 5], [0, 3, 6], [1, 4]],
]

function figures(style: StyleDef, m: MeasureInput, tempo: number) {
  if (style.family === 'waltz') return WALTZ
  if (style.family === 'bossa') return BOSSA
  if (style.family === 'balladSwing') return BALLAD
  if (style.family === 'twofeel' || (m.twoFeel && (m.role === 'head' || m.role === 'intro'))) return TWO
  if (style.id === 'Jazz-Slow Swing' || tempo < 100) return SLOW
  if (style.id === 'Jazz-Up Tempo Swing' || tempo >= 210) return FAST
  if (style.id === 'Jazz-Medium Up Swing') return MEDIUM_UP
  return m.role === 'solo' ? SOLO : HEAD
}

type Stroke = { accent?: boolean; at: number; stop: number; chord: Chord; bar: number }
const sameChord = (a: Chord, b: Chord) => a.root === b.root && a.quality === b.quality && a.bass === b.bass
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
function voiceLine(hits: Stroke[], bars: MeasureInput[], ballad: boolean, last: number[] | undefined, random: () => number) {
  const { rich, chordsRange, bass } = bars[0]
  const range: [number, number] | undefined = ballad ? [chordsRange?.[0] ?? 40, Math.min(73, chordsRange?.[1] ?? 73)] : chordsRange
  const center = (ballad ? 64 : 66) + random() * 4
  const lift = random() < .5 ? 4 : -4
  let paths: Path[] = last ? [{ notes: last, cost: 0 }] : []
  for (const [i, h] of hits.entries()) {
    const next = hits.find((n, j) => j > i && !sameChord(n.chord, h.chord))?.chord ?? bars.at(-1)!.next
    const repeat = i > 0 && sameChord(hits[i - 1].chord, h.chord)
    const echo = repeat && h.at - hits[i - 1].at < 1.6
    const target = center + lift * Math.sin(Math.PI * h.at / (3 * bars[0].beats)) + (random() - .5) * 4
    const size = (rich ? 5 : 4) - Number(!rich && random() < .28)
    const choices = pianoVoices(h.chord, next, range, !!bass, rich)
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
        // Let two strokes rhyme, then move the melody while the chord
        // stays put. Prefer a step to another identical block or a leap.
        const step = Math.abs(top(p.notes) - top(notes))
        const lingering = repeat && p.prev && top(p.prev.notes) === top(p.notes)
        let melody = !echo && step === 0 ? 1.65 : 0
        if (lingering) melody = step === 0 ? 5 : step <= 3 ? -1 : 0
        const c = p.cost + motion(p.notes, notes, echo) + melody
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
function rhythm(bars: MeasureInput[], figure: number[][], swing: number, swingFeel: boolean) {
  const hits: Stroke[] = []
  for (const [bar, m] of bars.entries()) {
    const start = bar * m.beats
    const slots = figure[bar]
    for (const ch of m.chords) {
      if (!ch.chord || ch.beat >= m.beats) continue
      const from = start + ch.beat
      const stop = start + Math.min(m.beats, ch.beat + ch.beats)
      if (stop <= from) continue
      const prev = hits.at(-1)
      // A push belongs to the coming harmony but sounds in the previous
      // bar. Keep the head's third stroke free of another pickup.
      const room = ch.beat > 0 || m.role === 'solo' || (hits.at(-3)?.at ?? -Infinity) < start - m.beats
      const early = room && prev && prev.stop === from && prev.at <= from - 1.5 && slots.includes(ch.beat * 2 - 1)
      const play = (at: number) => hits.push({ at, stop, chord: ch.chord!, bar })
      if (stop - from <= 2) {
        const attack = early ? from - 1 + swing : from
        if (stop - from !== 2 || m.chords.length > 2) {
          play(attack)
          continue
        }
        if (m.beats === 3) {
          play(attack)
          // A split waltz bar has room for one quiet echo on the
          // two-beat harmony, whether the change falls on 2 or 3.
          const reply = slots.includes(2 * (ch.beat + 1))
          if (m.density === 1 || (m.density === 0 && reply)) play(from + 1)
          continue
        }
        // A chain of half-bar changes still has room for a response.
        // Echo a push on the swung eighth or answer on beat four.
        const busy = m.density === 1 && (ch.beat === 0 ? slots[0] <= 0 : slots[0] > 0)
        // The head answers just once at the start of the phrase. During
        // solos, follow the rhythm of the figure throughout the phrase.
        const reply = m.role !== 'solo' ? bar === 0 && ch.beat === 0
          : slots.length > 1 && (ch.beat === 0 ? early : slots[0] >= 0 && (slots.includes(6) || slots.includes(5)))
        const answer = busy || (m.density === 0 && reply)
        // Let the bass state the change alone when the figure falls on
        // the & of one or three. Keep section entries and cadences clear.
        const laidBack = swingFeel && m.bass && !early && !answer && m.density !== -1
          && !(m.first && ch.beat === 0) && !m.sectionEnd && !m.final
          && slots.includes(ch.beat * 2 + 1)
        play(laidBack ? from + swing : attack)
        if (answer) play(from + (early ? swing : 1))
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

function accentHits(hits: Stroke[], bars: MeasureInput[], swing: number) {
  // Match by chord span, not just clock time: never move a pickup
  // belonging to the next harmony into the current chord.
  for (const [bar, m] of bars.entries()) {
    if (m.cue == null) continue
    const start = bar * m.beats
    const cue = catchMelody(m, hits.map(h => h.at - start), swing)
    if (!cue) continue
    const hit = hits[cue.index]
    const ch = m.chords.find(c => c.beat <= cue.beat && c.beat + c.beats > cue.beat)
    if (hit.bar !== bar || hit.chord !== ch?.chord) continue
    hit.at = start + cue.beat
    hit.accent = true
  }
}

export function swingPianist(style: StyleDef, random: () => number) {
  const ballad = style.family === 'balladSwing'
  const bossa = style.family === 'bossa'
  const waltz = style.family === 'waltz'
  let previous: number[][] | undefined
  return (bars: MeasureInput[], tempo: number, swing: number, last?: number[]): NoteEvent[] => {
    const { density = 0, role } = bars[0]
    const head = role !== 'solo'
    const book = density < 0 ? SPARSE : figures(style, bars[0], tempo)
    // Keep the original swing figures in busy mode. Other feels add
    // responses to their own rhythm, never over the last beat of a cadence.
    const swingBook = book === HEAD || book === SOLO
    const pool = swingBook && density > 0 ? BUSY : book
    const options = pool.filter(f => f !== previous)
    previous = options[Math.floor(random() * options.length)]
    const figure = previous.map((slots, i) => {
      const m = bars[i]
      if (!m || density < 0 || swingBook) return slots
      if (m.sectionEnd || m.final) return slots.filter(s => s < 2 * (m.beats - 1))
      if (density === 0 && (head || i % 2 === 0)) return slots
      const extra = (bossa ? [6, 3, 1, 4] : [2 * m.beats - 2, 3, 2, 4])
        .find(s => slots.every(x => Math.abs(x - s) >= 2))
      return extra === undefined ? slots : [...slots, extra].sort((a, b) => a - b)
    })
    const subdivision = bossa ? .5 : swing
    const hits = rhythm(bars, figure, subdivision, style.family === 'swing')
    if (!hits.length) return []
    const line = voiceLine(hits, bars, ballad, last, random)
    // Retiming must not change the hand position inherited by the solo.
    accentHits(hits, bars, subdivision)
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
      // At fast tempos a short pickup still needs time to speak. A
      // ballad connects changes, while an electric bossa lifts between hits.
      const echo = i > 0 && sameChord(hits[i - 1].chord, hits[i].chord)
      const floor = Math.min(.95, tempo * .165 / 60)
      // Carry a syncopated change through the beat it leads into. Short
      // repeated jabs still lift, leaving room for the next answer.
      const carry = style.family === 'swing' && !echo && !Number.isInteger(at)
        ? Math.min(space * .7, .55 + length * .65) : 0
      const sustain = ballad ? space * (echo ? .74 : .89)
        : bossa ? Math.min(space * (echo ? .52 : .76), 1.65)
          : waltz && at % 3 === 0 ? space * .75 : Math.max(carry, length)
      const d = Math.max(.06, Math.min(space - .08, Math.max(floor, sustain)))
      const arc = Math.sin(Math.PI * at / (4 * bars[bar].beats))
      const energy = bars[bar].energy ?? .55
      accent = .72 * accent + (random() - .5) * .052
      const lift = echo ? -.036 : waltz && at % 3 === 0 ? .022 : 0
      const touch = .35 + lift + shade + .052 * arc + accent
        + (answer ? .01 : 0) - Math.max(0, .92 - d) * .15 - .012 * (line[i].length - 4)
      return { t, d, v: Math.max(.12, touch * (.84 + .32 * energy) * (hits[i].accent ? 1.12 : 1)), notes: line[i], track: 'chords',
        roll: .001 + random() * (ballad && d > 1 ? .008 : !bossa && d > 1 ? .005 : .002) }
    })
  }
}
