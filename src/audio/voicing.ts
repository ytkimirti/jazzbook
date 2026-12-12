// How the accompaniment voices a chord.
// Jazz: the two classic rootless left-hand forms (3-5-7-9 and 7-9-3-5 style, as in Bill Evans
// and Wynton Kelly comping), chosen per chord for the smoothest move from the last voicing,
// which gives the A/B/A alternation through a ii-V-I. Pop: close triads and sevenths with the root.
import { chordIntervals, chordTones, pitchClass, type Chord, type ChordTones } from '../lib/chords'
import {
  CORPUS_LOW_CLOSE, CORPUS_LOW_MOVE_NEW, CORPUS_LOW_MOVE_SAME, CORPUS_LOW_OPEN, CORPUS_SHAPES,
  CORPUS_SIZE_TRANS, CORPUS_TOP_MOVE_NEW, CORPUS_TOP_MOVE_SAME,
} from './compCorpus'

export type VoiceMode = 'jazz' | 'pop'

/** Rootless voicings as intervals above the root (each ascending). */
export function jazzForms(c: Chord): number[][] {
  const q = c.quality.replace(/\*[^*]*\*/g, '')
  const t = chordTones(q)
  const ten = t.tensions
  if (t.third === null && !t.sus) return [[0, 7, 12]]
  if (t.sus === 2) return t.seventh === null ? [[0, 2, 7], [7, 12, 14]] : [[2, 7, t.seventh, 12]]
  // an 11 chord is a dominant with the 4th in place of the 3rd
  if (t.sus || (t.third === 4 && t.seventh === 10 && ten.includes(5) && !ten.includes(6))) {
    const nine = ten.includes(1) ? 13 : 14
    const five = ten.includes(8) ? 8 : 7
    if (t.seventh !== null && ten.includes(9)) return [[5, 9, 10, nine], [10, nine, 17, 21]] // 13sus
    return t.seventh !== null ? [[5, five, 10, nine], [10, nine, 17, five + 12]] : [[5, 7, 12, 14], [7, 12, 14, 17]]
  }
  if (t.third === 4) {
    if (t.seventh === 10) {
      const alt = /alt/.test(q)
      if (!alt && ten.includes(1) && ten.includes(3)) return [[4, 10, 13, 15]]
      if (!alt && ten.includes(9) && ten.includes(6)) return [[4, 10, 14, 18], [10, 16, 18, 21]] // 13#11
      const sharp9 = ten.includes(3) && !ten.includes(1)
      const nine = alt || sharp9 ? 15 : ten.includes(1) ? 13 : 14
      const thirteen = alt || t.fifth === 8 || ten.includes(8) ? 8 : ten.includes(6) || t.fifth === 6 ? 6 : sharp9 && !ten.includes(9) ? 8 : 9
      return [[4, thirteen, 10, nine], [10, nine, 16, thirteen + 12]]
    }
    if (t.seventh === 11) {
      if (ten.includes(9)) return [[4, 9, 11, 14], [11, 14, 16, 21]] // maj13
      const five = t.fifth === 8 ? 8 : ten.includes(6) || t.fifth === 6 ? 6 : 7
      return [[4, five, 11, 14], [11, 14, 16, five + 12]]
    }
    if (t.fifth === 8) return [[4, 8, 12], [8, 12, 16]]
    // 6, 6/9 and a plain major chord: the jazz tonic sound
    return [[4, 7, 9, 14], [9, 14, 16, 19]]
  }
  // minor family
  const f = t.fifth
  if (f === 6) {
    if (q.startsWith('o^')) return [[3, 6, 11, 12], [11, 12, 15, 18]] // diminished major 7
    if (t.seventh === 10) return ten.includes(2) ? [[3, 6, 10, 14], [10, 14, 15, 18]] : [[3, 6, 10, 12], [10, 12, 15, 18]] // half-diminished
    return [[3, 6, 9, 12], [9, 12, 15, 18]] // diminished
  }
  const nine = ten.includes(1) ? 13 : 14
  if (t.seventh === 10) return ten.includes(5) ? [[3, 5, 10, 14], [10, 14, 15, 17]] : [[3, f, 10, nine], [10, nine, 15, f + 12]]
  if (t.seventh === 11) return [[3, f, 11, 14], [11, 14, 15, f + 12]]
  if (ten.includes(9)) return [[3, f, 9, 14], [9, 14, 15, f + 12]] // minor 6
  if (ten.includes(8)) return [[3, f, 8, 12], [8, 12, 15, f + 12]]
  return [[3, f, 12, 14], [f, 14, 15, f + 12]] // minor triad with the 9
}

/** Close-position chord tones with the root, every inversion. */
function popForms(c: Chord): number[][] {
  const t = chordTones(c.quality)
  if (t.third === null && !t.sus) return [[0, 7, 12]]
  const pcs = [0, t.third ?? t.sus ?? 5, t.fifth]
  if (t.seventh !== null) pcs.push(t.seventh)
  else if (t.tensions.includes(9)) pcs.push(9)
  // an altered note is what the chord is about (7#9, 7b9, 7#11)
  const altered = t.tensions.find((x) => [1, 3, 6, 8].includes(x))
  if (altered !== undefined && t.seventh !== null) pcs.push(altered)
  const sorted = [...new Set(pcs)].sort((a, b) => a - b)
  return sorted.map((_, k) => sorted.map((_, i) => sorted[(k + i) % sorted.length] + (k + i >= sorted.length ? 12 : 0)))
}

function cost(prev: number[] | null, notes: number[], center: number): number {
  const avg = notes.reduce((a, b) => a + b, 0) / notes.length
  let s = Math.abs(avg - center) * 0.35
  if (!prev?.length) return s
  if (prev.length === notes.length) for (let i = 0; i < notes.length; i++) s += Math.abs(notes[i] - prev[i])
  else s += Math.abs(avg - prev.reduce((a, b) => a + b, 0) / prev.length) * notes.length
  return s
}

/**
 * Voice a chord near the previous voicing. Jazz voicings keep their lowest note between C3 and B3,
 * the register a pianist's left hand comps in; `rich` adds a fifth voice on top.
 */
export function voiceFor(c: Chord, prev: number[] | null, mode: VoiceMode, rich = false, other = false): number[] {
  if (c.root === 'W') return prev ?? []
  const root = pitchClass(c.root)
  const forms = mode === 'jazz' ? jazzForms(c) : popForms(c)
  const [lo, hi, center] = mode === 'jazz' ? [48, 59, 60] : [53, 65, 63]
  let best: number[] = []
  let bestScore = Infinity
  for (const f of forms) {
    for (let r = root - 24; r <= root + 72; r += 12) {
      const notes = f.map((i) => r + i)
      if (notes[0] < lo || notes[0] > hi) continue
      // re-voicing the same chord: anything but the voicing already sounding
      if (other && prev && notes.every((n, i) => n === prev[i])) continue
      const s = cost(prev, notes, center)
      if (s < bestScore) {
        bestScore = s
        best = notes
      }
    }
  }
  // a chord with a single voicing plays it again
  if (!best.length && other) return voiceFor(c, prev, mode, rich)
  if (rich && mode === 'jazz' && best.length >= 4) {
    // a fifth voice on top: a colour the chord allows that the voicing lacks, else the second voice doubled
    const t = chordTones(c.quality)
    const has = new Set(best.map((n) => (n - root + 120) % 12))
    const pcs = [...has]
    // never a half step from a note already in the voicing (a 13 against a #5, an 11 against a major 3rd)
    const colour = [...t.tensions, t.third === 3 && t.fifth === 7 ? 5 : t.seventh === 10 && t.third === 4 ? 9 : 2].find(
      (x) => !has.has(x) && pcs.every((p) => (x - p + 12) % 12 !== 1 && (p - x + 12) % 12 !== 1),
    )
    const top = best[best.length - 1]
    best = [...best, colour === undefined ? best[1] + 12 : top + ((((root + colour - top) % 12) + 12) % 12 || 12)]
  }
  else if (rich && mode === 'pop' && best.length >= 3) best = [...best, best[0] + 12]
  return best
}

/** A voice pair a comping pianist avoids: a minor ninth, or the root a half step from a voice. */
function harsh(shape: number[]): boolean {
  for (let a = 0; a < shape.length; a++)
    for (let b = a + 1; b < shape.length; b++) {
      const iv = Math.abs(shape[b] - shape[a])
      if (iv === 13) return true
      if (iv === 1 && (((shape[a] % 12) + 12) % 12 === 0 || ((shape[b] % 12) + 12) % 12 === 0)) return true
    }
  return false
}

// the shapes for a chord quality and voicing size, as intervals above the root; the same for every root
const shapeCache = new Map<string, number[][]>()

function swingShapes(c: Chord, size: number): number[][] {
  const key = `${c.quality}|${size}`
  const hit = shapeCache.get(key)
  if (hit) return hit
  const t = chordTones(c.quality)
  const guide = t.third ?? t.sus ?? 5
  const seventh = t.seventh ?? (t.tensions.includes(9) ? 9 : null)
  const explicit = t.tensions.filter((n) => n !== 5 || !t.sus)
  const forms: number[][] = []
  for (const form of jazzForms(c)) {
    const pcs = form.map((n) => n % 12)
    const required = pcs.filter((n) => n === guide || n === seventh || explicit.includes(n))
    // Keep an altered fifth or altered ninth when stripping down a chord.
    const altered = pcs.filter((n) => n === t.fifth && t.fifth !== 7 || [1, 3, 6, 8].includes(n) && n !== guide)
    for (let mask = 1; mask < 1 << form.length; mask++) {
      const base = form.filter((_, i) => mask & (1 << i))
      if (base.length < 2 || base.length > size || size - base.length > 2) continue
      if (!required.every((n) => base.some((x) => x % 12 === n))) continue
      if (altered.length && !altered.some((n) => base.some((x) => x % 12 === n))) continue
      const add = size - base.length
      const hasRoot = base.some((n) => n % 12 === 0)
      const top = base[base.length - 1]
      if (add === 1 && !hasRoot) forms.push([top - top % 12, ...base].sort((a, b) => a - b))
      if (add === 2 && hasRoot) continue
      const shape = add === 2 ? [0, ...base, top + 12] : add === 1 ? [...base, top + 12] : base
      forms.push(shape)
      // Move one voice out of the cluster, preserving the pitch classes.
      if (add === 0 && shape.length >= 3) {
        forms.push([shape[0] - 12, ...shape.slice(1)])
        forms.push([...shape.slice(0, -1), top + 12])
      }
    }
    // A dense explicit voicing may have more guide and color tones than the requested size.
    forms.push(form)
  }
  const seen = new Set<string>()
  const shapes = forms.filter((f) => {
    const k = f.join()
    if (seen.has(k) || harsh(f)) return false
    seen.add(k)
    return true
  })
  shapeCache.set(key, shapes)
  return shapes
}

/** Revoice the chord around its guide tones. Choose the top note as a moving voice and
 * allow the lower voices to thin out, double, or open up across both hands. */
export function swingVoice(
  c: Chord, prev: number[] | null, size: number, anchor: number, spread: number, vary: boolean, random: () => number,
  range?: [number, number],
): number[] {
  const root = pitchClass(c.root)
  const t = chordTones(c.quality)
  if (t.third === null && !t.sus) return voiceFor(c, prev, 'jazz')
  const loMin = range ? Math.max(48, range[0]) : 48
  const hiMax = range ? Math.min(85, range[1]) : 85
  let best: number[] = []
  let bestCost = Infinity
  for (const f of swingShapes(c, size)) for (let octave = 3; octave <= 6; octave++) {
    const lo = root + octave * 12 + f[0]
    // the left hand stays above the walking bass's upper range (it reaches E3)
    if (lo < loMin || lo > 67) continue
    const notes = f.map((n) => root + octave * 12 + n)
    const top = notes[notes.length - 1]
    if (top > hiMax || top - lo > 22 || (lo < 53 && notes[1] - lo <= 3)) continue
    let score = 1.8 * Math.abs(size - notes.length) + .30 * Math.abs(top - anchor) + .36 * Math.abs(top - lo - spread)
    if (prev?.length) {
      const topMove = Math.abs(top - prev[prev.length - 1])
      score += .21 * topMove + .10 * Math.abs(lo - prev[0])
      if (vary && topMove === 0) score += 1.55
      for (const n of notes) {
        let move = Infinity
        for (const p of prev) move = Math.min(move, Math.abs(n - p))
        score += .21 * move
      }
    }
    score += Math.log(-Math.log(Math.max(.000001, random()))) * .64
    if (score < bestCost) {
      bestCost = score
      best = notes
    }
  }
  return best.length ? best : voiceFor(c, prev, 'jazz')
}

// ---------------- corpus voicings ----------------
// Shapes a working pianist played on each chord type (src/audio/compCorpus.ts), placed for the
// smoothest move from the last voicing and the register he comps in.

/** the chord types the corpus is grouped by; mirrors chordclass.py in the corpus scripts */
export function compClass(t: ChordTones): string {
  if (t.sus) return 'sus'
  if (t.third === 4) {
    if (t.fifth === 8 && t.seventh === null) return 'aug'
    if (t.seventh === 11) return 'maj7'
    if (t.seventh === 10) return t.fifth === 8 || t.tensions.some((x) => x === 1 || x === 3 || x === 8) ? 'alt' : 'dom'
    return 'six'
  }
  if (t.third === 3) {
    if (t.fifth === 6) return t.seventh === 10 ? 'hdim' : 'dim'
    if (t.seventh === 11) return 'minmaj'
    return t.seventh === 10 ? 'min7' : 'min'
  }
  return 'other'
}

/**
 * What a voicing of this chord symbol may and must hold, as pitch classes above the root. Every note the symbol
 * writes sounds (bar the root and a plain fifth; "alt" needs any one alteration); the colours a pianist adds are
 * allowed only where they cannot contradict it (no 9 beside a b9 or #9, no 13 beside a b13 or #5, no b13 beside a 13,
 * no plain fifth beside an altered one), and a plain triad also takes the seventh a jazz pianist adds to it.
 */
/**
 * Strict notes for a chord symbol (used by chord diagrams and explicit-alteration checks): every written note
 * sounds (bar the root and a plain fifth; "alt" needs any one alteration), and added colours never contradict it.
 */
export function chordNotes(q: string, bass: number | null = null): { allowed: Set<number>; required: number[]; anyOf: number[] } {
  const t = chordTones(q)
  const written = chordIntervals(q)
  const alt = /alt/.test(q)
  const altered = [...t.tensions.filter((x) => x === 1 || x === 3 || x === 6 || x === 8), ...(t.fifth !== 7 ? [t.fifth] : [])]
  const plain = t.seventh === null && t.tensions.length === 0
  const colours = t.third === 3 && t.fifth === 6 ? [2, 5, 8, ...(t.seventh === 10 ? [] : [9, 11])] // half-diminished, diminished
    : alt ? [1, 3, 6, 8]
      : t.third === 4 && t.seventh === 10 ? [2, 9] // dominant: 9, 13
        : t.third === 4 ? [2, 9, ...(plain ? [11] : [])] // major: 9, 6, a triad's major 7th
          : t.third === 3 ? [2, 5, ...(plain ? [9, 10] : [])] // minor: 9, 11, a triad's 6th or 7th
            : []
  const allowed = new Set([0, ...written])
  for (const x of colours) {
    if (x === 2 && !alt && (t.tensions.includes(1) || t.tensions.includes(3))) continue
    if (x === 9 && (t.fifth === 8 || t.tensions.includes(8))) continue
    if (x === 8 && t.tensions.includes(9)) continue
    allowed.add(x)
  }
  if (t.fifth !== 7) allowed.delete(7)
  const required = written.filter((x) => x !== 0 && x !== 7 && !(alt && altered.includes(x)))
  // a slash chord's bass (as an interval above the root): no added note a half step from it
  if (bass !== null) for (const x of allowed) if (!written.includes(x) && ((x - bass + 12) % 12 === 1 || (bass - x + 12) % 12 === 1)) allowed.delete(x)
  return { allowed, required, anyOf: alt ? altered : [] }
}

/**
 * Comping notes for a chord symbol: like chordNotes(), except plain jazz symbols (^7, 7, -7, h7, 6) allow authentic
 * pianist substitutions (6/9 on ^7, Dorian 13 on -7, contextual tensions on plain 7, and 2-note shells) while
 * explicit extensions and alterations stay strictly required.
 */
export function compChordNotes(q: string, bass: number | null = null): { allowed: Set<number>; required: number[]; anyOf: number[] } {
  const base = chordNotes(q, bass)
  const t = chordTones(q)
  const alt = /alt/.test(q)
  const plainMaj7 = t.third === 4 && t.seventh === 11 && t.fifth === 7 && t.tensions.length === 0
  const plainDom7 = t.third === 4 && t.seventh === 10 && t.fifth === 7 && t.tensions.length === 0 && !alt
  const plainMin7 = t.third === 3 && t.seventh === 10 && t.fifth === 7 && t.tensions.length === 0
  const plainHdim = t.third === 3 && t.fifth === 6 && t.seventh === 10 && t.tensions.length === 0
  const plainSix = t.third === 4 && t.seventh === null && t.fifth === 7 && t.tensions.length === 1 && t.tensions[0] === 9
  const addAllowed = (xs: number[]) => {
    for (const x of xs) {
      if (bass !== null && ((x - bass + 12) % 12 === 1 || (bass - x + 12) % 12 === 1)) continue
      base.allowed.add(x)
    }
  }
  if (plainMaj7) return { allowed: base.allowed, required: [], anyOf: [4, 11] }
  if (plainDom7) {
    addAllowed([1, 3, 6, 8])
    return { allowed: base.allowed, required: [], anyOf: [4, 10] }
  }
  if (plainMin7) {
    addAllowed([9])
    return { allowed: base.allowed, required: [], anyOf: [3, 10] }
  }
  if (plainHdim) return { allowed: base.allowed, required: [], anyOf: [6, 10] }
  if (plainSix) return { allowed: base.allowed, required: [], anyOf: [4, 9] }
  // suspended chords (7sus, 9sus, 13sus, sus4) take natural 9th and 13th colours unless contradicted by b9/b13
  if (t.sus) {
    const susCol: number[] = []
    if (!t.tensions.includes(1) && !t.tensions.includes(3)) susCol.push(2)
    if (t.seventh !== null && t.fifth !== 8 && !t.tensions.includes(8) && !t.tensions.includes(1)) susCol.push(9)
    addAllowed(susCol)
    return base
  }
  return base
}

const toLogCost = (counts: number[], smooth = 0.5) => {
  const total = counts.reduce((a, b) => a + b, 0) + smooth * counts.length
  return counts.map((n) => -Math.log((n + smooth) / total))
}

const lowOpenCost = toLogCost(CORPUS_LOW_OPEN)
const lowCloseCost = toLogCost(CORPUS_LOW_CLOSE)
const topMoveNewCost = toLogCost(CORPUS_TOP_MOVE_NEW)
const topMoveSameCost = toLogCost(CORPUS_TOP_MOVE_SAME)
const lowMoveNewCost = toLogCost(CORPUS_LOW_MOVE_NEW)
const lowMoveSameCost = toLogCost(CORPUS_LOW_MOVE_SAME)
// Pointwise mutual information -log(P(curSize | prevSize) / P(curSize)): preserves marginal size distribution while keeping texture continuity
const sizeMarginal = CORPUS_SIZE_TRANS[0].map((_, j) => CORPUS_SIZE_TRANS.reduce((s, r) => s + r[j], 0) + 6)
const sizeGrand = sizeMarginal.reduce((a, b) => a + b, 0)
const sizePmiCost = CORPUS_SIZE_TRANS.map((row) => {
  const rowSum = row.reduce((a, b) => a + b, 0) + 6
  return row.map((n, j) => -Math.log(((n + 1) / rowSum) / (sizeMarginal[j] / sizeGrand)))
})

type CorpusRow = {
  shape: number[]; prior: number; lo0: number; hi0: number; mean0: number; homeLo: number; open: boolean; minLo: number; sizeIdx: number
  pcs3: number[]; pcs7: number[]; hasNat9: boolean; hasAlt9: boolean; hasNat13: boolean; hasAlt13: boolean
}

const parsedCorpus = new Map<string, { shape: number[]; n: number; homeLo: number }[]>()
function corpusClass(cls: string) {
  let hit = parsedCorpus.get(cls)
  if (!hit) {
    hit = (CORPUS_SHAPES[cls] ?? '').split(' ').filter(Boolean).map((e) => {
      const [s, rest] = e.split('*')
      const [n, lo] = rest.split('@')
      return { shape: s.split('.').map(Number), n: Number(n), homeLo: lo ? Number(lo) : 54 }
    })
    parsedCorpus.set(cls, hit)
  }
  return hit
}

function domContext(c: Chord, next: Chord | null): string {
  if (!next || next.root === 'W') return 'dom_other'
  const iv = (pitchClass(next.root) - pitchClass(c.root) + 12) % 12
  const nc = compClass(chordTones(next.quality))
  if (iv === 5) {
    if (nc === 'min7' || nc === 'min' || nc === 'minmaj' || nc === 'hdim') return 'dom_min'
    if (nc === 'maj7' || nc === 'six') return 'dom_maj'
  }
  if (iv === 11) return 'dom_sub'
  return 'dom_other'
}

/** whether a voicing (intervals above the root, ascending) is a clean, unmistakable comping shape for this chord symbol */
export function compShapeOk(q: string, shape: number[], bass: number | null = null): boolean {
  const t = chordTones(q)
  const cls = compClass(t)
  const { allowed, required, anyOf } = compChordNotes(q, bass)
  const plainDom = cls === 'dom' && t.fifth === 7 && t.tensions.length === 0
  const plainMin = cls === 'min7' && t.fifth === 7 && t.tensions.length === 0
  const plainHdim = cls === 'hdim' && t.tensions.length === 0
  const plainSix = cls === 'six' && t.fifth === 7 && t.tensions.length === 1 && t.tensions[0] === 9
  const pcs = new Set(shape.map((x) => x % 12))
  // at least two different notes, strictly ascending, realistic span <= 22, no hollow 2-PC stacks on 3+ notes, no harsh clashes or top-voice m2 rubs
  if (pcs.size < 2 || harsh(shape) || shape.some((x, i) => i > 0 && x <= shape[i - 1])) return false
  if (shape[shape.length - 1] - shape[0] > 22) return false
  if (shape.length >= 3 && (pcs.size < 3 || shape[shape.length - 1] - shape[shape.length - 2] === 1)) return false
  // preserve unmistakable chord identity on plain symbols while allowing authentic 2-note shells:
  // - plain dominant: 3+ notes require the tritone (3+b7); 2-note shells must be 3+b7 or root+guide (no bare D-F/B-D#)
  if (plainDom) {
    if (shape.length >= 3) {
      if (!pcs.has(4) || !pcs.has(10)) return false
    } else if (!((pcs.has(4) && pcs.has(10)) || (pcs.has(0) && (pcs.has(4) || pcs.has(10))))) return false
  }
  // - plain minor 7: 3+ notes require b3 (never reads as sus4/C5); forbid bare b3+13 tritone (even octave-doubled)
  if (plainMin) {
    if (shape.length >= 3 && !pcs.has(3)) return false
    if (pcs.size === 2 && pcs.has(3) && pcs.has(9)) return false
  }
  // - plain half-dim: 3+ notes require b5 (never reads as plain m7)
  if (plainHdim && shape.length >= 3 && !pcs.has(6)) return false
  // - plain major 6: 3+ notes require the major 3rd
  if (plainSix && shape.length >= 3 && !pcs.has(4)) return false
  // no natural+altered rub on the same degree on dominant chords (9+b9/#9, 13+b13, 5+b13)
  if (cls === 'dom' && ((pcs.has(2) && (pcs.has(1) || pcs.has(3))) || (pcs.has(8) && (pcs.has(9) || pcs.has(7))))) return false
  return [...pcs].every((x) => allowed.has(x)) && required.every((x) => pcs.has(x))
    && (!anyOf.length || anyOf.some((x) => pcs.has(x)))
}

function minimumBottomNote(gap: number, bassOk: boolean) {
  return gap >= 7 && bassOk ? 40 : gap >= 6 && bassOk ? 45 : gap >= 4 ? 48 : 53
}

const corpusCache = new Map<string, CorpusRow[]>()
/** the corpus shapes that fit this chord symbol (chordNotes), with a cost for how rarely he played each */
function corpusShapes(c: Chord, next: Chord | null): CorpusRow[] {
  const q = c.quality
  const t = chordTones(q)
  const cls = compClass(t)
  // plain dominant 7 picks from resolution-specific shapes (V7->min, V7->maj, tritone sub, other)
  const bucket = cls === 'dom' && t.fifth === 7 && t.tensions.length === 0 ? domContext(c, next) : cls
  // ii-7 resolving up a 4th to V7 keeps its b7 so the b7 -> 3 guide-tone line resolves cleanly
  const iiv = cls === 'min7' && t.fifth === 7 && t.tensions.length === 0 && !!next && next.root !== 'W'
    && (pitchClass(next.root) - pitchClass(c.root) + 12) % 12 === 5
    && ['dom', 'alt'].includes(compClass(chordTones(next.quality)))
  const bass = c.bass ? (pitchClass(c.bass) - pitchClass(c.root) + 12) % 12 : null
  const key = `${q}|${bucket}|${iiv ? 1 : 0}/${bass ?? ''}`
  const hit = corpusCache.get(key)
  if (hit) return hit
  // chord-specific tones permitted as the bass note of an open low shell (< C3): never a tension (#11, 13, #9)
  const stablePcs = new Set<number>([0, t.fifth])
  if (t.third !== null) stablePcs.add(t.third)
  if (t.seventh !== null) stablePcs.add(t.seventh)
  const filterRows = (src: string) => corpusClass(src).filter(({ shape }) => {
    if (iiv && !shape.some((x) => x % 12 === 10)) return false
    return compShapeOk(q, shape, bass)
  })
  let rows = filterRows(bucket)
  if (rows.length < 10 && bucket !== cls) rows = filterRows(cls)
  const total = rows.reduce((a, r) => a + r.n, 0)
  const out = rows.map(({ shape, n, homeLo }) => {
    const gap0 = shape[1] - shape[0]
    const loPc = shape[0] % 12
    // acoustic low-interval limits: close clusters stay above F3, 3rds/4ths above C3, tritones above A2,
    // wide open shells down to E2 only when the bottom note is a chord tone (and matches the slash bass when written)
    const bassOk = stablePcs.has(loPc) && (bass === null || loPc === bass)
    const minLo = minimumBottomNote(gap0, bassOk)
    const pcs = new Set(shape.map((x) => x % 12))
    const pcs3 = t.third !== null ? shape.filter((x) => x % 12 === t.third) : []
    const pcs7 = t.seventh !== null ? shape.filter((x) => x % 12 === t.seventh) : []
    return {
      shape,
      prior: -Math.log(n / total),
      lo0: shape[0],
      hi0: shape[shape.length - 1],
      mean0: shape.reduce((a, b) => a + b, 0) / shape.length,
      homeLo,
      open: gap0 >= 6,
      minLo,
      sizeIdx: Math.min(5, Math.max(0, shape.length - 2)),
      pcs3,
      pcs7,
      hasNat9: pcs.has(2),
      hasAlt9: pcs.has(1) || pcs.has(3),
      hasNat13: pcs.has(9),
      hasAlt13: pcs.has(8),
    }
  })
  corpusCache.set(key, out)
  return out
}

// Playable hand positions for a whole-phrase search. Use the recorded
// shapes as vocabulary, keeping the defining tones audible for practice.
export function pianoVoices(c: Chord, next: Chord | null, range: [number, number] | undefined, bass: boolean, rich: boolean) {
  const root = pitchClass(c.root)
  const tones = chordTones(c.quality)
  const voices: { notes: number[]; weight: number }[] = []
  for (const row of corpusShapes(c, next)) {
    if (row.shape.length < (rich ? 4 : 3) || row.shape.length > 6) continue
    if ((tones.third !== null && !row.pcs3.length) || (tones.seventh !== null && !row.pcs7.length)) continue
    const min = Math.max(row.minLo, range?.[0] ?? 0, bass ? 48 : 43)
    const max = Math.min(range?.[1] ?? 84, 76)
    const rooted = row.shape.some(n => n % 12 === 0)
    for (let base = root + 12 * Math.ceil((min - row.lo0 - root) / 12); base + row.hi0 <= max; base += 12) {
      if (base + row.lo0 > 62) break
      voices.push({ notes: row.shape.map(n => base + n), weight: .29 * row.prior + (!bass && !rooted ? 4 : 0) })
    }
  }
  // Extended symbols can leave only one recorded hand position in the
  // middle register. Turn it over without losing any of the written tones:
  // tuck the top voice inside, or bring an inner voice up to sing.
  if (new Set(voices.map(v => v.notes.at(-1)! % 12)).size < 3) {
    const slash = c.bass ? (pitchClass(c.bass) - root + 12) % 12 : null
    for (const { notes, weight } of voices.slice()) {
      for (let i = 1; i < notes.length; i++) {
        const moved = notes[i] + (i === notes.length - 1 ? -12 : 12)
        if (moved <= notes[0] || moved > Math.min(76, range?.[1] ?? 76)) continue
        if (i < notes.length - 1 && moved <= notes.at(-1)!) continue
        const turn = notes.slice()
        turn[i] = moved
        turn.sort((a, b) => a - b)
        // The bottom note already qualified for this register and never moves.
        if (turn[0] < minimumBottomNote(turn[1] - turn[0], true)) continue
        if (voices.some(v => v.notes.length === turn.length && turn.every((n, j) => n === v.notes[j]))) continue
        if (!compShapeOk(c.quality, turn.map(n => n - root), slash)) continue
        voices.push({ notes: turn, weight: weight + .5 })
      }
    }
  }
  if (!voices.length) voices.push({ notes: swingVoice(c, null, rich ? 5 : 4, 67, 13, false, () => .5, range), weight: 0 })
  return voices
}

// weights fitted against the multi-pillar v4 benchmark; the offline corpus scripts adjust them to compare settings
// noise/octNoise randomise the shape and octave choice; liveNoise/liveOctNoise replace them in swing and waltz (ballads and
// bossa keep the calmer ones), where the recorded pianists move the top voice about half again as far as Jazzbook did (v7
// scorer, checked through the recordings' own band-subtraction and transcription path)
export const CORPUS_TUNING = {
  prior: 1.0, home: 0.62, low: 0.25, anchor: 0.03, octNoise: 0.50,
  octTopMove: 0.48, octLowMove: 0.28, lead: 0.14,
  shapeTopMove: 0.52, shapeLowMove: 0.25, shapeLead: 0.12, shapeHome: 0.45, shapeAnchor: 0.03,
  guideTone: 0.80, sameOverlap: 0.45, cliff: 0.25, sizeJump: 0.25, colorLock: 6.0,
  sizePmi: 0.85, same: 1.35, noise: 0.92, minLow: 40, hold: 0.40, rich: 2, liveNoise: 2.0, liveOctNoise: 1.2,
}

export interface CorpusVoiceCtx {
  prevChord?: Chord | null
  sameGap?: number
  maxTop?: number
  // swing and waltz: pick among good voicings more freely, as real pianists do (ballads and bossa stay calmer)
  lively?: boolean
}

// Module-level scratch buffer for symmetric EMD (prev -> cur) to avoid per-call allocations
const prevMinD = [0, 0, 0, 0, 0, 0, 0, 0]

/**
 * Two-level hierarchical voicing picker with sequence-level voice leading:
 * 1) For each candidate shape, pick its octave placement using symmetric voice-leading EMD,
 *    cycle-of-4ths guide-tone resolution (7th -> 3rd), register contour, and home keyboard zone.
 * 2) Choose the shape from its empirical frequency, texture continuity (PMI + anti-whiplash),
 *    symmetric voice leading, guide-tone resolution, same-chord overlap/color-lock, and cliff prevention.
 */
export function corpusVoice(
  c: Chord, prev: number[] | null, anchor: number, vary: boolean, random: () => number,
  rich = false, next: Chord | null = null, range?: [number, number], ctx?: CorpusVoiceCtx,
): number[] | null {
  const shapes = corpusShapes(c, next)
  if (shapes.length < 3) return null
  const T = CORPUS_TUNING
  const noise = ctx?.lively ? T.liveNoise : T.noise
  // the firm preferences (rich comping's fuller chords, a dominant keeping its colour) scale with the
  // lively noise so they hold as firmly as at the 0.92 they were fitted with
  const firm = ctx?.lively ? Math.max(1, T.liveNoise / 0.92) : 1
  const octNoise = ctx?.lively ? T.liveOctNoise : T.octNoise
  const instLo = range ? Math.max(T.minLow, range[0]) : T.minLow
  const maxTop = ctx?.maxTop ?? 76
  const instHi = Math.min(range ? range[1] : 85, maxTop)
  const root = pitchClass(c.root)
  const cls = compClass(chordTones(c.quality))
  let bestShape: number[] | null = null
  let bestBase = 0
  let bestCost = Infinity
  const hasPrev = !!(prev && prev.length)
  const prevLen = hasPrev ? prev.length : 0
  const prevLo = hasPrev ? prev[0] : 0
  const prevTop = hasPrev ? prev[prevLen - 1] : 0
  let prevCen = anchor
  if (hasPrev) {
    let s = 0
    for (let j = 0; j < prevLen; j++) s += prev[j]
    prevCen = s / prevLen
  }
  const prevSizeIdx = hasPrev ? Math.min(5, Math.max(0, prevLen - 2)) : 0
  const tMoveCost = vary ? topMoveSameCost : topMoveNewCost
  const lMoveCost = vary ? lowMoveSameCost : lowMoveNewCost
  const pmiRow = hasPrev ? sizePmiCost[prevSizeIdx] : null
  const closeSame = vary && (ctx?.sameGap ?? 2.0) <= 2.5
  const topLim = closeSame ? 4 : 5
  const loLim = closeSame ? 5 : 6

  // Cycle-of-4ths (7->3, 3->7) and tritone-sub (3->3, 7->7) guide-tone tracking from previous chord
  const prevChord = !vary && ctx?.prevChord && ctx.prevChord.root !== 'W' ? ctx.prevChord : null
  const rootMove = prevChord ? (root - pitchClass(prevChord.root) + 12) % 12 : -1
  const isCycle4 = hasPrev && rootMove === 5
  const isTriSub = hasPrev && rootMove === 11
  const wantGuide = isCycle4 || isTriSub
  const prev7s: number[] = []
  const prev3s: number[] = []
  if (wantGuide && prevChord) {
    const pr = pitchClass(prevChord.root)
    const pt = chordTones(prevChord.quality)
    for (let j = 0; j < prevLen; j++) {
      const n = prev![j]
      const rel = ((n - pr) % 12 + 12) % 12
      if (pt.seventh !== null && rel === pt.seventh) prev7s.push(n)
      if (pt.third !== null && rel === pt.third) prev3s.push(n)
    }
  }

  // Intra-chord dominant color lock: keep natural vs altered 9/13 consistent within the same chord span
  let prevHasNat9 = false, prevHasAlt9 = false, prevHasNat13 = false, prevHasAlt13 = false
  const checkColorLock = vary && hasPrev && (cls === 'dom' || cls === 'alt')
  if (checkColorLock) {
    for (let j = 0; j < prevLen; j++) {
      const rel = ((prev![j] - root) % 12 + 12) % 12
      if (rel === 2) prevHasNat9 = true
      if (rel === 1 || rel === 3) prevHasAlt9 = true
      if (rel === 9) prevHasNat13 = true
      if (rel === 8) prevHasAlt13 = true
    }
  }

  for (let si = 0; si < shapes.length; si++) {
    const row = shapes[si]
    const shape = row.shape
    const slen = shape.length
    if (rich && slen < 4) continue
    const loFloor = Math.max(instLo, row.minLo)
    const kMin = Math.ceil((loFloor - root - row.lo0) / 12)
    const kMax = Math.min(Math.floor((74 - root - row.lo0) / 12), Math.floor((instHi - root - row.hi0) / 12))
    if (kMin > kMax) continue

    let colorPen = 0
    if (checkColorLock) {
      if ((prevHasNat13 && !prevHasAlt13 && row.hasAlt13 && !row.hasNat13)
        || (prevHasAlt13 && !prevHasNat13 && row.hasNat13 && !row.hasAlt13)) colorPen += T.colorLock * firm
      if ((prevHasNat9 && !prevHasAlt9 && row.hasAlt9 && !row.hasNat9)
        || (prevHasAlt9 && !prevHasNat9 && row.hasNat9 && !row.hasAlt9)) colorPen += T.colorLock * firm
    }
    const sizeJumpPen = hasPrev ? T.sizeJump * Math.max(0, Math.abs(slen - prevLen) - 1) : 0
    const baseShapeCost = T.prior * row.prior
      + (pmiRow ? T.sizePmi * pmiRow[row.sizeIdx] : 0)
      + sizeJumpPen
      + colorPen
      + (rich && slen < 5 ? T.rich * firm : 0)
      + Math.log(-Math.log(Math.max(1e-6, random()))) * noise

    // Exact per-row negative credit bound so losing shapes exit before octave & EMD work
    // Cycle-of-4ths resolves prev7->cur3 (primary) and prev3->cur7; tritone sub resolves prev3->cur3 (primary) and prev7->cur7
    const gtPriPrev = isTriSub ? prev3s : prev7s
    const gtSecPrev = isTriSub ? prev7s : prev3s
    const hasGtPri = wantGuide && gtPriPrev.length > 0 && row.pcs3.length > 0
    const hasGtSec = wantGuide && gtSecPrev.length > 0 && row.pcs7.length > 0
    const rowMaxCredit = (hasGtPri ? T.guideTone : 0) + (hasGtSec ? 0.4 * T.guideTone : 0) + (closeSame ? 1.35 * T.sameOverlap : 0)
    if (baseShapeCost - rowMaxCredit >= bestCost) continue

    // Fast pre-check over valid octaves: if even the cheapest outer-voice + home cost cannot beat bestCost, skip EMD completely
    let canWin = false
    for (let k = kMin; k <= kMax; k++) {
      const base = root + k * 12
      const lo = base + row.lo0
      const top = base + row.hi0
      const cen = base + row.mean0
      let minExtra = T.shapeHome * (((lo - row.homeLo) ** 2) / 16) + T.shapeAnchor * Math.abs(cen - anchor)
      if (hasPrev) {
        const dt = top > prevTop ? top - prevTop : prevTop - top
        const dl = lo > prevLo ? lo - prevLo : prevLo - lo
        const dc = cen > prevCen ? cen - prevCen : prevCen - cen
        minExtra += T.shapeTopMove * tMoveCost[dt < 15 ? dt : 15] + T.shapeLowMove * lMoveCost[dl < 15 ? dl : 15]
        if (dt > topLim) minExtra += T.cliff * (dt - topLim)
        if (dl > loLim) minExtra += 0.7 * T.cliff * (dl - loLim)
        if (dc > 4.5) minExtra += 0.8 * T.cliff * (dc - 4.5)
      }
      if (baseShapeCost + minExtra - rowMaxCredit < bestCost) {
        canWin = true
        break
      }
    }
    if (!canWin) continue

    const lCost = row.open ? lowOpenCost : lowCloseCost
    let chosenBase = 0
    let chosenExtra = 0
    let bestOct = Infinity

    for (let k = kMin; k <= kMax; k++) {
      const base = root + k * 12
      const lo = base + row.lo0
      const top = base + row.hi0
      const cen = base + row.mean0
      const lc = lCost[Math.min(lCost.length - 1, Math.max(0, lo - 40))]
      const hc = ((lo - row.homeLo) ** 2) / 16
      const anc = Math.abs(cen - anchor)
      let tm = 0
      let lm = 0
      let symEmd = 0
      let cliffPen = 0
      let gtBonus = 0
      let ovBonus = 0
      let sameExact = false

      if (hasPrev) {
        const dt = top > prevTop ? top - prevTop : prevTop - top
        const dl = lo > prevLo ? lo - prevLo : prevLo - lo
        const dc = cen > prevCen ? cen - prevCen : prevCen - cen
        tm = tMoveCost[dt < 15 ? dt : 15]
        lm = lMoveCost[dl < 15 ? dl : 15]
        if (dt > topLim) cliffPen += T.cliff * (dt - topLim)
        if (dl > loLim) cliffPen += 0.7 * T.cliff * (dl - loLim)
        if (dc > 4.5) cliffPen += 0.8 * T.cliff * (dc - 4.5)

        // Symmetric voice-leading EMD + exact note overlap
        for (let j = 0; j < prevLen; j++) prevMinD[j] = 99
        let curToPrev = 0
        let exactMatches = 0
        sameExact = vary && slen === prevLen
        for (let i = 0; i < slen; i++) {
          const n = base + shape[i]
          let bestD = 99
          for (let j = 0; j < prevLen; j++) {
            const p = prev![j]
            const d = n > p ? n - p : p - n
            if (d < bestD) bestD = d
            if (d < prevMinD[j]) prevMinD[j] = d
          }
          curToPrev += bestD
          if (bestD === 0) exactMatches++
          if (sameExact && n !== prev![i]) sameExact = false
        }
        let prevToCur = 0
        for (let j = 0; j < prevLen; j++) prevToCur += prevMinD[j]
        symEmd = 0.5 * (curToPrev / slen + prevToCur / prevLen)
        if (closeSame) {
          const union = slen + prevLen - exactMatches
          const jacc = exactMatches / Math.max(1, union)
          ovBonus = -T.sameOverlap * (sameExact ? 0.25 : jacc + (dt >= 1 && dt <= 4 && exactMatches >= 1 ? 0.35 : 0))
        }

        // Cycle-of-4ths (7->3, 3->7) and tritone-sub (3->3, 7->7) guide-tone resolution
        if (hasGtPri) {
          let bestPri = 99
          for (let a = 0; a < gtPriPrev.length; a++) for (let b = 0; b < row.pcs3.length; b++) {
            const d = Math.abs(base + row.pcs3[b] - gtPriPrev[a])
            if (d < bestPri) bestPri = d
          }
          gtBonus += bestPri <= 1 ? -T.guideTone : bestPri === 2 ? -0.75 * T.guideTone : 0.45 * T.guideTone
        }
        if (hasGtSec) {
          let bestSec = 99
          for (let a = 0; a < gtSecPrev.length; a++) for (let b = 0; b < row.pcs7.length; b++) {
            const d = Math.abs(base + row.pcs7[b] - gtSecPrev[a])
            if (d < bestSec) bestSec = d
          }
          if (bestSec <= 2) gtBonus -= 0.4 * T.guideTone
        }
      }

      const octScore = T.home * hc + T.low * lc + T.anchor * anc
        + T.octTopMove * tm + T.octLowMove * lm + T.lead * symEmd + cliffPen + gtBonus + ovBonus
        + (kMin < kMax ? Math.log(-Math.log(Math.max(1e-6, random()))) * octNoise : 0)
      if (octScore < bestOct) {
        bestOct = octScore
        chosenBase = base
        chosenExtra = T.shapeTopMove * tm + T.shapeLowMove * lm + T.shapeLead * symEmd
          + T.shapeHome * hc + T.shapeAnchor * anc + cliffPen + gtBonus + ovBonus
          + (sameExact ? T.same : 0)
      }
    }

    const shapeCost = baseShapeCost + chosenExtra
    if (shapeCost < bestCost) {
      bestCost = shapeCost
      bestBase = chosenBase
      bestShape = shape
    }
  }
  return bestShape ? bestShape.map((s) => bestBase + s) : null
}
