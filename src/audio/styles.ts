import { catchMelody, cueBeat } from './melody'
// Accompaniment styles: turn a measure of chords into note and drum events.
import { frettedNotes, GUITAR, jazzFretting } from '../lib/guitar'
import { bassNote, chordTones, pitchClass, voiceChord, type Chord } from '../lib/chords'
import { CORPUS_TUNING, compClass, compShapeOk, corpusVoice, swingVoice, voiceFor, type VoiceMode } from './voicing'
import { CORPUS_PHRASES, CORPUS_PHRASES_FAST } from './compPhrases'
import type { Drum } from './drums'
import { COMP_RHYTHMS } from './compRhythms'
import {
  CORPUS_BALLAD_RHYTHMS, CORPUS_BOSSA_RHYTHMS, CORPUS_RHYTHMS, CORPUS_RHYTHMS_FAST,
  CORPUS_SLOT_VEL, CORPUS_WALTZ_RHYTHMS,
} from './compCorpus'

export type Track = 'chords' | 'pad' | 'bass' | 'drums'

export interface NoteEvent {
  anticipates?: Chord // bass brings the following harmony in early
  roll?: number // seconds between fingers on a piano chord
  t: number // beats from measure start
  d: number // beats
  notes: number[]
  v: number
  track: Exclude<Track, 'drums'>
}
export interface DrumEvent {
  t: number
  v: number
  drum: Drum
}

export type Family =
  | 'swing'
  | 'twofeel'
  | 'ballad'
  | 'balladSwing'
  | 'waltz'
  | 'bossa'
  | 'samba'
  | 'latin'
  | 'bolero'
  | 'afro'
  | 'even8'
  | 'rock'
  | 'funk'
  | 'soul'
  | 'shuffle'
  | 'reggae'
  | 'country'
  | 'gypsy'
  | 'disco'
  | 'tango'
  | 'popBallad'

export interface StyleDef {
  id: string
  name: string
  group: string
  family: Family
  tempo: number
  chords: string // default instrument
  bass: string
  pad: string // '' = off
  brushes?: boolean
}

export const STYLES: StyleDef[] = [
  { id: 'Jazz-Medium Swing', name: 'Medium Swing', group: 'Jazz', family: 'swing', tempo: 120, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Medium Up Swing', name: 'Medium Up Swing', group: 'Jazz', family: 'swing', tempo: 160, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Up Tempo Swing', name: 'Up Tempo Swing', group: 'Jazz', family: 'swing', tempo: 240, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Slow Swing', name: 'Slow Swing', group: 'Jazz', family: 'swing', tempo: 80, chords: 'piano', bass: 'bass', pad: '', brushes: true },
  { id: 'Jazz-Swing Two/Four', name: 'Swing Two-Feel', group: 'Jazz', family: 'twofeel', tempo: 120, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Ballad Swing', name: 'Ballad Swing', group: 'Jazz', family: 'balladSwing', tempo: 60, chords: 'piano', bass: 'bass', pad: '', brushes: true },
  { id: 'Jazz-Ballad Even', name: 'Ballad Even', group: 'Jazz', family: 'ballad', tempo: 60, chords: 'piano', bass: 'bass', pad: 'strings', brushes: true },
  { id: 'Jazz-Waltz', name: 'Jazz Waltz', group: 'Jazz', family: 'waltz', tempo: 150, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Bossa Nova', name: 'Bossa Nova', group: 'Jazz', family: 'bossa', tempo: 140, chords: 'guitar', bass: 'bass', pad: '' },
  { id: 'Jazz-Latin', name: 'Latin Jazz', group: 'Jazz', family: 'latin', tempo: 180, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Afro 12/8', name: 'Afro 12/8', group: 'Jazz', family: 'afro', tempo: 110, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Even 8ths', name: 'Even 8ths', group: 'Jazz', family: 'even8', tempo: 130, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Jazz-Funk', name: 'Jazz Funk', group: 'Jazz', family: 'funk', tempo: 100, chords: 'epiano', bass: 'ebass', pad: '' },
  { id: 'Jazz-Gypsy Jazz', name: 'Gypsy Jazz', group: 'Jazz', family: 'gypsy', tempo: 180, chords: 'guitar', bass: 'bass', pad: '' },
  { id: 'Jazz-Shuffle', name: 'Shuffle', group: 'Jazz', family: 'shuffle', tempo: 120, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Latin-Brazil: Samba', name: 'Samba', group: 'Latin', family: 'samba', tempo: 190, chords: 'guitar', bass: 'bass', pad: '' },
  { id: 'Latin-Brazil: Bossa Acoustic', name: 'Bossa Acoustic', group: 'Latin', family: 'bossa', tempo: 130, chords: 'guitar', bass: 'bass', pad: '' },
  { id: 'Latin-Brazil: Bossa Electric', name: 'Bossa Electric', group: 'Latin', family: 'bossa', tempo: 130, chords: 'epiano', bass: 'ebass', pad: '' },
  { id: 'Latin-Cuba: Son Montuno 2–3', name: 'Son Montuno', group: 'Latin', family: 'latin', tempo: 180, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Latin-Cuba: Bolero', name: 'Bolero', group: 'Latin', family: 'bolero', tempo: 90, chords: 'guitar', bass: 'bass', pad: 'strings' },
  { id: 'Latin-Cuba: Cha Cha Cha', name: 'Cha Cha', group: 'Latin', family: 'latin', tempo: 115, chords: 'piano', bass: 'bass', pad: '' },
  { id: 'Latin-Argentina: Tango', name: 'Tango', group: 'Latin', family: 'tango', tempo: 120, chords: 'piano', bass: 'bass', pad: 'strings' },
  { id: 'Pop-Rock', name: 'Rock', group: 'Pop', family: 'rock', tempo: 120, chords: 'piano', bass: 'ebass', pad: '' },
  { id: 'Pop-Slow Rock', name: 'Slow Rock', group: 'Pop', family: 'popBallad', tempo: 75, chords: 'piano', bass: 'ebass', pad: 'strings' },
  { id: 'Pop-Rock 12/8', name: 'Rock 12/8', group: 'Pop', family: 'afro', tempo: 70, chords: 'piano', bass: 'ebass', pad: 'organ' },
  { id: 'Pop-Shuffle', name: 'Pop Shuffle', group: 'Pop', family: 'shuffle', tempo: 110, chords: 'piano', bass: 'ebass', pad: '' },
  { id: 'Pop-Soul', name: 'Soul', group: 'Pop', family: 'soul', tempo: 96, chords: 'epiano', bass: 'ebass', pad: 'organ' },
  { id: 'Pop-RnB', name: 'R&B', group: 'Pop', family: 'soul', tempo: 85, chords: 'epiano', bass: 'ebass', pad: 'strings' },
  { id: 'Pop-Funk', name: 'Funk', group: 'Pop', family: 'funk', tempo: 104, chords: 'epiano', bass: 'ebass', pad: '' },
  { id: 'Pop-Smooth', name: 'Smooth', group: 'Pop', family: 'even8', tempo: 92, chords: 'epiano', bass: 'ebass', pad: 'strings' },
  { id: 'Pop-Disco', name: 'Disco', group: 'Pop', family: 'disco', tempo: 120, chords: 'epiano', bass: 'ebass', pad: 'strings' },
  { id: 'Pop-Reggae', name: 'Reggae', group: 'Pop', family: 'reggae', tempo: 80, chords: 'organ', bass: 'ebass', pad: '' },
  { id: 'Pop-Country', name: 'Country', group: 'Pop', family: 'country', tempo: 110, chords: 'guitar', bass: 'ebass', pad: '' },
  { id: 'Pop-Bluegrass', name: 'Bluegrass', group: 'Pop', family: 'country', tempo: 160, chords: 'guitar', bass: 'bass', pad: '' },
  { id: 'Pop-Ballad', name: 'Pop Ballad', group: 'Pop', family: 'popBallad', tempo: 70, chords: 'piano', bass: 'ebass', pad: 'strings' },
]

const BY_ID = new Map(STYLES.map((s) => [s.id, s]))

/** Pick an accompaniment style from the song's groove or style text. */
export function styleFor(groove: string, styleText: string): StyleDef {
  if (groove && BY_ID.has(groove)) return BY_ID.get(groove)!
  const s = (groove || styleText).toLowerCase()
  const id = (() => {
    if (/waltz/.test(s)) return 'Jazz-Waltz'
    if (/bossa/.test(s)) return 'Jazz-Bossa Nova'
    if (/samba|choro|baião|baiao|forro|xote|marchinha|afoxe|mpb|partido/.test(s)) return 'Latin-Brazil: Samba'
    if (/bolero/.test(s)) return 'Latin-Cuba: Bolero'
    if (/cha ?cha/.test(s)) return 'Latin-Cuba: Cha Cha Cha'
    if (/tango/.test(s)) return 'Latin-Argentina: Tango'
    if (/son|salsa|mambo|merengue|calypso/.test(s)) return 'Latin-Cuba: Son Montuno 2–3'
    if (/afro|12\/8/.test(s)) return 'Jazz-Afro 12/8'
    if (/latin/.test(s)) return 'Jazz-Latin'
    if (/gypsy/.test(s)) return 'Jazz-Gypsy Jazz'
    if (/reggae/.test(s)) return 'Pop-Reggae'
    if (/disco/.test(s)) return 'Pop-Disco'
    if (/funk/.test(s)) return /jazz/.test(s) ? 'Jazz-Funk' : 'Pop-Funk'
    if (/soul|r.?n.?b/.test(s)) return 'Pop-Soul'
    if (/shuffle|blues/.test(s)) {
      if (/slow/.test(s)) return 'Jazz-Slow Swing'
      if (/medium blues|fast blues|^blues$/.test(s)) return 'Jazz-Medium Swing'
      return 'Jazz-Shuffle'
    }
    if (/country|bluegrass|folk/.test(s)) return /bluegrass/.test(s) ? 'Pop-Bluegrass' : 'Pop-Country'
    if (/pop ballad|rock ballad|soul ballad|country ballad|slow rock|slow ballad|folk ballad/.test(s)) return 'Pop-Ballad'
    if (/rock|pop|electro/.test(s)) return 'Pop-Rock'
    if (/even 16|smooth/.test(s)) return 'Pop-Smooth'
    if (/even 8/.test(s)) return 'Jazz-Even 8ths'
    if (/ballad.*even|even.*ballad/.test(s)) return 'Jazz-Ballad Even'
    if (/ballad/.test(s)) return 'Jazz-Ballad Swing'
    if (/two|2.?feel/.test(s)) return 'Jazz-Swing Two/Four'
    if (/up tempo|fast|bebop/.test(s)) return 'Jazz-Up Tempo Swing'
    if (/medium up/.test(s)) return 'Jazz-Medium Up Swing'
    if (/slow|medium slow/.test(s)) return 'Jazz-Slow Swing'
    return 'Jazz-Medium Swing'
  })()
  return BY_ID.get(id)!
}

// ---- generation ----

export interface MeasureInput {
  chords: { chord: Chord | null; beat: number; beats: number; cell?: number; written?: Chord | null }[] // cell -1: held over from the bar before; written: before "W" is filled in
  beats: number
  next: Chord | null // first chord of next measure
  afterNext?: Chord | null // chord following `next`, for resolving pushed dominants
  cue?: number // melody accent in straight eighth-note slots
  barInPhrase: number // 0-based index within the chorus (for 2-bar patterns)
  first: boolean // first measure of a section / chorus
  lastOfChorus: boolean
  rich: boolean // embellished chords
  density?: number // -1 sparse, 0 normal, 1 busy comping
  /** long notes: each change struck once and held; heldIn: the bar starts on the chord the last bar held, ringOn: beats the last chord rings past the bar */
  long?: { heldIn: boolean; ringOn: number }
  twoFeel?: boolean // swing heads in two
  pad: boolean // pad track enabled
  bass?: boolean // bass track enabled
  blockEnd?: boolean // last bar of a loop block: the next block starts fresh, so nothing is pushed over the bar line
  role?: Role // where the band is in the tune
  energy?: number // 0 quiet .. 1 burning; the band builds through the solos and drops back for the heads
  section?: string // section letter in force for this bar
  sectionEnd?: boolean // the next bar starts a new section or chorus: the drummer sets it up
  drumSolo?: boolean // trading fours: the drums play alone
  soloBar?: number // which bar of the drummer's four (0-3)
  final?: boolean // last bar before the ending
  /** beats (from this bar's start) where chords start over the next bars, for matching comping figures */
  ahead?: number[]
  /** chord type (compClass) of each chord start in ahead */
  aheadClasses?: string[]
  /** beat (from this bar's start, strictly > beats) where the next bar first changes chord or breaks to N.C. */
  nextStop?: number
  /** playable MIDI [lo, hi] bounds of the selected chords instrument, so voicings never octave-fold on playback */
  chordsRange?: [number, number]
  nylon?: boolean
}

/** intro: the band plays the last bars in; head: the tune (lighter comping); solo: choruses that build; out: the last head */
export type Role = 'intro' | 'head' | 'solo' | 'out'

let seed = 1
let walkingSeed = 1
const stepSeed = (n: number) => (n * 16807) % 2147483647
function rand() {
  seed = stepSeed(seed)
  return (seed - 1) / 2147483646
}
function walkingRand() {
  walkingSeed = stepSeed(walkingSeed)
  return (walkingSeed - 1) / 2147483646
}
export function reseed(n: number) {
  seed = Math.max(1, Math.floor(n) % 2147483647)
  // Keep the walk deterministic when the piano or drummer consumes a different number of draws,
  // on its own stream (a hash of the seed, not the main sequence a few steps ahead).
  walkingSeed = ((Math.imul(seed, 0x9e3779b1) >>> 0) % 2147483646) + 1
  walkSwell = 0
}
const pick = <T,>(a: T[]): T => a[Math.floor(rand() * a.length)]
const hum = (v: number, random = rand) => Math.max(0.05, Math.min(1, v + (random() - 0.5) * 0.12))

function weightedIndex(weights: number[]): number {
  let draw = rand() * weights.reduce((sum, w) => sum + w, 0)
  const i = weights.findIndex((w) => (draw -= w) < 0)
  return i < 0 ? weights.length - 1 : i
}

function chordAt(m: MeasureInput, t: number): Chord | null {
  let c: Chord | null = null
  for (const ch of m.chords) if (ch.beat <= t + 1e-6) c = ch.chord
  return c
}
/** chord for a hit at t; anticipations (within half a beat of a change) take the next chord */
function chordFor(m: MeasureInput, t: number): Chord | null {
  for (const ch of m.chords) if (ch.beat > t && ch.beat - t <= 0.51) return ch.chord
  if (m.beats - t <= 0.51 && m.next) return m.next
  return chordAt(m, t)
}

let prevVoicing: number[] | null = null
let prevVoiced = ''
let voiceMode: VoiceMode = 'jazz'
export function resetVoicing() {
  prevVoicing = null
  prevVoiced = ''
}
const keyOf = (c: Chord) => `${c.root}${c.quality}/${c.bass ?? ''}`
/** voice a chord for the chords track; a chord hit again keeps its voicing, now and then moving to the other form */
function richVoicing(c: Chord, rich: boolean, revoice = false): number[] {
  const k = keyOf(c)
  if (k === prevVoiced && prevVoicing && (!revoice || rand() < 0.75)) return prevVoicing
  const v = voiceFor(c, prevVoicing, voiceMode, rich, k === prevVoiced)
  prevVoicing = v
  prevVoiced = k
  return v
}

export function swingRatio(tempo: number): number {
  return Math.max(RHYTHM_TUNING.swingFast, Math.min(RHYTHM_TUNING.swingTop, RHYTHM_TUNING.swingTop - Math.max(0, tempo - 170) * RHYTHM_TUNING.swingSlope))
}

function swing8(beat: number, tempo: number): number {
  // position of the swung "and" of a beat: the play-along drummers' ride skip lands near the triplet up to about 170 bpm
  // (0.67-0.72 of the beat measured at 117-172 bpm) and straightens as it gets faster
  return beat + swingRatio(tempo)
}

// ---- bass helpers ----
function root(c: Chord): number {
  return bassNote(c)
}
/** root, 3rd, 5th, 7th or the written bass note of the chord */
function isChordTone(c: Chord, midi: number): boolean {
  const t = chordTones(c.quality)
  const rel = (((midi - bassNote({ ...c, bass: undefined })) % 12) + 12) % 12
  return rel === 0 || rel === t.third || rel === t.fifth || rel === t.seventh || (((midi - bassNote(c)) % 12) + 12) % 12 === 0
}
function fifthOf(c: Chord): number {
  const t = chordTones(c.quality)
  return bassNote({ ...c, bass: undefined }) + t.fifth
}
function inRange(n: number, lo = 28, hi = 50): number {
  while (n < lo) n += 12
  while (n > hi) n -= 12
  return n
}
let lastBass = 36
let bassPlan: number | null = null // the note the last line was heading for

/** chord tones and a walking scale (intervals above the root) for a chord */
function bassScale(c: Chord): { tones: number[]; scale: number[] } {
  const t = chordTones(c.quality)
  if (t.fifth === 6 && t.seventh !== 10 && t.third === 3) return { tones: [0, 3, 6, c.quality.startsWith('o^') ? 11 : 9], scale: [0, 2, 3, 5, 6, 8, 9, 11] }
  const third = t.third ?? t.sus ?? 5
  const seventh = t.seventh ?? (t.fifth === 8 || (t.third === 3 && !t.tensions.includes(9)) ? 10 : 9)
  const halfDim = t.fifth === 6 && t.seventh === 10 && t.third === 3
  const second = t.tensions.includes(1) || halfDim ? 1 : t.tensions.includes(3) && t.third === 4 ? 3 : 2
  const fourth = t.tensions.includes(6) || (t.fifth === 6 && t.third === 4) ? 6 : 5
  const sixth = t.fifth === 8 || t.tensions.includes(8) || halfDim ? 8 : 9
  return { tones: [0, third, t.fifth, seventh], scale: [...new Set([0, second, third, fourth, t.fifth, sixth, seventh])] }
}

function nearestPc(pc: number, ref: number, lo = 31, hi = 48): number {
  let best = lo
  let bd = 99
  for (let n = lo; n <= hi; n++) if (n % 12 === pc && Math.abs(n - ref) < bd) {
    bd = Math.abs(n - ref)
    best = n
  }
  return best
}

const STEP_COST = [5, 0.2, 0, 0.3, 0.4, 1, 2.5, 1.3, 2.5, 2.5, 4, 4, 2]
const range = (x: number) => (x < 31 ? (31 - x) * 0.7 : x > 48 ? (x - 48) * 0.7 : 0)

/**
 * A walking line over one chord: `n` notes, starting on the root (or, when the chord carries on
 * from the bar before, on a chord tone), with strong beats on chord tones and the last note
 * leading into the next chord by a half step, a scale step or its fifth.
 */
function walkLine(c: Chord, n: number, next: Chord | null, continues: boolean): number[] {
  const rootPc = pitchClass(c.root === 'W' ? c.bass ?? 'C' : c.root)
  const rel = (x: number) => (((x - rootPc) % 12) + 12) % 12
  const { tones, scale } = bassScale(c)
  const key = keyOf(c)
  const bassPc = bassNote(c) % 12
  let first: number
  if (!continues) first = bassPlan !== null && bassPlan % 12 === bassPc ? bassPlan : nearestPc(bassPc, lastBass)
  else if (bassPlan !== null && tones.includes(rel(bassPlan))) first = bassPlan
  else {
    const opts = tones.map((x) => nearestPc((rootPc + x) % 12, lastBass + (lastBass > 40 ? -4 : 4))).filter((x) => x !== lastBass)
    first = opts.length ? pick(opts) : lastBass
  }
  // where the line is heading: the next chord's bass note, or any chord tone if the chord carries on
  const target = next ?? c
  const same = keyOf(target) === key
  const tPc = bassNote(target) % 12
  const tTones = same ? tones.map((x) => (rootPc + x) % 12) : [tPc]
  const targets: number[] = []
  for (let x = 29; x <= 50; x++) if (tTones.includes(x % 12)) targets.push(x)
  if (n === 1) {
    lastBass = first
    bassPlan = null
    return [first]
  }
  const mid: number[] = []
  for (let x = 28; x <= 52; x++) if (scale.includes(rel(x))) mid.push(x)
  const lastSet = new Set(mid)
  for (const tg of targets) for (const d of [-1, 1, -5, 7]) if (tg + d >= 28 && tg + d <= 52) lastSet.add(tg + d)
  const last = [...lastSet]
  let best: number[] = []
  let bestTarget = targets[0]
  let bestScore = Infinity
  const seq = [first]
  const rec = (i: number, prev: number, dir: number, score: number) => {
    if (score >= bestScore) return
    if (i === n) {
      for (const tg of targets) {
        const d = tg - prev
        const a = Math.abs(d)
        const lead = a === 1 ? -1.4 : a === 2 ? -0.5 : d === -7 || d === 5 ? -0.8 : a === 0 ? 5 : a <= 4 ? 0.5 : 2.5
        const s = score + lead + range(tg) * 1.5
        if (s < bestScore) {
          bestScore = s
          best = [...seq]
          bestTarget = tg
        }
      }
      return
    }
    for (const x of i === n - 1 ? last : mid) {
      const d = x - prev
      const a = Math.abs(d)
      if (a > 9 && !(a === 12 && tones.includes(rel(x)))) continue
      let s = score + STEP_COST[a] + range(x) + rand() * 0.9
      if (dir && d && Math.sign(d) !== dir) s += 1.2
      // the third beat of a four-beat chord wants a chord tone
      if (n === 4 && i === 2) s += tones.includes(rel(x)) ? -0.6 : 0.4
      seq.push(x)
      rec(i + 1, x, Math.sign(d) || dir, s)
      seq.pop()
    }
  }
  rec(1, first, 0, 0)
  bassPlan = bestTarget
  lastBass = best[best.length - 1]
  return best
}

/** bass notes on every `step` beats, each chord walked towards the next */
// Intervals and octave placement are weighted from the tracked walking passages.
const WALK_INTERVAL = [1.38, .12, .13, .43, .85, .53, 1.65, .83, 2.15, 2.3, 2.4, 2.3, 1.2]
const WALK_APPROACH = [1.8, 0, .46, 1.15, 1.2, .58, 2.2, .61, 1.8, 2.3, 2.4, 2.3, 1.6]
const pc = (n: number) => ((n % 12) + 12) % 12
const BASS_PITCHES = Array.from({ length: 25 }, (_, i) => i + 28)

/** Plan a short line and its landing together, allowing both stepwise and arpeggiated motion. */
function swingBassLine(c: Chord, n: number, next: Chord | null, held: boolean, center: number, inTwo: boolean): number[] {
  const rootPc = pitchClass(c.root)
  const bassPc = pc(bassNote(c))
  const fifth = chordTones(c.quality).fifth
  const nextPc = next ? pc(bassNote(next)) : bassPc
  const { tones, scale } = bassScale(c)
  const chordNotes = new Set(tones.map((n) => pc(n + rootPc)))
  const scaleNotes = new Set(scale.map((n) => pc(n + rootPc)))
  const chordNote = (n: number) => chordNotes.has(n % 12)
  const scaleNote = (n: number) => scaleNotes.has(n % 12)
  const carry = held && !c.bass
  const starts = BASS_PITCHES.filter((p) => p % 12 === bassPc || (carry && chordNote(p)))
  const targets = BASS_PITCHES.filter((p) => p % 12 === nextPc || (!next && chordNote(p)))
  const pickup = new Set(targets.flatMap((p) => [p - 1, p + 1]))
  const register = (p: number) => Math.abs(center - p) * .10 + Math.max(31 - p, p - 49, 0) * .14
  const incoming = bassPlan
  type Path = { notes: number[]; score: number }
  let beam: Path[] = starts.map((p) => ({
    notes: [p],
    score: incoming !== null && starts.includes(incoming)
      ? (p === incoming ? 0 : 7)
      : register(p) + Math.abs(p - lastBass) * .10 + walkingRand() * 1.6,
  }))
  for (let i = 1; i < n; i++) {
    const strong = n === 4 && i === 2 || inTwo
    const pool: { from: number[]; pitch: number; score: number }[] = []
    for (const { notes, score } of beam) {
      const prev = notes[notes.length - 1]
      const dir = prev - (notes[notes.length - 2] ?? prev)
      for (const p of BASS_PITCHES) {
        const dist = Math.abs(p - prev)
        if (dist > 12 || (dist > 7 && !chordNote(p))) continue
        const approach = i === n - 1 && pickup.has(p)
        const passes = !strong && i < n - 1 && dist <= 2 && dist > 0 && scaleNote(p + Math.sign(p - prev))
        if (!scaleNote(p) && !approach && !passes) continue
        if (!scaleNote(prev) && i > 1 && (!scaleNote(p) || dist > 2 || dir * (p - prev) <= 0)) continue
        const harmony = chordNote(p) ? 0 : scaleNote(p) ? (strong ? .83 : .24) : (strong ? 1.45 : .62)
        const turn = Math.abs(dir) >= 7 && dist >= 7 ? .95 : dir * (p - prev) < 0 ? .27 : 0
        const two = inTwo && pc(p - rootPc) === fifth ? -.6 : 0
        const variation = Math.log(-Math.log(Math.max(.000001, walkingRand()))) * .62
        pool.push({ from: notes, pitch: p, score: score + WALK_INTERVAL[dist] + register(p) + harmony + turn + two + variation })
      }
    }
    if (!pool.length) {
      // A rare chromatic dead end can run out of legal continuations at the edge of the range.
      const { notes, score } = beam[0]
      pool.push({ from: notes, pitch: notes[notes.length - 1], score })
    }
    const endings = new Set<number>()
    beam = pool.sort((a, b) => a.score - b.score).filter(({ pitch }) => {
      if (endings.has(pitch)) return false
      endings.add(pitch)
      return true
    }).slice(0, i === n - 1 ? 14 : 6)
      .map(({ from, pitch, score }) => ({ notes: [...from, pitch], score }))
  }
  let best = beam[0]
  let bestScore = Infinity
  for (const candidate of beam) for (const target of targets) {
    const distance = Math.abs(target - candidate.notes[candidate.notes.length - 1])
    // never a leap of more than an octave into the next chord
    const approach = WALK_APPROACH[distance] ?? (distance > 12 ? 40 : 4)
    const score = candidate.score + register(target) + approach + walkingRand() * (inTwo ? 1.6 : 1.15)
    if (score >= bestScore) continue
    best = candidate
    bestScore = score
    bassPlan = target
  }
  lastBass = best.notes[best.notes.length - 1]
  return best.notes
}

// Walking feel, fitted to the Autumn Leaves play-along bassist at 172 bpm (from audio): repeat is how often a walking chord tone
// is played twice (on top of the line's own repeats, about 9% in all), swell/vary/ghost shape the dynamics (a slow drift, per-note spread, ghosted offbeats), gap/gapVar the
// space before the next note (beats), jit (seconds) how far a note strays from the beat.
export const WALK_TUNING = { repeat: 0.05, swell: 0.08, vary: 0.2, ghost: 0.06, gap: 0.03, gapVar: 0.07, jit: 0.012 }
let walkSwell = 0

function walkingBass(m: MeasureInput, out: NoteEvent[], step = 1, tempo = 120, swing = false) {
  const beats = Math.floor(m.beats)
  const random = swing ? walkingRand : rand
  // group the beats by chord; a break (N.C.) is a group with no chord
  const segs: { c: Chord | null; at: number[] }[] = []
  for (let b = 0; b < beats; b++) {
    const c = chordAt(m, b)
    const changes = m.chords.some((ch) => Math.abs(ch.beat - b) < 0.01)
    const cur = segs[segs.length - 1]
    if (cur && (cur.c && c ? keyOf(cur.c) === keyOf(c) : cur.c === c) && !changes) {
      if ((b - cur.at[0]) % step === 0) cur.at.push(b)
    } else segs.push({ c, at: [b] })
  }
  for (let i = 0; i < segs.length; i++) {
    const { c, at } = segs[i]
    if (!c) {
      // after a break the bass comes back in on the root
      bassPlan = null
      continue
    }
    const next = segs[i + 1] ? segs[i + 1].c : m.next
    // a chord held over from the bar before carries on; a written chord starts on its bass note
    const held = at[0] === 0 && m.chords[0]?.cell === -1
    const phraseCenter = 42 + (m.barInPhrase % 8 < 4 ? -1 : 2)
    const line: number[] = []
    for (let left = at.length; left > 0; ) {
      const n = left > 4 ? (left - 4 >= 2 ? 4 : left - 2) : left
      const target = left > n ? c : next
      const carry = held || left < at.length
      line.push(...(swing ? swingBassLine(c, n, target, carry, phraseCenter, step === 2) : walkLine(c, n, target, carry)))
      left -= n
    }
    for (let k = 0; k < at.length; k++) {
      const t = at[k]
      const end = at[k + 1] ?? segs[i + 1]?.at[0] ?? beats
      // a walking bassist leans on a chord tone now and then: the same chord tone twice, within one four-beat run of the line
      // (never into a change, never three in a row, never a passing note held)
      if (swing && step === 1 && k > 0 && k % 4 !== 0 && k < at.length - 1 && line[k - 1] !== line[k - 2] && isChordTone(c, line[k - 1]) && random() < WALK_TUNING.repeat) line[k] = line[k - 1]
      let v: number
      if (swing) {
        // the line breathes: a slow swell over a few bars, each note a little different, an occasional ghosted offbeat
        walkSwell = walkSwell * .93 + (random() - .5) * WALK_TUNING.swell
        const ghost = step === 1 && t % 2 === 1 && random() < WALK_TUNING.ghost
        v = ghost ? 0.42 + random() * .1 : Math.max(.3, Math.min(1, (t === 0 ? 0.8 : t % 2 === 0 ? 0.76 : 0.74) + walkSwell + (random() - .5) * WALK_TUNING.vary))
      } else v = hum(t === 0 ? 0.8 : t % 2 === 0 ? 0.76 : 0.72, random)
      // now and then a swung "skip" note on the last beat, a ghosted repeat that kicks into the next chord
      const skip = end - t <= 1 && tempo < 210 && (swing
        ? random() < (t % 2 ? .052 : .012)
        : k === at.length - 1 && at.length > 1 && random() < .09)
      // walking notes sit around the beat by feel (the downbeat and each change stay put), and ring almost into the next one (the recorded
      // bassists keep about half the level to the end of the beat); a note leaves room for the next one coming in early
      const jit = swing ? Math.min(.04, WALK_TUNING.jit * tempo / 60) : 0
      const tt = t === 0 || k === 0 ? t : t + (random() + random() - 1) * jit
      const length = end - tt - jit - (swing ? WALK_TUNING.gap + WALK_TUNING.gapVar * random() : .08)
      out.push({ t: tt, d: skip ? (swing ? 0.51 : 0.55) : Math.max(0.3, length), notes: [line[k]], v, track: 'bass' })
      if (skip) out.push({ t: swing8(t, tempo), d: 0.3 - jit, notes: [line[k]], v: v * 0.55, track: 'bass' })
      // a two-feel bass picks up into the next note on the swung "and" now and then
      if (step === 2 && end - t >= 2 && k === at.length - 1 && random() < 0.22) {
        out[out.length - 1].d = 1.5
        const nc = segs[i + 1] ? segs[i + 1].c : m.next
        const tgt = bassPlan ?? (nc ? nearestPc(bassNote(nc) % 12, line[k]) : line[k] + 2)
        const approach = tgt + (tgt > line[k] ? -1 : 1)
        out.push({ t: swing8(t + 1, tempo), d: swing ? 0.26 : 0.3, notes: [swing ? Math.min(52, Math.max(28, approach)) : approach], v: v * 0.8, track: 'bass' })
      }
    }
  }
}

// Resolve pitch and release from the same written span. Only a genuine
// pickup may ring past a boundary, and never into a rest or a loop restart.
function bassStroke(m: MeasureInput, out: NoteEvent[], t: number, length: number, which: 'r' | '5' | 'o' | 'n', velocity = .8) {
  if (t >= m.beats) return
  const i = m.chords.findLastIndex(ch => ch.beat <= t + 1e-6)
  const current = m.chords[i]?.chord
  if (!current) return
  const next = m.chords[i + 1]
  const target = next ? next.chord : m.blockEnd ? null : m.next
  const remaining = (next?.beat ?? m.beats) - t
  const starts = Math.abs(m.chords[i].beat - t) < 1e-6
  const tumbao = which === 'n' && !next
  const early = !starts && target && remaining <= (tumbao ? 1.01 : .51)
  const chord = early ? target : current
  const anticipates = keyOf(current) !== keyOf(chord) ? chord : undefined
  const end = early && next ? m.chords[i + 2]?.beat ?? m.beats
    : early && tumbao ? m.nextStop ?? Infinity : next?.beat ?? m.beats
  const d = Math.min(length, end - t - .05)
  if (d <= 0) return
  const fifth = which === '5' && !starts && !early
  const n = inRange(fifth ? fifthOf(chord) : root(chord)) + (which === 'o' ? 12 : 0)
  lastBass = n
  out.push({ t, d, notes: [n], v: hum(velocity), track: 'bass', anticipates })
}

/** r = root, 5 = fifth, o = octave, n = the next bar's root (a pushed note) */
function rootFifthBass(m: MeasureInput, out: NoteEvent[], pattern: [number, 'r' | '5' | 'o' | 'n', number][]) {
  bassPlan = null
  for (const [t, which, d] of pattern) bassStroke(m, out, t, d, which)
}

// Voicing sizes and spreads from scripts/swing-reference.json, for chords the corpus lacks; rhythms come from compCorpus.ts
// (compRhythms.ts only with RHYTHM_TUNING.corpus off, which the corpus scripts use to compare).
const COMP_SIZE = [13, 23, 38, 21, 5]
const COMP_SPREAD = [8, 11, 12, 14, 16, 19, 22]
let compTie = false
let compTieUntil = 0
let compLast = -4
let compClock = 0
let compRhythm: number[][] = []
let compRhythmIndex = -1
let compPrevChord: Chord | null = null
let compVel = 0
let compPocket = 0
let compPhraseBase = 60
let compPhraseDir = 2
let prevWasPickup = false
let sameHoldStreak = 0
const RHYTHMS = COMP_RHYTHMS.map((r) => r.split(' ').map((h) => [parseInt(h[0], 16), Number(h.slice(1))]))

type CorpusFigure = { changes: Set<number>; hits: number[][]; n: number }
type FigureBank = { id: string; figs: CorpusFigure[]; mean: number }
type CompMode = 'swing' | 'ballad' | 'waltz' | 'bossa'

const parseFigures = (id: string, raw: [string, string, number][]): FigureBank => {
  const figs = raw.map(([sig, fig, n]) => ({
    changes: new Set(sig ? sig.split('.').map(Number) : []),
    hits: fig ? fig.split(' ').map((h) => [parseInt(h[0], 16), Number(h.slice(1))]) : [],
    n,
  }))
  const mean = figs.reduce((a, f) => a + f.hits.length * f.n, 0) / Math.max(1, figs.reduce((a, f) => a + f.n, 0))
  return { id, figs, mean }
}

// Style- and tempo-specific two-bar figures learned from real pianists (compCorpus.ts).
const BANK_SWING = parseFigures('sw', CORPUS_RHYTHMS)
const BANK_FAST = parseFigures('fa', CORPUS_RHYTHMS_FAST)
const BANK_BALLAD = parseFigures('ba', CORPUS_BALLAD_RHYTHMS)
const BANK_WALTZ = parseFigures('wz', CORPUS_WALTZ_RHYTHMS)
const BANK_BOSSA = parseFigures('bo', CORPUS_BOSSA_RHYTHMS)
// weights fitted against the recordings; the offline corpus scripts adjust them (and switch the corpus off) to compare
// v6, checked against the Turing-test scorer (a classifier telling two-bar windows from real pianists' on the same charts; the
// Jazzbook side goes through the same audio-to-notes transcription blur the recordings did). Lengths, swing and waltz at normal and
// busy comping: warm is how often a figure hit is held past its recorded length (rising from slowFrom bpm to always 36 bpm below);
// pushStab how often a push keeps its own short length; ringGap the space (beats) after a hit that always makes it ring.
// Missed changes: land is how often one is struck square on its beat, skip how often the bass is left to state it, fillLong how
// often an added hit is long, fillStab how often it keeps that length. Phrases (swing at normal and busy comping): replay is how
// often a two-bar window replays a whole phrase from compPhrases.ts with matching changes (repClass prices each chord type that
// differs), repVel scales its recorded dynamics, repMix blends in the running velocity walk, repAnchor pulls its voicings toward
// the last chord's register, repSkip leaves the changes it skipped to the bass, drift/driftAr move the dynamics slowly from phrase
// to phrase, repGoal/repDensity steer a phrase's hit count (a little under what the pianists play, leaving sparse comping room).
// velAr/velStep/velMicro/velAcc shape the running velocity walk for everything else. Feel (fitted to the Autumn Leaves play-along
// at 172 bpm and the drummers' ride on five recordings): swingTop/swingSlope/swingFast place the swung eighth in the beat for the
// whole band (swingTop up to 170 bpm, straightening by swingSlope per bpm down to swingFast); upJit (seconds) is how far a comping
// upbeat strays from it (at most a tenth of a beat); holdUp/holdDown are how often crisp comping (swing and waltz, normal and busy,
// not slow) holds an upbeat or downbeat chord into the space after it, with no minimum length;
// swingCalm tilts how busy swing comping is. Crisp comping keeps chords minGap beats apart, at most one a beat (headCap of
// that in the head), at least minLen beats long, and plays chords under 0.6 beat shortSoft lighter (longer ones half that).
export const RHYTHM_TUNING = {
  mismatch: 2.8, spread: 1.3, tilt: 0.11, auto: 0.10, energy: 2.2, head: 0.35, density: 3.0, sparse: 2.6, corpus: true,
  warm: 0.01, slowFrom: 126, land: 0.07, topCap: 77, pushStab: 0.91, ringGap: 4,
  skip: 0.19, fillLong: 0.53, fillStab: 0.51, swingTop: 0.69, swingSlope: 0.0016, swingFast: 0.58, upJit: 0.035, holdUp: 0.35, holdDown: 0.5, swingCalm: -0.05, minGap: 0.5, headCap: 0.75, minLen: 0.3, shortSoft: 0.07,
  replay: 0.59, repClass: 1.4, repVel: 0.117, repMix: 0.48, repAnchor: 0.74, repSkip: 0.32, drift: 0.021, driftAr: 0.55, repGoal: 4, repDensity: 0.9,
  velAr: 0.86, velStep: 0.051, velMicro: 0.018, velAcc: 0.15,
}
const figureWeights = new Map<string, number[]>()
let prevFigHits = -1
let prevBankId = ''
let prevChgSig = ''
let compFromCorpus = false

// Whole two-bar phrases from the play-along pianists (compPhrases.ts): rhythm, lengths, dynamics and voicings kept together
type PhraseHit = { slot: number; dc: number; z: number; seg: number; shape: number[] | null; low: number }
type Phrase = { classes: string[]; hits: PhraseHit[] }
const phraseBanks = new Map<string, Map<string, Phrase[]>>()
function phraseBank(fast: boolean) {
  const id = fast ? 'fast' : 'medium'
  let bank = phraseBanks.get(id)
  if (!bank) {
    bank = new Map()
    for (const row of fast ? CORPUS_PHRASES_FAST : CORPUS_PHRASES) {
      const [ch, cl, hs] = row.split('|')
      const hits = (hs ? hs.split(' ') : []).map((e) => ({
        slot: parseInt(e[0], 16), dc: Number(e[1]), z: (e.charCodeAt(2) - 103) / 2, seg: Number(e[3]),
        shape: e.length > 5 ? [...e.slice(4, -1)].map((x) => parseInt(x, 36)) : null, low: e.charCodeAt(e.length - 1),
      }))
      const key = ch.split(' ').join('.')
      const list = bank.get(key) ?? []
      list.push({ classes: [...cl].map((x) => PHRASE_CLASS[x] ?? 'other'), hits })
      bank.set(key, list)
    }
    phraseBanks.set(id, bank)
  }
  return bank
}
const PHRASE_CLASS: Record<string, string> = { M: 'maj7', 6: 'six', D: 'dom', A: 'alt', S: 'sus', m: 'min7', n: 'min', j: 'minmaj', h: 'hdim', d: 'dim', '+': 'aug', o: 'other' }
let compPhrase: Phrase | null = null
let compDrift = 0

/** a close interval low in the keyboard: a 2nd or 3rd below F3, a 4th below C3, a tritone below A2 */
function muddy(notes: number[]) {
  for (let i = 1; i < notes.length; i++) {
    const lo = notes[i - 1]
    const gap = notes[i] - lo
    if ((lo < 53 && gap <= 3) || (lo < 48 && gap <= 5) || (lo < 45 && gap <= 6)) return true
  }
  return false
}

/** a phrase hit's own voicing moved onto this chord, when it voiced the same chord type and every note still fits */
function replayVoice(ph: PhraseHit & { cls: string }, c: Chord, range: [number, number] | undefined, maxTop: number, prev: number[] | null, same = false, rich = false, next: Chord | null = null): number[] | null {
  if (!ph.shape || !ph.cls || ph.cls !== compClass(chordTones(c.quality))) return null
  const bass = c.bass ? (pitchClass(c.bass) - pitchClass(c.root) + 12) % 12 : null
  // the same shape rules corpusVoice keeps (every note fits, the chord's identity notes sound, no harsh pair)
  if (!compShapeOk(c.quality, ph.shape, bass) || (rich && ph.shape.length < 4)) return null
  const t = chordTones(c.quality)
  const pcs = new Set(ph.shape.map((x) => x % 12))
  // a ii-7 going up a 4th to its V7 keeps the b7 for the 7 -> 3 line, as corpusVoice does
  if (ph.cls === 'min7' && t.fifth === 7 && t.tensions.length === 0 && next && next.root !== 'W' && !pcs.has(10)
    && (pitchClass(next.root) - pitchClass(c.root) + 12) % 12 === 5 && ['dom', 'alt'].includes(compClass(chordTones(next.quality)))) return null
  // on a repeated dominant the 9th and 13th keep their colour (natural or altered)
  if (same && prev && (ph.cls === 'dom' || ph.cls === 'alt')) {
    const r = pitchClass(c.root)
    const was = new Set(prev.map((x) => ((x - r) % 12 + 12) % 12))
    const flip = (nat: number, alt: number[]) => (was.has(nat) && !alt.some((x) => was.has(x)) && alt.some((x) => pcs.has(x)) && !pcs.has(nat))
      || (alt.some((x) => was.has(x)) && !was.has(nat) && pcs.has(nat) && !alt.some((x) => pcs.has(x)))
    if (flip(2, [1, 3]) || flip(9, [8])) return null
  }
  // a bottom note below C3 is a chord tone (the slash bass when one is written)
  const stable = [0, t.third, t.fifth, t.seventh].filter((x): x is number => x !== null)
  const lowOk = (x: number) => (bass !== null ? x % 12 === bass : stable.includes(x % 12))
  const root = pitchClass(c.root)
  let base = ph.low - ph.shape[0]
  base += ((root - base) % 12 + 18) % 12 - 6
  const lo = Math.max(40, range ? range[0] : 40)
  const hi = Math.min(maxTop, range ? range[1] : 85)
  // the recorded register, or (repAnchor) the octave nearest the chord before so phrases join without a leap
  const sh = ph.shape
  const mean = sh.reduce((a, b) => a + b, 0) / sh.length
  const prevMean = prev && prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : null
  // on a repeated chord the hand stays put: a new shape there joins the last one
  const a = same ? 1 : RHYTHM_TUNING.repAnchor
  let best: number | null = null
  let bestCost = Infinity
  const prevTop = prev && prev.length ? prev[prev.length - 1] : null
  const prevLow = prev && prev.length ? prev[0] : null
  // no leap of the top or bottom voice: a 5th on a repeated chord, a 6th to a new one (else corpusVoice takes over)
  const leap = same ? 7 : 9
  for (const b of [base - 12, base, base + 12]) {
    if (b + sh[0] < lo || b + sh[sh.length - 1] > hi || muddy(sh.map((x) => b + x)) || (b + sh[0] < 48 && !lowOk(sh[0]))) continue
    if (prevTop !== null && (Math.abs(b + sh[sh.length - 1] - prevTop) > leap || Math.abs(b + sh[0] - prevLow!) > leap)) continue
    const cost = (1 - a) * Math.abs(b + sh[0] - ph.low) + (prevMean === null ? 0 : a * Math.abs(b + mean - prevMean))
    if (cost < bestCost) {
      bestCost = cost
      best = b
    }
  }
  return best === null ? null : sh.map((x) => best! + x)
}

/** the next two-bar figure: one a real pianist played over chords that changed where these do, about as busy as the moment wants */
function chooseRhythm(energy: number, head: boolean, tempo: number, density: number, changes: number[] | null, mode: CompMode = 'swing', classes: string[] | null = null) {
  const bank = mode === 'ballad' ? BANK_BALLAD
    : mode === 'waltz' ? BANK_WALTZ
      : mode === 'bossa' ? BANK_BOSSA
        : tempo >= 195 && BANK_FAST.figs.length ? BANK_FAST : BANK_SWING
  compPhrase = null
  if (RHYTHM_TUNING.corpus && bank.figs.length && changes) {
    compFromCorpus = true
    if (bank.id !== prevBankId) {
      prevFigHits = -1
      prevChgSig = ''
      prevBankId = bank.id
    }
    // Bossa nova locks into a recurring 2-bar rhythmic clave pocket when consecutive 2-bar windows share harmonic rhythm
    const chgSig = changes.join('.')
    if (mode === 'bossa' && density === 0 && compRhythm.length && chgSig === prevChgSig && rand() < .32) {
      prevFigHits = compRhythm.length
      return
    }
    prevChgSig = chgSig
    if (figureWeights.size > 256) figureWeights.clear()
    const fastTempoPenalty = bank === BANK_FAST ? Math.max(0, tempo - 255) / 60 : Math.max(0, tempo - 175) / 55
    // Leave breathing room for a soloist playing over the track (especially in slow ballads)
    const calmBias = mode === 'ballad' ? -0.60 : mode === 'swing' && !compSustain ? RHYTHM_TUNING.swingCalm : -0.20
    if (density === 0) {
      // exponential tilt shifts the mean with energy, head, tempo and phrase momentum without crushing the natural variance
      const shift = (energy - .55) * RHYTHM_TUNING.energy - (head ? RHYTHM_TUNING.head : 0) - (mode === 'swing' ? fastTempoPenalty : 0)
      const momentum = prevFigHits >= 0 ? (prevFigHits - bank.mean) * RHYTHM_TUNING.auto : 0
      const tilt = Math.max(-0.85, Math.min(0.55, shift * RHYTHM_TUNING.tilt + calmBias + momentum))
      const tq = Math.round(tilt * 20)
      const key = `n|${bank.id}|${changes.join('.')}|${tq}|${RHYTHM_TUNING.mismatch}`
      let weights = figureWeights.get(key)
      if (!weights) {
        const want = new Set(changes)
        const beta = tq / 20
        weights = bank.figs.map((f) => {
          let miss = 0
          for (const x of want) if (!f.changes.has(x)) miss++
          for (const x of f.changes) if (!want.has(x)) miss++
          return f.n * Math.exp(-RHYTHM_TUNING.mismatch * miss + beta * (f.hits.length - bank.mean))
        })
        figureWeights.set(key, weights)
      }
      if (mode === 'swing' && classes && RHYTHM_TUNING.replay > 0 && rand() < RHYTHM_TUNING.replay) {
        const list = phraseBank(bank === BANK_FAST).get(chgSig)
        if (list && list.length) {
          // as many hits as the figure the tilt would favour (the pianists' own phrases run busier than normal comping)
          const goal = Math.max(1, (bank.mean + tilt * RHYTHM_TUNING.repGoal) * RHYTHM_TUNING.repDensity)
          const w = list.map((p) => {
            let miss = 0
            for (let j = 0; j < classes.length; j++) if (p.classes[j] !== classes[j]) miss++
            return Math.exp(-RHYTHM_TUNING.repClass * miss - ((p.hits.length - goal) ** 2) / (2 * RHYTHM_TUNING.spread ** 2))
          })
          compPhrase = list[weightedIndex(w)]
          compDrift = Math.max(-.12, Math.min(.12, compDrift * RHYTHM_TUNING.driftAr + (rand() + rand() - 1) * RHYTHM_TUNING.drift))
          compRhythm = compPhrase.hits.map((h) => [h.slot, h.dc])
          prevFigHits = compRhythm.length
          return
        }
      }
      compRhythm = bank.figs[weightedIndex(weights)].hits
      prevFigHits = compRhythm.length
      return
    }
    // sparse / busy settings move the target further and hold it tighter
    const baseMean = Math.max(1.2, bank.mean + calmBias * 1.4)
    const target = Math.max(1.0, baseMean + (energy - .55) * RHYTHM_TUNING.energy - (head ? RHYTHM_TUNING.head : 0) - (mode === 'swing' ? fastTempoPenalty : 0)
      + density * (density < 0 ? RHYTHM_TUNING.sparse : RHYTHM_TUNING.density))
    const spread = RHYTHM_TUNING.spread
    if (density > 0 && mode === 'swing' && classes && RHYTHM_TUNING.replay > 0 && rand() < RHYTHM_TUNING.replay) {
      // busy comping replays the pianists' busier phrases (sparse keeps the calmer figures)
      const list = phraseBank(bank === BANK_FAST).get(chgSig)
      if (list && list.length) {
        const w = list.map((p) => {
          let miss = 0
          for (let j = 0; j < classes.length; j++) if (p.classes[j] !== classes[j]) miss++
          return Math.exp(-RHYTHM_TUNING.repClass * miss - ((p.hits.length - target) ** 2) / (2 * spread ** 2))
        })
        compPhrase = list[weightedIndex(w)]
        compDrift = Math.max(-.12, Math.min(.12, compDrift * RHYTHM_TUNING.driftAr + (rand() + rand() - 1) * RHYTHM_TUNING.drift))
        compRhythm = compPhrase.hits.map((h) => [h.slot, h.dc])
        prevFigHits = compRhythm.length
        return
      }
    }
    const key = `d|${bank.id}|${changes.join('.')}|${Math.round(target * 4)}|${spread}|${RHYTHM_TUNING.mismatch}`
    let weights = figureWeights.get(key)
    if (!weights) {
      const want = new Set(changes)
      const goal = Math.round(target * 4) / 4
      weights = bank.figs.map((f) => {
        let miss = 0
        for (const x of want) if (!f.changes.has(x)) miss++
        for (const x of f.changes) if (!want.has(x)) miss++
        return f.n * Math.exp(-RHYTHM_TUNING.mismatch * miss - ((f.hits.length - goal) ** 2) / (2 * spread ** 2))
      })
      figureWeights.set(key, weights)
    }
    compRhythm = bank.figs[weightedIndex(weights)].hits
    prevFigHits = compRhythm.length
    return
  }
  compFromCorpus = false
  prevFigHits = -1
  prevBankId = ''
  if (compRhythmIndex >= 0 && rand() < .16) return
  const normal = 2.4 + energy * 3 - (head ? .6 : 0) - Math.max(0, tempo - 180) / 60
  const target = density < 0 ? normal * .45 : normal + density * 2.4
  const weights = RHYTHMS.map((r, i) => (i === compRhythmIndex ? 0 : Math.exp(-((r.length - target) ** 2) / 3)))
  compRhythmIndex = weightedIndex(weights)
  compRhythm = RHYTHMS[compRhythmIndex]
}
let drumRole = '' // the role of the last bar the drummer played: the out head starts with a crash
let compSustain = false // a ballad taken up to swing tempo: comps with swing figures but stays calm and holds its chords
let compTop = 67
let compCenter = 59
let compHarmony = ''
let compAnticipation = ''
let compEmpty = 0

// duration buckets from learn_v2.py (0:<0.30, 1:0.30-0.60, 2:0.60-1.10, 3:1.10-1.65, 4:1.65-2.25, 5:2.25-2.75, 6:2.75-3.35, 7:3.35+)
const CORPUS_DUR_LO = [.12, .31, .64, 1.15, 1.72, 2.28, 2.78, 3.38]
const CORPUS_DUR_HI = [.28, .58, 1.05, 1.58, 2.15, 2.68, 3.25, 4.05]

function resetSwingPhrase() {
  compTie = false
  compTieUntil = 0
  compLast = -4
  compClock = 0
  compRhythmIndex = -1
  prevFigHits = -1
  prevBankId = ''
  prevChgSig = ''
  compFromCorpus = false
  compPrevChord = null
  compVel = 0
  compPocket = 0
  compPhraseBase = 60
  compPhraseDir = 2
  prevWasPickup = false
  sameHoldStreak = 0
  compPhrase = null
  compDrift = 0
  compTop = 67
  compCenter = 59
  compHarmony = ''
  compAnticipation = ''
  compEmpty = 0
}

/** Two-bar figures from real pianists, with pushes and landings added where a change would go unheard. */
function swingComp(m: MeasureInput, out: NoteEvent[], tempo: number, mode: CompMode = 'swing', sustain = false) {
  if (m.long) return
  compSustain = sustain
  const B = m.beats
  const straight = mode === 'bossa'
  const winBeats = mode === 'waltz' ? 6 : 8
  const eighthAt = (beat: number) => (straight ? beat + 0.5 : swing8(beat, tempo))
  const energy = m.energy ?? .55
  // swing and waltz at normal and busy comping, above slow tempos: the recorded pianists hold fewer chords and shorter
  // (Autumn Leaves at 172: median length about half a beat), but never stutter two chords within half a beat of each other
  const crisp = (mode === 'swing' || mode === 'waltz') && !sustain && (m.density ?? 0) >= 0 && tempo >= RHYTHM_TUNING.slowFrom
  const gap = Math.max(crisp ? RHYTHM_TUNING.minGap : .22, .061 * tempo / 60)
  const chords = m.chords.filter((c) => c.chord)
  const canAnticipate = !!m.next && !m.blockEnd && !m.chords.some((ch) => ch.beat > B - .51)
  const leadsIntoNext = (t: number) => canAnticipate && t > B - .51
  const harmonyIndex = (t: number) => {
    const current = m.chords.findLastIndex((ch) => ch.beat <= t + 1e-6)
    if (Math.abs((m.chords[current]?.beat ?? -1) - t) < 1e-6) return current
    const after = m.chords[current + 1]
    if (after && after.beat - t <= .51) return current + 1
    return leadsIntoNext(t) ? m.chords.length : current
  }
  const harmonyAt = (t: number) => {
    const i = harmonyIndex(t)
    return i === m.chords.length ? m.next : m.chords[i]?.chord ?? null
  }
  const hits: number[] = []
  const spaceAt = (t: number) => t >= 0 && t < B && t - compLast >= gap && hits.every((h) => Math.abs(h - t) >= gap)
  // pattern hits ring for their written length; added hits get a random one
  const rings = new Map<number, number>()
  const phraseAt = new Map<number, PhraseHit & { cls: string }>()
  let phraseBar = false
  const figures = mode === 'waltz' ? (B === 3 || B === 6) : (B === 2 || B === 4 || B === 8)
  if (figures) {
    // Real two-bar figures on a running clock, so half and double bars comp the same way.
    // Sections, choruses and loop passes start a fresh figure.
    if (m.first || m.barInPhrase === 0) compClock = 0
    const head = m.role === 'head' || m.role === 'intro'
    for (let at = 0; at < B;) {
      if (compClock === 0) {
        const inWin = (m.ahead ?? []).map((x, j) => [x, j]).filter(([x]) => x >= at - 1e-6 && x < at + winBeats - 1e-6)
        chooseRhythm(energy, head, tempo, m.density ?? 0, m.ahead ? inWin.map(([x]) => Math.round(x - at)) : null, mode,
          m.aheadClasses ? inWin.map(([, j]) => m.aheadClasses![j]) : null)
      }
      const span = Math.min(B - at, winBeats - compClock)
      if (compPhrase) phraseBar = true
      for (const [slot, eighths] of compRhythm) {
        const pos = slot / 2 - compClock
        if (pos < 0 || pos >= span) continue
        const t = slot % 2 ? eighthAt(at + Math.floor(pos)) : at + pos
        if (!spaceAt(t) || !harmonyAt(t) || (compTie && t < Math.max(.45, compTieUntil + .02))) continue
        if (m.blockEnd && t > B - .51) continue
        hits.push(t)
        rings.set(t, eighths)
        const ph = compPhrase?.hits.find((h) => h.slot === slot)
        if (ph) phraseAt.set(t, { ...ph, cls: ph.seg === 9 ? '' : compPhrase!.classes[ph.seg] ?? '' })
      }
      at += span
      compClock = (compClock + span) % winBeats
    }
  } else {
    // Let written accents give odd and changing meters their shape. The next standard bar starts a figure.
    compClock = 0
    if (chords.length === 1 && B >= 3 && rand() < .65) hits.push(eighthAt(1))
    if (chords.length === 1 && B >= 5) hits.push(Math.ceil(B / 2))
  }

  for (const c of chords) {
    const key = keyOf(c.chord!)
    if (c.beat === 0 && compAnticipation === key) continue
    // Leave space on repeated harmony, but never two empty bars in a row (and not in slow ballads where a bar is 4 seconds). New changes still have to read with the bass muted.
    if (figures && mode !== 'ballad' && c.beat === 0 && !m.first && !m.final && compHarmony === key && compEmpty === 0) continue
    if (hits.some((t) => t >= c.beat - .51 && t < c.beat + c.beats && harmonyAt(t) === c.chord)) continue
    // a replayed phrase already chose which changes to state: the pianist let the bass carry the rest
    if (figures && phraseBar && c.beat === 0 && m.bass !== false && !m.first && !m.final && compEmpty === 0 && rand() < RHYTHM_TUNING.repSkip) continue
    // when the bass is playing and a corpus figure intentionally lays out for a single-chord bar, let it breathe (never two empty bars in a row, and not in slow ballads where one bar is 4 seconds)
    if (figures && compFromCorpus && mode !== 'ballad' && c.beat === 0 && chords.length === 1 && m.bass !== false && !m.first && !m.final && compEmpty === 0) continue
    // sparse comping lets the bass state some changes alone, when there is a bass (never two empty bars in a row, and not in slow
    // ballads); in swing at normal and busy comping, so does a missed change on a downbeat now and then (skip)
    if (figures && mode !== 'ballad' && m.bass !== false && !m.first && compEmpty === 0
      && ((m.density ?? 0) < 0 ? rand() < .5 : mode === 'swing' && !m.final && c.beat === 0 && rand() < RHYTHM_TUNING.skip)) continue
    // a change the figure missed: push it, answer just after it, or land on it (never clashing with a tied chord from the previous bar)
    const tiedAt = (x: number) => compTie && x < compTieUntil + .02
    const push = c.beat >= 1 ? eighthAt(c.beat - 1) : -1
    const late = c.beats > 1 ? eighthAt(c.beat) : -1
    const off2 = c.beat === 0 && c.beats >= 2 ? 1 : -1
    const canPush = !tiedAt(push) && spaceAt(push) && harmonyAt(push) === c.chord
    const canLate = !tiedAt(late) && spaceAt(late) && harmonyAt(late) === c.chord
    const canOff2 = !tiedAt(off2) && spaceAt(off2) && harmonyAt(off2) === c.chord
    // pianists push a change or answer it off the beat far more often than they land square on it
    const options: [number, number][] = [[c.beat, RHYTHM_TUNING.land]]
    if (canPush) options.push([push, .5])
    if (canLate) options.push([late, .25])
    if (canOff2) options.push([off2, .25])
    let t = options[weightedIndex(options.map((o) => o[1]))][0]
    if (tiedAt(t)) {
      if (canLate) t = late
      else if (canOff2) t = off2
      else continue
    }
    if (spaceAt(t)) hits.push(t)
  }

  hits.sort((a, b) => a - b)
  // a bar never crowds: at most one chord a beat (three in four through the head). A chord that restates the harmony of
  // another hit goes first, the one closest to its neighbour; every change keeps at least one hit
  const cap = crisp ? Math.max(1, Math.floor(B * (m.role === 'head' || m.role === 'intro' ? RHYTHM_TUNING.headCap : 1))) : Infinity
  while (hits.length > cap) {
    let drop = -1
    let best = Infinity
    for (let i = 0; i < hits.length; i++) {
      const h = harmonyIndex(hits[i])
      if (hits.filter((x) => harmonyIndex(x) === h).length < 2) continue
      const g = Math.min(i > 0 ? hits[i] - hits[i - 1] : Infinity, i + 1 < hits.length ? hits[i + 1] - hits[i] : Infinity)
      if (g < best) { best = g; drop = i }
    }
    if (drop < 0) break
    hits.splice(drop, 1)
  }
  compEmpty = hits.length ? 0 : compEmpty + 1
  if (!hits.length) prevWasPickup = false
  // Smooth 8-bar phrase arch: gentle contour in the warm comping zone instead of abrupt 4-bar register jumps
  const barIn8 = m.barInPhrase % 8
  if (m.first || barIn8 === 0) {
    compPhraseBase = (mode === 'ballad' ? 56.5 : 58.5) + (rand() + rand() - 1) * 3.0 + (m.role === 'head' ? 1 : 0)
    compPhraseDir = (rand() < .7 ? 1 : -1) * (1.5 + rand() * 2.5)
  }
  const arch = Math.sin((barIn8 / 7) * Math.PI)
  const targetCenter = compPhraseBase + arch * compPhraseDir
  compCenter = compCenter * .55 + targetCenter * .45
  compTop = Math.min(mode === 'ballad' ? 71 : 74, compCenter + 8)
  compTie = false
  compTieUntil = 0
  compAnticipation = ''
  // upbeats are placed by feel, not by a grid: the recorded pianists' land within about a tenth of a beat of the swing point
  const jitAmp = (mode === 'swing' || mode === 'waltz') ? Math.min(.1, RHYTHM_TUNING.upJit * tempo / 60) : 0
  const jit = hits.map((t) => (jitAmp > 0 && t % 1 > .2 ? (rand() + rand() - 1) * jitAmp : 0))
  for (const [i, t] of hits.entries()) {
    const harmony = harmonyIndex(t)
    const push = harmony === m.chords.length
    const c = push ? m.next : m.chords[harmony]?.chord
    if (!c) continue
    const nextChord = push ? (m.afterNext ?? null) : (harmony + 1 < m.chords.length ? m.chords[harmony + 1].chord : m.next)
    const k = keyOf(c)
    // Correlated laid-back swing pocket (tighter at up-tempo and straight bossa)
    const pocketScale = straight ? .45 : tempo >= 200 ? .55 : 1.0
    compPocket = Math.max(-.014, Math.min(.024, compPocket * .58 + (rand() - .42) * .018))
    const up = t % 1 > .2
    const time = Math.max(0, t + (compPocket + (rand() - .5) * .012) * pocketScale + jit[i])
    // True held-anticipation boundary: pushed chords ring into beats 1-2 of the next bar; non-push repeated chords carry smoothly over the barline without blocking next bar's upbeats
    let boundary = m.chords[harmony + 1]?.beat
    if (boundary === undefined) {
      if (!m.blockEnd && (push || (m.next && keyOf(m.next) === k))) {
        const nextBarChg = m.nextStop ?? m.ahead?.find((x) => x > B + .01) ?? (B + B)
        const maxOver = push ? Math.min(2.1, B * .52) : Math.min(.50, B * .22)
        boundary = Math.min(nextBarChg, B + maxOver)
      } else {
        boundary = B
      }
    }
    // a chord stops before the next one, wherever its upbeat was placed
    const end = Math.min(boundary, (hits[i + 1] ?? Infinity) + Math.min(0, jit[i + 1] ?? 0))
    const written = rings.get(t)
    let length: number
    if (written !== undefined && compFromCorpus) {
      const idx = Math.max(0, Math.min(CORPUS_DUR_LO.length - 1, written))
      length = CORPUS_DUR_LO[idx] + rand() * (CORPUS_DUR_HI[idx] - CORPUS_DUR_LO[idx])
    } else if (written === 1) {
      length = .1 + rand() ** 1.5 * (tempo >= 150 ? .2 : .26)
    } else if (written) {
      length = written / 2 * (.7 + rand() * .3)
    } else if (mode === 'ballad') {
      length = .85 + rand() * 1.45
    } else if (push || !up) {
      length = rand() < RHYTHM_TUNING.fillLong ? .55 + rand() * 1.25 : .18 + rand() * .26
    } else {
      length = rand() < .35 ? .50 + rand() * .95 : .16 + rand() * .24
    }
    const pad = mode === 'ballad' ? .025 : .042
    const avail = Math.max(.09, end - time - pad)
    // Sustain: pianists mix short stabs with chords held on the pedal so a soloist has a harmonic cushion. In swing and waltz at
    // normal and busy comping a figure hit keeps its recorded length unless it is held warm, which grows likelier as the tempo slows.
    // Pushes keep their own length most of the time (pushStab) and hits added for a missed change some of the time (fillStab).
    // Other hits keep the shaping below: ballads and a ballad taken up to swing tempo, sparse comping, bossa (often guitar), the
    // rest of the pushes and added hits, and any hit before four or more beats of space, counted into the next bar.
    const nextIsClose = hits[i + 1] !== undefined && hits[i + 1] - t <= .90
    const nextFigure = compClock > 0 ? Math.min(...compRhythm.map(([slot]) => slot / 2 - compClock).filter((x) => x >= 0).map((p) => (p % 1 ? eighthAt(Math.floor(p)) : p))) : Infinity
    const following = hits[i + 1] ?? B + nextFigure
    const stabs = (mode === 'swing' || mode === 'waltz') && !sustain && (!push || rand() < RHYTHM_TUNING.pushStab) && (m.density ?? 0) >= 0
      && (written !== undefined || rand() < RHYTHM_TUNING.fillStab) && compFromCorpus && following - t < RHYTHM_TUNING.ringGap
    const warm = RHYTHM_TUNING.warm + (1 - RHYTHM_TUNING.warm) * Math.max(0, Math.min(1, (RHYTHM_TUNING.slowFrom - tempo) / 36))
    if (stabs && rand() >= warm) {
      // keep the pianist's own length
    } else if (mode === 'ballad') {
      if (avail >= .75) length = Math.max(length, avail * (.80 + rand() * .15))
      else length = Math.max(length, Math.min(avail, .38 + rand() * .14))
    } else if (!nextIsClose && avail >= .75) {
      const holdWarm = mode === 'bossa'
        ? rand() < .88
        : (push || prevWasPickup || rand() < (!crisp ? (up ? .72 : 1) : up ? RHYTHM_TUNING.holdUp : RHYTHM_TUNING.holdDown))
      if (holdWarm) {
        const fill = mode === 'bossa' ? (.70 + rand() * .20) : (.62 + rand() * .26)
        length = Math.max(length, Math.min(avail, Math.max(crisp ? 0 : .82, avail * fill)))
      } else {
        // Occasional crisp punchy comp stab (still present and woody, never a tiny 0.12b blip)
        length = Math.max(length, Math.min(avail, .36 + rand() * .26))
      }
    } else if (nextIsClose) {
      // Quick pickup into a landing chord ("dit-BAAAAH"): crisp articulation without feeling clipped
      length = Math.max(length, Math.min(avail, .24 + rand() * .16))
    }
    // crisp comping: short chords still speak (about 0.3-0.45 beat), never a click
    if (crisp) length = Math.max(length, RHYTHM_TUNING.minLen + rand() * .15)
    let d = Math.max(.09, Math.min(avail, length))
    // Trim tiny untracked barline spillovers (<= B + 0.06) cleanly before beat 1 so they never overlap a downbeat hit
    if (d + time > B - pad && d + time <= B + .06 && B - pad - time >= (crisp ? RHYTHM_TUNING.minLen : .09)) d = B - pad - time
    const size = 2 + weightedIndex(COMP_SIZE) + Number(m.rich)
    const spread = pick(COMP_SPREAD) + (m.rich ? 3 : 0)
    const top = compTop + (rand() - .5) * 4
    const center = compCenter + (rand() - .5) * 3
    const same = prevVoiced === k
    const gapSinceLast = t - compLast
    // Gesture-aware same-chord voicing holds: close rhythmic stabs hold once, then breathe/move melodically (never stuck 4x in a row)
    const maxStreak = mode === 'bossa' ? 2 : 1
    const holdProb = !same || !prevVoicing || sameHoldStreak >= maxStreak ? 0
      : mode === 'bossa' ? (gapSinceLast <= 1.6 ? .48 : .18)
        : mode === 'waltz' ? (gapSinceLast <= 1.6 ? .28 : .10)
          : mode === 'ballad' ? (gapSinceLast <= 1.6 ? .16 : .05)
            : (gapSinceLast <= 1.1 ? .32 : gapSinceLast <= 2.2 ? .14 : .04)
    const maxTop = mode === 'ballad' ? 73 : RHYTHM_TUNING.topCap
    const holdShape = same && prevVoicing && prevVoicing[prevVoicing.length - 1] <= maxTop && rand() < holdProb * (RHYTHM_TUNING.corpus ? CORPUS_TUNING.hold : 1)
    sameHoldStreak = holdShape ? sameHoldStreak + 1 : 0
    const voiceCtx = { prevChord: compPrevChord, sameGap: gapSinceLast, maxTop, lively: mode === 'swing' || mode === 'waltz' }
    const fallbackRange: [number, number] = [m.chordsRange ? m.chordsRange[0] : 40, Math.min(m.chordsRange ? m.chordsRange[1] : 85, maxTop)]
    const ph = phraseAt.get(t)
    const replayed = ph && !holdShape ? replayVoice(ph, c, m.chordsRange, maxTop, prevVoicing, same, m.rich, nextChord) : null
    const notes = replayed ?? (holdShape ? prevVoicing! : (RHYTHM_TUNING.corpus ? corpusVoice(c, prevVoicing, center, same, rand, m.rich, nextChord, m.chordsRange, voiceCtx) : null) ?? swingVoice(c, prevVoicing, size, top, spread, same, rand, fallbackRange))
    prevVoicing = notes
    prevVoiced = k
    compPrevChord = c
    compLast = t
    if (d + time > B + .06) {
      compTie = true
      compTieUntil = Math.max(compTieUntil, d + time - B)
    }
    if (push) compAnticipation = k
    // Smooth AR(1) expressive velocity phrasing + short-pickup -> warm-arrival gesture contrast
    const nextHitGap = (hits[i + 1] ?? boundary) - t
    const isShortPickup = d < .40 && nextHitGap <= 1.05 && !push
    const arrivalBoost = prevWasPickup && gapSinceLast <= 1.5 ? .038 : 0
    prevWasPickup = isShortPickup
    const accentBoost = ((m.first && t < .1) || push ? .034 : 0) + arrivalBoost - (isShortPickup ? .026 : 0)
    compVel = Math.max(-.08, Math.min(.09, compVel * RHYTHM_TUNING.velAr + (rand() + rand() - 1) * RHYTHM_TUNING.velStep))
    const slotIdx = (Math.floor(t) * 2 + (up ? 1 : 0)) & 7
    const slotVel = compFromCorpus && mode === 'swing' ? CORPUS_SLOT_VEL[slotIdx] * .85 : (up ? .012 : 0)
    const velBase = mode === 'ballad' ? .37 : mode === 'bossa' ? .42 : .42
    const phraseArchVel = arch * .026
    const micro = (rand() - .5) * RHYTHM_TUNING.velMicro
    let v = Math.max(ph ? .2 : .08, Math.min(.95, velBase + (ph ? RHYTHM_TUNING.repVel * ph.z + RHYTHM_TUNING.repMix * compVel + compDrift : compVel + phraseArchVel + RHYTHM_TUNING.velAcc * (accentBoost + slotVel)) + micro - (notes.length > 4 ? .016 : 0)))
    // With a pre-recorded rhythm, lean on a coincident stroke rather than
    // moving a pickup that may already belong to the following bar.
    if (!push && m.cue != null && Math.abs(t - cueBeat(m.cue, straight ? .5 : swingRatio(tempo))) < .1) v *= 1.12
    // Crisp comping is played lightly, short chords lightest; the held ones carry the weight.
    out.push({ t: time, d, notes, v: crisp ? Math.max(.12, v - RHYTHM_TUNING.shortSoft * (d < .6 ? 1 : .5)) : v, track: 'chords' })
  }
  const last = m.chords.at(-1)?.chord
  compHarmony = last ? keyOf(last) : ''
  compLast -= B
}

function comp(m: MeasureInput, out: NoteEvent[], hits: [number, number, number?][], track: 'chords' | 'pad' = 'chords') {
  if (m.long) return
  for (const [t, d, vv] of hits) {
    if (t >= m.beats) continue
    const c = chordFor(m, t)
    if (!c) continue
    const notes = richVoicing(c, m.rich)
    out.push({ t, d, notes, v: hum(vv ?? 0.6), track })
  }
}

// Start from the same closed shapes as the chord diagrams. When the bass
// supplies the root, leave the thumb out of the larger grips.
function grooveVoice(m: MeasureInput, chord: Chord) {
  const shape = m.nylon && !m.rich && jazzFretting(chord)
  if (!shape) return richVoicing(chord, m.rich)
  const grip = frettedNotes(shape, GUITAR)
  if (grip.at(-1)! > 77) return richVoicing(chord, m.rich)
  const thin = m.bass && grip.length >= 4 && grip[0] % 12 === bassNote(chord) % 12
  prevVoicing = thin ? grip.slice(1) : grip
  prevVoiced = keyOf(chord)
  return prevVoicing
}

// A second bar answers the first by moving a hit, or leaving a rest (null).
type Stroke = [at: number, length: number, accent: number, answerAt?: number | null]

/** Fit the groove to the written changes. Keep the offbeats where possible, but
 * give a short chord its own attack and never carry a stroke through a break. */
function grooveComp(m: MeasureInput, out: NoteEvent[], tempo: number, pattern: Stroke[], swing: number, extra?: Stroke, cycle = 4) {
  if (m.long) return
  const density = m.density ?? 0
  // Draw the touch once per core stroke. Thinning or decorating the pattern
  // must not change the random stream for the drummer and bass player.
  const touch = pattern.map(([at, , v]) => at < m.beats && chordFor(m, at) ? hum(v) : v)
  const hits: { t: number; d: number; v: number }[] = []
  for (let offset = 0; offset < m.beats; offset += cycle) {
    const answer = (m.barInPhrase + offset / cycle) % 2 === 1
    // Leave the head open. A solo can pick up into every fourth bar.
    const pickup = m.role === 'solo' && m.barInPhrase % 4 === 2 && density === 0
    const strokes = extra && (density > 0 || pickup) && !m.sectionEnd && !m.final ? [...pattern, extra] : pattern
    for (const [i, [at, d, accent, reply = at]] of strokes.entries()) {
      const beat = answer ? reply : at
      if (beat == null || offset + beat >= m.beats) continue
      if (density < 0 && accent < .5) continue
      if ((m.sectionEnd || m.final) && offset + beat >= m.beats - .75 && accent < .5) continue
      hits.push({ t: offset + beat, d, v: touch[i] ?? accent })
    }
  }
  hits.sort((a, b) => a.t - b.t)
  let pushed: Chord | undefined
  for (const ch of m.chords) {
    const alreadyPlayed = pushed === ch.chord
    pushed = undefined
    if (!ch.chord || ch.beats <= 0) continue
    const end = ch.beat + ch.beats
    const phrase = hits.filter(h => h.t >= ch.beat && h.t < end)
    // Keep a backbeat on 2 or 4, but don't wait longer than a beat to state a chord.
    const minGap = Math.max(.26, .09 * tempo / 60)
    while (phrase.length && end - phrase.at(-1)!.t < minGap) phrase.pop()
    if (!phrase.length || phrase[0].t > ch.beat + 1) {
      phrase.unshift({ t: ch.beat, d: Math.min(1.45, ch.beats), v: .49 })
    }
    // Tumbao can bring the next root in a full beat early. Release the old
    // voicing there and follow it even if the chord player strikes later.
    const early = out.find(n => n.anticipates && n.t >= ch.beat && n.t < end)
    // With one change per beat the only offbeat can already belong to
    // the next chord. State this one first unless it was just anticipated.
    if (early && phrase[0].t >= early.t && !alreadyPlayed) {
      phrase.unshift({ t: ch.beat, d: early.t - ch.beat, v: .46 })
    }
    // Never retime a pushed change or a crowded phrase: moving either
    // neighbor of a skipped strum could make that strum playable again.
    const roomAt = (i: number) => {
      const t = phrase[i].t
      const cut = early && early.t > t ? early.t : end
      return Math.min(phrase[i + 1]?.t ?? end, cut) - t
    }
    if (m.cue != null && !early && !alreadyPlayed && phrase.every((_, i) => !i || roomAt(i) >= minGap)) {
      const cue = catchMelody(m, phrase.map(h => h.t), swing, minGap)
      if (cue && (cue.index > 0 || cue.beat <= ch.beat + 1)) {
        phrase[cue.index].t = cue.beat
        phrase[cue.index].v *= 1.12
      }
    }
    const notes = grooveVoice(m, ch.chord)
    for (const [i, hit] of phrase.entries()) {
      const room = roomAt(i)
      // Don't squeeze a throwaway strum just before a change. At fast tempi
      // even a damped chord needs time for all the fingers to sound.
      if (i && room < minGap) continue
      const d = Math.min(room * .91, Math.max(hit.d, .12 * tempo / 60))
      const v = hit.v - (d * 60 / tempo < .15 ? .055 : 0)
      if (early && hit.t >= early.t) pushed = early.anticipates
      out.push({ t: hit.t, d, v, notes: pushed ? grooveVoice(m, pushed) : notes, track: 'chords' })
    }
  }
}

function padTrack(m: MeasureInput, out: NoteEvent[]) {
  for (const ch of m.chords) {
    if (!ch.chord) continue
    const v = voiceChord(ch.chord, null).map((n) => n + 12)
    out.push({ t: ch.beat, d: ch.beats, notes: v, v: 0.35, track: 'pad' })
  }
}

/** long notes: each change struck once and held until the next one, over the bar line when the next bars hold it */
function longNotes(m: MeasureInput, out: NoteEvent[], track: 'chords' | 'pad', voice: (c: Chord) => number[], v: number) {
  const { heldIn, ringOn } = m.long!
  // the written chords decide a change, as in the engine's ringOn ("W/Bb" twice is one chord)
  const key = (i: number) => {
    const c = m.chords[i]?.chord && (m.chords[i].written ?? m.chords[i].chord)
    return c ? keyOf(c) : ''
  }
  for (const [i, ch] of m.chords.entries()) {
    if (!ch.chord || (i ? key(i - 1) === key(i) : heldIn && ch.beat === 0)) continue
    let j = i + 1
    while (j < m.chords.length && key(j) === key(i)) j++
    const end = j < m.chords.length ? m.chords[j].beat : m.beats + ringOn
    out.push({ t: ch.beat, d: end - ch.beat - 0.05, notes: voice(ch.chord), v: track === 'chords' ? hum(v) : v, track })
  }
}

/** chords that change in this measure, for "on the change" comping */
function changes(m: MeasureInput): number[] {
  return m.chords.map((c) => c.beat)
}

/** a slash chord with no named chord ("W/Bb") keeps the harmony sounding before it over the new bass note */
let lastReal: Chord | null = null
/** the harmony sounding before playback starts, for a first bar that only changes the bass */
export function primeHarmony(c: Chord | null) {
  lastReal = c && c.root !== 'W' ? c : null
}
function withoutW(m: MeasureInput): MeasureInput {
  const real = (c: Chord | null): Chord | null => {
    if (!c) return c
    if (c.root !== 'W') return (lastReal = c)
    return lastReal ? { root: lastReal.root, quality: lastReal.quality, bass: c.bass } : { root: c.bass ?? 'C', quality: c.quality }
  }
  const chords = m.chords.map((ch) => ({ ...ch, chord: real(ch.chord), written: ch.chord }))
  const keep = lastReal
  const next = real(m.next)
  const afterNext = real(m.afterNext ?? null)
  lastReal = keep
  return { ...m, chords, next, afterNext }
}

export function generate(style: StyleDef, input: MeasureInput, tempo: number, phrasePiano = false): { notes: NoteEvent[]; drums: DrumEvent[]; piano?: MeasureInput } {
  const m = withoutW(input)
  let piano: MeasureInput | undefined
  const notes: NoteEvent[] = []
  const drums: DrumEvent[] = []
  const B = m.beats
  const nc = m.chords.length && m.chords.every((c) => !c.chord)
  const D = (t: number, drum: Drum, v: number) => {
    if (t >= B - 1e-6) return
    // one stick on the snare at a time: a ghost note under a real hit goes, a real hit replaces a ghost
    if (drum === 'ghost' || drum === 'snare') {
      const i = drums.findIndex((d) => (d.drum === 'snare' || d.drum === 'ghost') && Math.abs(d.t - t) < 0.08)
      if (i >= 0) {
        if (drum === 'ghost' || drums[i].drum === 'snare') return
        drums.splice(i, 1)
      }
    }
    drums.push({ t, drum, v: hum(v) })
  }
  const s8 = (b: number) => swing8(b, tempo)
  const groove = (pattern: Stroke[], extra?: Stroke, cycle?: number) => grooveComp(m, notes, tempo, pattern, style.family === 'shuffle' ? swingRatio(tempo) : .5, extra, cycle)
  const brushes = !!style.brushes
  const e = m.energy ?? 0.55
  voiceMode = style.group === 'Jazz' || ['bossa', 'samba', 'latin', 'bolero', 'soul', 'funk', 'even8'].includes(style.family) ? 'jazz' : 'pop'
  if (m.drumSolo) {
    drumSolo(D, B, m.soloBar ?? 0, SWUNG.has(style.family) ? 3 : 4, brushes)
    resetSwingPhrase()
    bassPlan = null
    return { notes, drums }
  }

  const lastRole = drumRole
  drumRole = m.role ?? ''
  switch (style.family) {
    case 'swing':
    case 'twofeel':
    case 'balladSwing': {
      // swing walks quarter notes all the way through unless asked to take the head in two
      const inTwo = !!m.twoFeel && style.family === 'swing' && (m.role === 'intro' || m.role === 'head' && !m.lastOfChorus)
      if (style.family === 'twofeel' || inTwo) walkingBass(m, notes, 2, tempo, true)
      else if (style.family === 'balladSwing') walkingBass(m, notes, B >= 4 && m.barInPhrase % 8 >= 6 ? 1 : 2, tempo, tempo >= 100)
      else walkingBass(m, notes, 1, tempo, true)
      if (phrasePiano && !m.long) piano = m
      else if (style.family === 'balladSwing' && tempo < 100) {
        if (RHYTHM_TUNING.corpus && BANK_BALLAD.figs.length) swingComp(m, notes, tempo, 'ballad')
        else {
          const ch = changes(m)
          comp(m, notes, ch.length > 1 ? ch.map((b) => [b, 1.8] as [number, number]) : [[0, B - 0.1, 0.5], [s8(2), 1.2, 0.35]])
        }
      } else swingComp(m, notes, tempo, 'swing', style.family === 'balladSwing')
      // drums (restrained jazz trio pocket matched to real play-along recordings)
      if (brushes) {
        for (let b = 0; b < B; b++) {
          D(b, 'brush', 0.65)
          if (b % 2 === 1) D(b, 'brushTap', 0.42)
          D(b, 'kick', 0.09)
        }
        for (let b = 1; b < B; b += 2) D(s8(b), 'brushTap', 0.24)
        if (m.final || (m.sectionEnd && rand() < 0.25 + 0.4 * e)) {
          D(B - 1, 'brushTap', 0.5)
          D(s8(B - 1), 'snare', 0.24)
        }
      } else if ((style.family === 'swing' || style.family === 'twofeel') && (m.role === 'intro' || m.role === 'head' || m.role === 'out')) {
        // the heads: the play-along drummers keep time on closed hi-hat (brushes when it is slow) and save the ride for the solos
        const slow = tempo < 120
        for (let b = 0; b < B; b++) {
          if (slow) {
            D(b, 'brush', 0.6)
            if (b % 2 === 1) D(b, 'brushTap', 0.4)
          } else D(b, 'hat', b % 2 === 1 ? 0.92 : 0.78) // the hat's kit level is set for pop eighths: these sit about 3 dB under the solos' ride
          if (b % 2 === 1) D(s8(b), slow ? 'brushTap' : 'hat', slow ? 0.22 : 0.55)
          D(b, 'kick', 0.08)
        }
        // a soft cross-stick on 4 now and then
        for (let b = 3; b < B; b += 4) if (!slow && rand() < 0.35) D(b, 'rim', 0.22 + rand() * 0.08)
        if (m.role === 'out' && lastRole !== 'out') D(0, 'crash', 0.24 + 0.15 * e)
        if (m.final || (m.sectionEnd && rand() < 0.2 + 0.3 * e)) swingFill(D, B, tempo, m.final ? 0.85 : e * 0.7)
      } else {
        for (let b = 0; b < B; b++) {
          // Real jazz swing leans into beats 2 and 4 with a warm, tucked skip note
          D(b, 'ride', b % 2 === 1 ? 0.76 : 0.56)
          if (b % 2 === 1) {
            if (!inTwo || rand() < 0.5) D(s8(b), 'ride', 0.38)
            D(b, 'hatFoot', 0.68)
          }
          D(b, 'kick', 0.10)
        }
        // Subtle snare comping (~0.4-0.7 hits/bar like real trio drummers, not constant chatter)
        const chatter = e < 0.45 ? (rand() < 0.22 ? 1 : 0) : (rand() < 0.35 + 0.35 * e ? 1 : 0)
        for (let i = 0; i < chatter; i++) {
          const b = Math.floor(rand() * B)
          D(rand() < 0.7 ? s8(b) : b + 1 / 3, 'ghost', 0.24 + rand() * 0.16)
        }
        // Selectively answer at most one piano push per bar
        let answered = false
        for (const n of notes) {
          if (answered || n.track !== 'chords' || n.t < 1 || n.t % 1 < 0.3 || rand() > 0.08 + 0.22 * e) continue
          D(n.t, 'snare', 0.25 + 0.22 * e)
          if (e > 0.72 && rand() < 0.3) D(n.t, 'kick', 0.34)
          answered = true
        }
        if (e > 0.72 && rand() < e - 0.58) D(s8(Math.floor(rand() * B)), 'kick', 0.32)
        if (m.final || (m.sectionEnd && rand() < 0.25 + 0.45 * e)) swingFill(D, B, tempo, m.final ? 0.85 : e)
        if (m.first && (m.barInPhrase === 0 || rand() < 0.22 + 0.35 * e)) {
          D(0, 'crash', 0.24 + 0.22 * e)
          D(0, 'kick', 0.26 + 0.2 * e)
        }
      }
      break
    }
    case 'waltz': {
      // jazz waltz: bass on 1 (and sometimes 3), real 3/4 comping figures from jazz waltz recordings
      if (B >= 3) walkingBass(m, notes, m.barInPhrase % 4 === 3 || rand() < 0.3 ? 1 : 2, tempo)
      if (phrasePiano && !m.long) piano = m
      else if (RHYTHM_TUNING.corpus && BANK_WALTZ.figs.length) swingComp(m, notes, tempo, 'waltz')
      else comp(m, notes, pick([[[1, 0.6], [2, 0.6]], [[s8(1), 0.5]], [[0, 1.5], [2, 0.5]], [[1, 0.5], [s8(2), 0.4]]]))
      for (let b = 0; b < B; b++) D(b, 'ride', b === 0 ? 0.68 : 0.50)
      D(s8(1), 'ride', 0.35)
      D(2, 'hatFoot', 0.55)
      D(0, 'kick', 0.18)
      if (m.first && m.barInPhrase === 0) D(0, 'crash', 0.30)
      break
    }
    case 'ballad':
    case 'popBallad': {
      rootFifthBass(m, notes, [[0, 'r', 1.9], [2, '5', 1.9]])
      // Let the chord ring. Answer only on longer harmonies, with a quiet
      // inner voice or two in the octave above, leaving the cadence clear.
      if (!m.long) for (const ch of m.chords) {
        if (!ch.chord) continue
        const v = richVoicing(ch.chord, m.rich)
        // Keep the sustained chord on the change. Its soft upper voice
        // can answer with the melody instead of always playing halfway in.
        const accent = m.cue == null ? -1 : cueBeat(m.cue, .5) - ch.beat
        out(notes, ch.beat, ch.beats - 0.05, v, accent === 0 ? .50 : .45)
        if (ch.beats < 2) continue
        const tones = v.map(n => n + 12).filter(n => n <= Math.min(76, m.chordsRange?.[1] ?? 76) && !v.includes(n))
        const busy = (m.density ?? 0) > 0
        const reply = m.barInPhrase % 2 === 1
        const start = style.id === 'Pop-Slow Rock' ? 1 : reply ? 1.5 : 2
        for (let k = 0; k < Math.min(v.length, ch.beats * 2 - 1); k++) {
          const velocity = hum(.31 - k * .02)
          if (!tones.length || (m.density ?? 0) < 0 || m.sectionEnd || m.final) continue
          if (!busy && (k > 0 || (!reply && style.family === 'ballad'))) continue
          const original = busy ? 1 + .5 * k : start
          if (original + .5 > ch.beats || k >= Math.min(3, tones.length)) continue
          const follow = !busy && accent >= 1 && accent + .5 <= ch.beats && Math.abs(start - accent) <= 1
          const t = follow ? accent : original
          notes.push({ t: ch.beat + t, d: Math.min(busy ? .48 : .95, ch.beats - t - .08), notes: [tones[reply ? tones.length - 1 - k : k]], v: t === accent ? velocity * 1.12 : velocity, track: 'chords' })
        }
      }
      if (style.family === 'ballad') {
        for (let b = 0; b < B; b++) {
          D(b, 'brush', 0.7)
          if (b % 2 === 1) D(b, 'brushTap', 0.4)
        }
      } else {
        for (let b = 0; b < B; b++) {
          D(b, 'hat', 0.5)
          D(b + 0.5, 'hat', 0.3)
        }
        D(0, 'kick', 0.7)
        D(2.5, 'kick', 0.5)
        D(1, 'rim', 0.5)
        D(3, 'rim', 0.5)
      }
      break
    }
    case 'bossa': {
      rootFifthBass(m, notes, [[0, 'r', 1.45], [1.5, '5', 0.45], [2, '5', 1.45], [3.5, 'r', 0.45]])
      const odd = m.barInPhrase % 2 === 1
      // Fingerstyle batida: light syncopation against the two bass pulses.
      // Let the answer breathe on the head and displace it in the solos.
      if (m.nylon) {
        const lift = m.role === 'solo' && m.barInPhrase % 4 >= 2
        groove([[0, 1.18, .52, lift ? .5 : 1], [1.5, .76, .46, lift ? 2 : 2.5], [3, .81, .5, null]], [.5, .38, .36, 3.5])
      } else if (phrasePiano && !m.long) piano = m
      else if (RHYTHM_TUNING.corpus && BANK_BOSSA.figs.length) swingComp(m, notes, tempo, 'bossa')
      else comp(m, notes, odd ? [[1, 0.45], [2.5, 0.9]] : [[0, 0.9], [1.5, 0.45], [3, 0.45]], 'chords')
      for (let k = 0; k < B * 2; k++) D(k / 2, 'shaker', k % 2 ? 0.28 : 0.48)
      for (const t of odd ? [1, 2.5] : [0, 1.5, 3]) D(t, 'rim', 0.52)
      D(0, 'kick', 0.48)
      D(1.5, 'kick', 0.28)
      D(2, 'kick', 0.48)
      D(3.5, 'kick', 0.28)
      break
    }
    case 'samba': {
      rootFifthBass(m, notes, [[0, 'r', 0.7], [1.5, '5', 0.4], [2, '5', 0.7], [3.5, 'r', 0.4]])
      groove([[0, .56, .53, .5], [.75, .41, .4, 1.25], [1.5, .71, .51, 2], [2.5, .39, .44, 2.75], [3.25, .48, .42, null]], [2, .37, .36, 3.5])
      for (let k = 0; k < B * 4; k++) D(k / 4, 'shaker', k % 4 === 0 ? 0.7 : 0.4)
      D(0, 'kick', 0.5)
      D(1, 'kick', 0.8)
      D(2, 'kick', 0.5)
      D(3, 'kick', 0.8)
      for (const t of m.barInPhrase % 2 ? [0.5, 1.75, 3] : [0, 0.75, 1.5, 2.5, 3.25]) D(t, 'rim', 0.5)
      break
    }
    case 'latin': {
      // tumbao bass: and of 2, and 4
      const bt: [number, 'r' | '5' | 'n', number][] = [[1.5, '5', 1.45], [3, 'n', 1.4]]
      rootFifthBass(m, notes, bt)
      // A montuno follows the two sides of the clave. Cha-cha leaves more
      // air on beat one, Latin jazz lets the syncopated chords ring longer.
      if (style.id === 'Latin-Cuba: Cha Cha Cha') {
        groove([[0, .8, .51, .5], [1, .4, .44, null], [1.5, .61, .52], [2.5, .41, .43, 2], [3.5, .36, .51, 3]], [3, .32, .39, 3.5])
      } else if (style.group === 'Jazz') {
        groove([[0, 1.2, .53, .5], [1, .36, .42, null], [1.5, .82, .5], [2.5, .75, .43, 3], [3.5, .4, .4, null]], [2, .36, .41])
      } else {
        groove([[0, .65, .51, .5], [1, .36, .42, 3], [1.5, .66, .53], [2.5, .4, .44], [3.5, .38, .51]], [2, .31, .39])
      }
      const twoSide = m.barInPhrase % 2 === 0
      for (const t of twoSide ? [1, 2] : [0, 1.5, 3]) D(t, 'clave', 0.7)
      for (let b = 0; b < B; b++) D(b, 'cowbell', b % 2 === 0 ? 0.6 : 0.4)
      D(1, 'congaSlap', 0.6)
      D(3, 'congaSlap', 0.5)
      D(3.5, 'congaHigh', 0.6)
      D(2.5, 'congaLow', 0.6)
      D(1.5, 'kick', 0.4)
      D(3, 'kick', 0.4)
      for (let k = 0; k < B * 2; k++) D(k / 2, 'shaker', 0.35)
      break
    }
    case 'bolero': {
      rootFifthBass(m, notes, [[0, 'r', 1.4], [1.5, '5', 0.45], [2, '5', 1.9]])
      groove([[0, 1.35, .51], [.5, .61, .39, null], [1.5, .4, .43], [2, .85, .5, 2.5], [3, .84, .43, 3.5]], [2.5, .38, .39, 1])
      for (let k = 0; k < B * 2; k++) D(k / 2, 'shaker', 0.35)
      for (const t of [0, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5]) D(t, 'bongo', t % 1 === 0 ? 0.5 : 0.3)
      D(0, 'kick', 0.4)
      D(2, 'kick', 0.4)
      break
    }
    case 'afro': {
      // 12/8 feel: measure has B quarter-beats; treat as B/1.5 dotted beats with triplets
      const dotted = B / 1.5
      const tri = 0.5 // eighth note in quarter units
      for (let k = 0; k < dotted; k++) {
        rootFifthBass(m, notes, [[k * 1.5, k % 2 ? '5' : 'r', 1.3]])
      }
      const bell = [0, 2, 4, 5, 7, 9, 11]
      for (const e of bell) D(e * tri, 'rideBell', 0.5)
      for (let e = 0; e < B / tri; e++) D(e * tri, 'shaker', e % 3 === 0 ? 0.5 : 0.25)
      for (let k = 0; k < dotted; k++) D(k * 1.5, 'kick', k % 2 ? 0.4 : 0.7)
      if (dotted >= 4) {
        D(1.5, 'rim', 0.5)
        D(4.5, 'rim', 0.5)
      }
      if (style.group === 'Jazz') groove([[0, 1.25, .51, .5], [2.5, .8, .47, 2], [4, 1.25, .5, 4.5]], [1.5, .56, .42, 3.5], 6)
      else groove([[0, 1.4, .53], [2.5, .43, .43, 1.5], [4, 1.4, .52, 4.5]], [3, .84, .46], 6)
      break
    }
    case 'even8':
    case 'rock': {
      if (style.family === 'rock') {
        for (let k = 0; k < B * 2; k++) bassStroke(m, notes, k / 2, .45, 'r', k % 2 ? .6 : .75)
        groove([[0, 1.3, .56], [1, .38, .43, null], [1.5, .86, .51, 2], [2.5, .38, .41, null], [3, .8, .49]], [.5, .36, .41, 1.5])
      } else {
        rootFifthBass(m, notes, [[0, 'r', 1.4], [1.5, 'r', 0.45], [2, '5', 1.4], [3.5, '5', 0.45]])
        const smooth = style.group === 'Pop'
        groove(pick<Stroke[]>([
          [[0, 1.35, .51, .5], [1.5, .88, .45, 2], [3, .83, .42, null]],
          [[0, smooth ? 2.3 : 1.63, .5], [2.5, 1.2, .46, 2]],
          [[.5, smooth ? 1.4 : .85, .5, 0], [2, 1.47, .47, 2.5]],
        ]), [1, .4, .4])
      }
      // a hotter chorus opens the hi-hat on the "and" of 4, or moves to the ride
      const ride = e > 0.8 && m.section === 'B'
      for (let k = 0; k < B * 2; k++) D(k / 2, ride ? 'ride' : e > 0.7 && k === 7 && rand() < 0.5 ? 'hatOpen' : 'hat', k % 2 ? 0.4 : 0.65)
      // the bass drum changes its figure from bar to bar the way a player's foot does
      const kicks = m.barInPhrase % 2 ? pick([[0, 2, 2.5], [0, 1.5, 2, 2.5], [0, 2, 2.75], [0, 0.75, 2, 2.5]]) : pick([[0, 2, 2.5], [0, 2, 2.5], [0, 1.75, 2.5], [0, 2, 3.5]])
      for (const t of kicks) D(t, 'kick', t === 0 || t === 2 ? 0.8 : 0.45)
      D(1, 'snare', 0.7)
      D(3, 'snare', 0.7)
      if (e > 0.6 && rand() < 0.3) D(pick([1.75, 2.75, 3.75]), 'ghost', 0.35)
      if (m.first && m.barInPhrase === 0) D(0, 'crash', 0.5)
      break
    }
    case 'funk':
    case 'soul': {
      const funk = style.family === 'funk'
      const pat: [number, 'r' | 'o' | '5', number][] = funk
        ? [[0, 'r', 0.4], [0.75, 'r', 0.2], [1.5, 'o', 0.2], [2, 'r', 0.4], [2.75, '5', 0.2], [3.5, 'o', 0.2]]
        : [[0, 'r', 0.9], [1.5, 'r', 0.4], [2, '5', 0.9], [3.5, 'r', 0.4]]
      rootFifthBass(m, notes, pat)
      if (funk && style.group === 'Jazz') groove([[.5, .55, .51, .75], [1.25, .31, .41, null], [2.5, .62, .53, 2], [3.25, .39, .44, 3.5]], [1.75, .32, .39, 1.5])
      else if (funk) groove([[.5, .38, .51], [1.25, .27, .41, 1.75], [2.5, .45, .54, 2.25], [3.25, .32, .43, null]], [2, .32, .39, 3.5])
      else if (style.id === 'Pop-RnB') groove([[0, 1.65, .52, .5], [1.5, .48, .43, null], [2.5, 1.25, .49, 2]], [3.5, .4, .39])
      else groove([[0, 1.36, .51], [1.5, .58, .44, 1], [2.5, 1.21, .5, 2]], [3.5, .4, .41])
      for (let k = 0; k < B * (funk ? 4 : 2); k++) D(k / (funk ? 4 : 2), 'hat', k % 2 ? 0.3 : 0.55)
      D(0, 'kick', 0.85)
      D(funk ? 0.75 : 2.5, 'kick', 0.6)
      D(2, 'kick', funk ? 0.5 : 0.8)
      D(1, 'snare', 0.75)
      D(3, 'snare', 0.75)
      if (funk) {
        D(1.75, 'ghost', 0.4)
        D(3.25, 'ghost', 0.4)
      }
      break
    }
    case 'disco': {
      for (let k = 0; k < B * 2; k++) bassStroke(m, notes, k / 2, .4, k % 2 ? 'o' : 'r', .7)
      groove([[.5, .43, .52], [1.5, .34, .45], [2.5, .43, .51], [3.5, .36, .46, null]], [3, .27, .4])
      for (let b = 0; b < B; b++) {
        D(b, 'kick', 0.85)
        D(b + 0.5, 'hatOpen', 0.5)
      }
      D(1, 'snare', 0.7)
      D(3, 'snare', 0.7)
      break
    }
    case 'shuffle': {
      for (let b = 0; b < B; b++) {
        const c = chordAt(m, b)
        if (!c) continue
        const r = inRange(root(c))
        const t = chordTones(c.quality)
        const line = [0, t.third ?? 4, 7, 9, 10, 9, 7, t.third ?? 4]
        notes.push({ t: b, d: 0.6, notes: [r + line[(b * 2) % 8]], v: hum(0.75), track: 'bass' })
        notes.push({ t: s8(b), d: 0.3, notes: [r + line[(b * 2 + 1) % 8]], v: hum(0.6), track: 'bass' })
      }
      const backbeat = style.group === 'Jazz' ? .86 : .48
      groove([[s8(0), .31, .41, 0], [1, backbeat, .52], [s8(2), .31, .41, null], [3, backbeat, .52]], [s8(1), .32, .4])
      for (let b = 0; b < B; b++) {
        D(b, 'hat', 0.6)
        D(s8(b), 'hat', 0.4)
      }
      D(0, 'kick', 0.8)
      D(2, 'kick', 0.8)
      D(1, 'snare', 0.7)
      D(3, 'snare', 0.7)
      break
    }
    case 'reggae': {
      rootFifthBass(m, notes, [[0, 'r', 0.9], [1.5, 'r', 0.4], [2.5, '5', 0.9]])
      groove([[1, .32, .51], [3, .38, .47]], [1.5, .27, .4, 3.5])
      for (let k = 0; k < B * 2; k++) D(k / 2, 'hat', 0.35)
      D(2, 'kick', 0.8)
      D(2, 'rim', 0.7)
      break
    }
    case 'country': {
      rootFifthBass(m, notes, [[0, 'r', 0.9], [2, '5', 0.9]])
      if (style.id === 'Pop-Bluegrass') groove([[1, .38, .55], [3, .34, .49]], [2.5, .27, .4, .5])
      else groove([[1, .79, .53], [3, .71, .48]], [3.5, .36, .41, 1.5])
      for (let k = 0; k < B * 2; k++) D(k / 2, k % 2 ? 'brushTap' : 'snare', k % 2 ? 0.4 : 0.25)
      D(0, 'kick', 0.7)
      D(2, 'kick', 0.7)
      D(1, 'snare', 0.6)
      D(3, 'snare', 0.6)
      break
    }
    case 'gypsy': {
      rootFifthBass(m, notes, [[0, 'r', 0.9], [2, '5', 0.9]])
      // La pompe alternates a longer downstroke and a clipped backbeat.
      groove([[0, .58, .46], [1, .31, .56], [2, .54, .44], [3, .32, .54]], [1.5, .22, .37, 3.5])
      break
    }
    case 'tango': {
      for (let b = 0; b < B; b++) {
        const c = chordAt(m, b)
        if (c) notes.push({ t: b, d: 0.4, notes: [inRange(b % 2 ? fifthOf(c) : root(c))], v: hum(b === 0 ? 0.85 : 0.65), track: 'bass' })
      }
      groove([[0, .71, .59], [1, .42, .44, 1.5], [2, .54, .52, null], [3, .63, .49]], [2.5, .32, .41, 2])
      break
    }
  }
  if (m.long) longNotes(m, notes, 'chords', (c) => richVoicing(c, m.rich), 0.5)
  if (m.pad && m.long) longNotes(m, notes, 'pad', (c) => voiceChord(c, null).map((n) => n + 12), 0.35)
  else if (m.pad) padTrack(m, notes)
  // backbeat styles set up a new section with a fill and land it with a crash
  if (BACKBEAT.has(style.family) && B >= 3) {
    if (m.final || (m.sectionEnd && rand() < 0.35 + 0.55 * e)) {
      const from = e > 0.6 || m.final ? B - 2 : B - 1
      for (let i = drums.length - 1; i >= 0; i--) if (drums[i].t >= from - 1e-6 && FILL_OVER.has(drums[i].drum)) drums.splice(i, 1)
      popFill(D, B, from, style.family === 'shuffle' ? tempo : 0)
    }
    if (m.first && m.barInPhrase > 0 && rand() < 0.35 + 0.55 * e && !drums.some((d) => d.drum === 'crash')) D(0, 'crash', 0.45 + 0.25 * e)
  }
  // dynamics: the whole band plays softer for a head, harder as the solos build
  for (const n of notes) n.v = Math.min(1, n.v * (n.track === 'bass' ? 0.93 + 0.14 * e : 0.84 + 0.32 * e))
  for (const d of drums) d.v = Math.min(1, d.v * (0.78 + 0.44 * e))
  if (nc) {
    resetSwingPhrase()
    bassPlan = null
    return { notes: [], drums }
  }
  return { notes, drums, piano }
}

type Hitter = (t: number, drum: Drum, v: number) => void
const SWUNG = new Set<Family>(['swing', 'twofeel', 'ballad', 'balladSwing', 'waltz', 'shuffle', 'afro', 'gypsy'])
const BACKBEAT = new Set<Family>(['rock', 'even8', 'funk', 'soul', 'disco', 'shuffle', 'country', 'popBallad'])
const FILL_OVER = new Set<Drum>(['hat', 'hatOpen', 'ride', 'snare', 'ghost', 'rim', 'brushTap'])

/** a jazz drummer's set-up into the next section: triplets on the snare and tom, or a kick-and-snare "and of 4" */
function swingFill(D: Hitter, B: number, tempo: number, e: number) {
  const last = B - 1
  const r = rand()
  if (e > 0.75 && tempo < 230 && B >= 3) {
    // two beats of triplets around the kit, ending on the kick
    const seq: Drum[] = r < 0.5 ? ['snare', 'snare', 'tom', 'snare', 'tom', 'kick'] : ['snare', 'tom', 'tom', 'snare', 'snare', 'kick']
    seq.forEach((d, i) => D(last - 1 + i / 3, d, 0.26 + i * 0.04))
  } else if (r < 0.4 && tempo < 260) [0, 1 / 3, 2 / 3].forEach((x, i) => D(last + x, i === 2 && rand() < 0.4 ? 'tom' : 'snare', 0.28 + i * 0.06))
  else if (r < 0.75) {
    D(swing8(last, tempo), 'snare', 0.44)
    D(swing8(last, tempo), 'kick', 0.34)
  } else {
    D(last, 'tom', 0.36)
    D(swing8(last, tempo), 'snare', 0.44)
  }
}

/** a rock/pop fill from beat `from`: sixteenths (or shuffled eighths) down the toms, the bass drum under the last one */
function popFill(D: Hitter, B: number, from: number, shuffleTempo: number) {
  const steps: number[] = []
  if (shuffleTempo) for (let b = from; b < B; b++) steps.push(b, swing8(b, shuffleTempo))
  else for (let t = from; t < B - 1e-6; t += 0.25) steps.push(t)
  const kit: Drum[][] = [['snare', 'snare', 'snare', 'snare', 'tom', 'tom', 'tom', 'kick'], ['snare', 'snare', 'tom', 'tom', 'snare', 'tom', 'tom', 'kick'], ['snare', 'ghost', 'snare', 'snare', 'tom', 'snare', 'tom', 'tom']]
  const seq = pick(kit).slice(-steps.length)
  steps.forEach((t, i) => D(t, seq[i], 0.45 + (0.35 * i) / steps.length))
}

const SOLO_CELLS: (Drum | null)[][] = [
  ['snare', null, 'snare'],
  ['snare', 'snare', 'tom'],
  ['kick', null, 'snare'],
  ['tom', null, 'tom'],
  ['snare', 'tom', 'kick'],
  [null, 'snare', 'snare'],
  ['snare', null, null],
  ['kick', 'snare', 'tom', 'snare'],
  ['snare', 'snare', null, 'snare'],
  ['tom', 'tom', 'snare', null],
]
/** trading fours: four bars of drums alone, built from a couple of motifs that grow towards the fourth bar */
let soloMotif: (Drum | null)[][] = []
function drumSolo(D: Hitter, B: number, bar: number, sub: 3 | 4, brushes: boolean) {
  const cells = SOLO_CELLS.filter((c) => c.length === sub)
  if (bar === 0 || soloMotif.length < 2) soloMotif = [pick(cells), pick(cells)]
  if (bar === 0) {
    D(0, 'crash', 0.7)
    D(0, 'kick', 0.65)
  }
  // the hi-hat keeps 2 and 4 under it all
  for (let b = 1; b < B; b += 2) D(b, 'hatFoot', 0.6)
  for (let b = bar === 0 ? 1 : 0; b < B; b++) {
    const busy = bar === 3 && b >= B - 2
    const cell = busy ? (sub === 3 ? (['snare', 'tom', 'tom'] as Drum[]) : (['snare', 'snare', 'tom', 'tom'] as Drum[])) : soloMotif[(b + bar) % 4 === 3 ? 1 : 0]
    if (!busy && rand() < 0.18) continue // space is part of a solo
    cell.forEach((d, i) => {
      if (!d) return
      D(b + i / cell.length, brushes && d === 'snare' ? 'brushTap' : d, (i === 0 ? 0.62 : 0.45) + bar * 0.05 + rand() * 0.1)
    })
  }
}

/** the final chord after the last bar: the band lands together and lets it ring */
export function ending(style: StyleDef, c: Chord, beats: number, pad: boolean, last = prevVoicing): { notes: NoteEvent[]; drums: DrumEvent[] } {
  const notes: NoteEvent[] = []
  const drums: DrumEvent[] = []
  const hold = Math.max(3, beats)
  notes.push({ t: 0, d: hold, notes: voiceFor(c, last, voiceMode), v: 0.64, track: 'chords' })
  notes.push({ t: 0, d: hold, notes: [inRange(root(c), 28, 40)], v: 0.85, track: 'bass' })
  if (pad) notes.push({ t: 0, d: hold, notes: voiceChord(c, null).map((n) => n + 12), v: 0.35, track: 'pad' })
  const soft = !!style.brushes || style.family === 'ballad' || style.family === 'popBallad' || style.family === 'bossa'
  drums.push({ t: 0, drum: 'crash', v: soft ? 0.45 : 0.8 }, { t: 0, drum: 'kick', v: soft ? 0.4 : 0.75 })
  return { notes, drums }
}

function out(notes: NoteEvent[], t: number, d: number, v: number[], vel: number) {
  notes.push({ t, d, notes: v, v: hum(vel), track: 'chords' })
}

export function resetGenerators(n = 1) {
  reseed(n)
  resetVoicing()
  lastBass = 36
  bassPlan = null
  resetSwingPhrase()
  lastReal = null
  soloMotif = []
}
