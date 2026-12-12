// Playback engine: builds a timeline of events for the whole performance and
// schedules it with a look-ahead scheduler on the Web Audio clock.
import { buildMeasures, expandForm, parseMusic, playOrder, resolvedChords, type Measure } from '../lib/chart'
import { chordTones, keyRoot, noteName, pitchClass, transposeChord, useSharps, transposeKey, type Chord } from '../lib/chords'
import { melodyCues } from './melody'
import { compClass } from './voicing'
import type { Song } from '../lib/ireal'
import { clickDrum, playDrum, type ClickSound, type Drum } from './drums'
import { firstTake, sampleId, takes, variants } from './acoustic'
import { KIT, kitFile } from './kit'
import { ending, generate, primeHarmony, resetGenerators, styleFor, STYLES, swingRatio, type MeasureInput, type Role, type StyleDef, type Track } from './styles'
import { swingPianist } from './swingPiano'

export const INSTRUMENTS: Record<string, { name: string; lo: number; hi: number; release: number; tracks: Track[] }> = {
  piano: { name: 'Piano', lo: 36, hi: 84, release: 0.25, tracks: ['chords', 'pad'] },
  epiano: { name: 'Electric Piano', lo: 36, hi: 84, release: 0.3, tracks: ['chords', 'pad'] },
  guitar: { name: 'Nylon Guitar', lo: 40, hi: 76, release: 0.2, tracks: ['chords'] },
  vibes: { name: 'Vibraphone', lo: 48, hi: 84, release: 0.4, tracks: ['chords', 'pad'] },
  organ: { name: 'Organ', lo: 36, hi: 84, release: 0.08, tracks: ['chords', 'pad'] },
  strings: { name: 'Strings', lo: 36, hi: 84, release: 0.5, tracks: ['pad', 'chords'] },
  bass: { name: 'Acoustic Bass', lo: 24, hi: 60, release: 0.08, tracks: ['bass'] },
  ebass: { name: 'Electric Bass', lo: 24, hi: 60, release: 0.08, tracks: ['bass'] },
}

export interface PlaySettings {
  tempo: number // 0 = style default
  repeats: number // choruses; 0 = until stopped
  transpose: number // semitones applied to the written key
  style: string // style id ('' = from song)
  barLength: 0.5 | 1 | 2
  rich: boolean
  /** how often the chords instrument plays; long: each chord once, held to the next change */
  comping: 'sparse' | 'normal' | 'busy' | 'long'
  /** in swing, the bass plays half notes through the head (band arrangement) and walks from the solos */
  twoFeel: boolean
  practiceTempo: number // bpm the tempo moves each chorus (0 = off)
  /** which way the practice tempo moves: up, down, or up for `practiceTempoUp` choruses and back down */
  practiceTempoMode: 'up' | 'down' | 'updown'
  /** in 'updown', the choruses climbing before the tempo comes back down */
  practiceTempoUp: number
  /** the last step chosen, kept while the practice tempo is off (`practiceTempo` 0) */
  practiceTempoStep: number
  practiceTranspose: number // semitones added each chorus (0 = off)
  countIn: 'off' | '1' | '2'
  /** level of the count-in and metronome clicks */
  countInVolume: number
  click1: ClickSound
  click2: ClickSound
  metronome: boolean
  /** the metronome clicks only on 2 and 4 (the backbeat), like a jazz drummer's hi-hat */
  clickBackbeat: boolean
  instruments: Record<Track, string> // '' = style default, 'off' = muted
  volumes: Record<Track, number>
  master: number
  reverb: number
  /** the band plays a tune: a lighter head, solo choruses that build, the last head and a final chord */
  arrange: boolean
  /** the band plays the last four bars in before the head */
  intro: boolean
  /** trading fours with the drums in every solo chorus, between the first and the last head */
  trade4: boolean
  /** selected measures (first, last) to play over and over instead of the form */
  loop?: [number, number] | null
}

export const DEFAULT_SETTINGS: PlaySettings = {
  tempo: 0,
  repeats: 3,
  transpose: 0,
  style: '',
  barLength: 1,
  rich: false,
  comping: 'normal',
  twoFeel: false,
  practiceTempo: 0,
  practiceTempoMode: 'up',
  practiceTempoUp: 2,
  practiceTempoStep: 5,
  practiceTranspose: 0,
  countIn: '1',
  countInVolume: 0.8,
  click1: 'sticks',
  click2: 'sticks',
  metronome: false,
  clickBackbeat: false,
  instruments: { chords: '', pad: '', bass: '', drums: '' },
  volumes: { chords: 0.75, pad: 0.6, bass: 0.85, drums: 0.7 },
  master: 0.8,
  reverb: 0.2,
  arrange: true,
  intro: false,
  trade4: false,
}

type Ev =
  | { time: number; kind: 'note'; track: Track; inst: string; midi: number; dur: number; vel: number }
  | { time: number; kind: 'drum'; drum: Drum; vel: number; click?: boolean }

export interface Visual {
  loop: boolean // playing a selected loop (each pass is a chorus)
  time: number
  order: number // index in play order (-1 = count-in)
  measure: number
  cell: number | null
  chorus: number
  transpose: number
  tempo: number
  beat: number
  intro?: boolean // the band's intro before the head
  trade?: boolean // trading fours: the drums play this bar alone
}

export interface Performance {
  events: Ev[]
  visuals: Visual[]
  duration: number
  end: number // where the next block of a loop starts (duration adds the release tail)
  nextPass?: number // loops are built a block at a time: the first pass of the next block
  measures: Measure[]
  style: StyleDef
}

export function resolveStyle(song: Song, s: PlaySettings): StyleDef {
  if (s.style) return STYLES.find((x) => x.id === s.style) ?? styleFor(song.groove, song.style)
  return styleFor(song.groove, song.style)
}

export function effectiveTempo(song: Song, s: PlaySettings): number {
  return [s.tempo, song.bpm].find((v) => Number.isFinite(v) && v > 0) ?? resolveStyle(song, s).tempo
}

/**
 * Build every event of a performance starting at play-order position `startAt`.
 * A loop is built a couple of minutes at a time, starting at pass `firstPass`; the player
 * appends the next block before this one runs out.
 */
export function buildPerformance(song: Song, s: PlaySettings, startAt = 0, firstPass = 0, tempoOrigin = 0): Performance {
  const style = resolveStyle(song, s)
  const measures = buildMeasures(parseMusic(song.music)).map((m) => ({ ...m, beats: m.beats * s.barLength }))
  // rescale chord positions for bar length
  for (const m of measures) m.chords = m.chords.map((c) => ({ ...c, beat: c.beat * s.barLength, beats: c.beats * s.barLength }))
  const baseTempo = effectiveTempo(song, s)
  const tempoAt = (chorus: number) => practiceTempoAt(baseTempo, s, Math.max(0, chorus - tempoOrigin))
  const forever = !s.loop && s.repeats <= 0
  // the play-order index of order[0]: a block of an endless performance starts further into it
  let base = 0
  let order: { measure: number; chorus: number }[]
  if (s.loop) order = loopOrder(measures, s.loop, tempoAt(firstPass), firstPass)
  else if (forever) {
    const blk = foreverBlock(measures, firstPass, startAt, tempoAt)
    order = blk.order
    base = blk.base
    startAt = blk.startAt
  } else order = playOrder(measures, Math.max(1, s.repeats))
  // a short loop is one phrase played over and over: no crash or fill at every turn
  const loopLen = s.loop ? Math.abs(s.loop[1] - s.loop[0]) + 1 : 0
  const phrased = !s.loop || loopLen >= 8
  // resuming a loop (after a tempo change) past this block starts it again
  if (s.loop && startAt >= order.length && loopLen) startAt %= loopLen

  // ---- the arrangement: what the band does in each chorus ----
  const total = forever ? Infinity : Math.max(1, s.repeats)
  const arrange = s.arrange && !s.loop
  const chorusFirst = new Map<number, number>()
  const chorusLen = new Map<number, number>()
  order.forEach((o, i) => {
    if (!chorusFirst.has(o.chorus)) chorusFirst.set(o.chorus, i)
    chorusLen.set(o.chorus, (chorusLen.get(o.chorus) ?? 0) + 1)
  })
  const roleOf = (c: number): Role => (!arrange || total === 1 ? 'solo' : c === 0 ? 'head' : c === total - 1 ? 'out' : 'solo')
  const energyOf = (c: number, pos: number): number => {
    if (!arrange) return 0.55
    const len = chorusLen.get(c) ?? 1
    const ramp = len > 1 ? pos / (len - 1) : 0
    const r = roleOf(c)
    if (r === 'head') return 0.32 + 0.1 * ramp
    if (r === 'out') return 0.5 + 0.2 * ramp
    if (total === 1) return 0.5 + 0.1 * ramp
    // solos build chorus by chorus (in waves when it never ends), and a little across each chorus
    const n = c - 1
    const build = forever ? (n % 4) / 3 : total <= 3 ? 0.6 : n / (total - 3)
    return Math.min(1, 0.52 + 0.33 * build + 0.12 * ramp)
  }
  // trading fours: every chorus between the heads (every chorus after the head when it never ends).
  // The fours run on across choruses, so a 12-bar blues keeps alternating.
  const trades = (c: number) => arrange && s.trade4 && (forever ? c >= 1 : c > 0 && c < total - 1)
  const midLen = forever ? expandForm(measures, { first: false, last: false }).length : 0
  const tradeStart = new Map<number, number>()
  if (!forever) {
    let bars = 0
    for (let c = 0; c < total; c++) {
      if (!trades(c)) continue
      tradeStart.set(c, bars)
      bars += chorusLen.get(c) ?? 0
    }
  }
  /** where a bar falls in the eight-bar trading cycle (you 0-3, drums 4-7), or -1 outside the trades */
  const tradeBar = (c: number, pos: number) => (trades(c) ? ((forever ? (c - 1) * midLen : (tradeStart.get(c) ?? 0)) + pos) % 8 : -1)
  // a single drum bar left before the last head stays with the band: you get five bars instead
  const lone = (c: number, pos: number) => !forever && pos + 1 >= (chorusLen.get(c) ?? 0) && !trades(c + 1)
  const drumsFour = (c: number, pos: number) => {
    const bar = tradeBar(c, pos)
    return bar > 4 || (bar === 4 && !lone(c, pos))
  }

  // the bars to play: an intro on the last four bars of the form, then the form from startAt
  type Slot = { measure: number; chorus: number; k: number; intro?: boolean }
  const slots: Slot[] = []
  const fromTop = startAt === 0 && base === 0 && !s.loop
  if (s.intro && fromTop && !measures.some((m) => m.section === 'i')) {
    const form = expandForm(measures, { first: false, last: false })
    for (const mi of form.slice(-4)) slots.push({ measure: mi, chorus: 0, k: -1, intro: true })
  }
  for (let k = startAt; k < order.length; k++) slots.push({ ...order[k], k })
  // the section letter in force at each written bar
  const sectionAt: string[] = []
  for (let i = 0, cur = ''; i < measures.length; i++) sectionAt.push((cur = measures[i].section ?? cur))
  // a tune with no sections marked still breathes in eight-bar phrases
  const sectioned = measures.some((m, i) => i > 0 && m.section)

  const events: Ev[] = []
  const visuals: Visual[] = []
  const inst = (t: Track) => {
    const v = s.instruments[t]
    if (v === 'off') return ''
    if (v) return v
    if (t === 'chords') return style.chords
    if (t === 'bass') return style.bass
    if (t === 'pad') return style.pad
    return 'kit'
  }
  const keyAt = (tp: number) => transposeKey(song.key || 'C', tp)
  resetGenerators(song.title.length * 7919 + 13 + firstPass * 7907)
  // a first bar that only moves the bass ("W/Bb") plays over the harmony written before it
  if (slots[0]) {
    const mi0 = slots[0].measure
    const tp = s.transpose + practiceShift(s.practiceTranspose, slots[0].chorus)
    for (let j = 1; j <= measures.length; j++) {
      const real = resolvedChords(measures, (mi0 - j + measures.length) % measures.length).filter((c) => c.chord && c.chord.root !== 'W')
      if (real.length) {
        primeHarmony(transposeChord(real[real.length - 1].chord!, tp, useSharps(keyAt(tp))))
        break
      }
    }
  }
  let time = 0.05
  // count-in
  const firstM = measures[slots[0]?.measure ?? 0]
  const quarters = firstM?.beats || 4
  const countStep = Number.isInteger(quarters) ? 1 : Number.isInteger(quarters * 2) ? 0.5 : 0.25
  const beatsPerBar = quarters / countStep
  const ciBars = s.countIn === 'off' ? 0 : Number(s.countIn)
  const startTempo = tempoAt(slots[0]?.chorus ?? 0)
  const spbStart = 60 / startTempo
  for (let b = 0; b < ciBars * beatsPerBar; b++) {
    if (countInClick(ciBars, beatsPerBar, b)) events.push(click(s, time, b % beatsPerBar === 0, b, 1))
    visuals.push({ time, order: -1, measure: -1, cell: null, chorus: 0, transpose: s.transpose, tempo: startTempo, beat: b, loop: !!s.loop })
    time += spbStart * countStep
  }
  const emit = (notes: ReturnType<typeof generate>['notes'], drums: ReturnType<typeof generate>['drums'], at: number, spb: number) => {
    for (const n of notes) {
      const instrument = inst(n.track)
      if (!instrument) continue
      // a chord is rolled gently from the bottom up (warmer spread on held ballad piano chords, guitar strums), and its top voice sings
      const fingerstyle = instrument === 'guitar' && (style.family === 'bossa' || style.family === 'samba')
      const baseRoll = fingerstyle ? 0.002 : n.track === 'chords' ? ROLL[instrument] ?? 0 : 0
      const roll = n.roll ?? (n.track === 'chords' && instrument === 'piano' && spb >= 0.63 && n.d >= 0.75 ? 0.009 : baseRoll)
      const sorted = [...n.notes].sort((x, y) => x - y)
      const top = sorted.length > 2 ? sorted[sorted.length - 1] : -1
      for (const [i, midi] of sorted.entries()) {
        // top voice sings slightly louder; inner voices sit warm; wide open left-hand bass notes below C3 stay softer against the upright bass
        const vel = midi === top
          ? Math.min(1, n.v + 0.075)
          : n.track === 'chords' && midi < 48
            ? n.v * 0.82
            : n.track === 'chords' && sorted.length >= 4 && i > 0
              ? n.v * 0.95
              : n.v
        events.push({ time: at + n.t * spb + i * roll, kind: 'note', track: n.track, inst: instrument, midi, dur: Math.max(0.05, n.d * spb - i * roll), vel })
      }
    }
    if (inst('drums')) for (const d of drums) events.push({ time: at + d.t * spb, kind: 'drum', drum: d.drum, vel: d.v })
  }
  // Keep the pianist's choices independent of drum fills and walking lines.
  let pianoSeed = (song.title.length * 7919 + 13 + firstPass * 7907) % 2147483646 + 1
  const playPhrase = swingPianist(style, () => (pianoSeed = pianoSeed * 48271 % 2147483647) / 2147483647)
  // Use one pianist throughout a tune. In mixed meter the existing player
  // carries its pickups and held notes across the meter changes.
  const player = inst('chords')
  const keys = player || style.chords
  const accents = arrange && s.barLength === 1 && s.comping !== 'long' && ['piano', 'epiano', 'guitar'].includes(player)
    ? melodyCues(song) : null
  const waltz = style.family === 'waltz'
  const phrasePiano = (keys === 'piano' || (style.family === 'bossa' && keys === 'epiano'))
    && measures.every(m => waltz ? m.beats === 3 && m.time === '34' : m.beats === 4 && m.time === '44')
  const phrase: MeasureInput[] = []
  let lastPiano: number[] | undefined
  let phraseStart = 0, phraseTempo = 0
  const flushPiano = () => {
    if (!phrase.length) return
    const notes = playPhrase(phrase, phraseTempo, swingRatio(phraseTempo), lastPiano)
    lastPiano = notes.at(-1)?.notes ?? lastPiano
    emit(notes, [], phraseStart, 60 / phraseTempo)
    phrase.length = 0
  }
  const group = (x: Slot) => (x.intro ? -1 : x.chorus)
  const isTrade = (x: Slot) => !x.intro && drumsFour(x.chorus, x.k - (chorusFirst.get(x.chorus) ?? 0))
  const long = s.comping === 'long'
  // long notes: a bar that starts by holding the last bar's chord does not strike it again
  let heldIn = false
  let finalChord: Chord | null = null
  let finalBeats = 4
  let finalSpb = 0.5
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]
    const { measure: mi, chorus, k } = slot
    const nextSlot = slots[i + 1]
    const m = measures[mi]
    const tempo = tempoAt(chorus)
    const spb = 60 / tempo
    const transpose = s.transpose + practiceShift(s.practiceTranspose, chorus)
    const sharps = useSharps(keyAt(transpose))
    const tr = (c: Chord | null) => (c ? transposeChord(c, transpose, sharps) : null)
    const chords = resolvedChords(measures, mi).map((c) => ({ chord: tr(c.chord), beat: c.beat, beats: c.beats, cell: c.cell }))
    // empty measure or leading slashes: the previous chord keeps sounding
    let effective = chords
    const firstBeat = chords.length ? chords[0].beat : m.beats
    if (firstBeat > 0) {
      // the chord sounding before this bar: earlier in the form, or for a loop or the intro the bar written before it
      const written = !!s.loop || !!slot.intro
      for (let j = k - 1, w = mi - 1; written ? w >= 0 : j >= 0; j--, w--) {
        const pc = resolvedChords(measures, written ? w : order[j].measure)
        if (pc.length) {
          effective = [{ chord: tr(pc[pc.length - 1].chord), beat: 0, beats: firstBeat, cell: -1 }, ...chords]
          break
        }
      }
    }
    // the very end of the tune: the band lands on the final chord after this bar
    const final = arrange && !forever && !nextSlot
    // the last bar of a loop block leads back into the loop's first bar; an endless one into the next chorus
    const nextIdx = nextSlot ?? (s.loop ? { measure: Math.min(s.loop[0], s.loop[1]), chorus: chorus + 1 } : forever ? { measure: expandForm(measures, { first: false, last: false })[0] ?? 0, chorus: chorus + 1 } : undefined)
    let next: Chord | null = null
    let afterNext: Chord | null = null
    if (nextIdx) {
      const nc = resolvedChords(measures, nextIdx.measure)
      // in the next chorus's key; a bar that starts by holding this chord leads into this chord
      const ntp = s.transpose + practiceShift(s.practiceTranspose, nextIdx.chorus)
      const nSharps = useSharps(keyAt(ntp))
      if (nc.length && nc[0].beat === 0) {
        next = nc[0].chord ? transposeChord(nc[0].chord, ntp, nSharps) : null
        if (nc.length > 1) afterNext = nc[1].chord ? transposeChord(nc[1].chord, ntp, nSharps) : null
        else {
          const next2Idx = slots[i + 2]
            ?? (i === slots.length - 2 && s.loop ? { measure: Math.min(s.loop[0], s.loop[1]), chorus: nextIdx.chorus + 1 }
              : i === slots.length - 2 && forever ? { measure: expandForm(measures, { first: false, last: false })[0] ?? 0, chorus: nextIdx.chorus + 1 } : undefined)
          if (next2Idx) {
            const nc2 = resolvedChords(measures, next2Idx.measure)
            const ntp2 = s.transpose + practiceShift(s.practiceTranspose, next2Idx.chorus)
            if (nc2.length && nc2[0].chord) afterNext = transposeChord(nc2[0].chord, ntp2, useSharps(keyAt(ntp2)))
          } else if (arrange && !forever && i === slots.length - 2) {
            afterNext = endingChord(next, keyAt(ntp), style, nSharps)
          }
        }
      } else {
        next = effective.length ? effective[effective.length - 1].chord : null
        if (nc.length && nc[0].chord) afterNext = transposeChord(nc[0].chord, ntp, nSharps)
      }
    } else if (final) {
      finalChord = endingChord(effective.length ? effective[effective.length - 1].chord : null, keyAt(transpose), style, sharps)
      finalBeats = m.beats
      finalSpb = spb
      next = finalChord
    }
    const pos = slot.intro ? i : k - (chorusFirst.get(chorus) ?? 0)
    const role: Role = slot.intro ? 'intro' : roleOf(chorus)
    const trade = !slot.intro && drumsFour(chorus, pos)
    // nothing rings over into the drummer's four, also when it opens the next block of an endless performance
    const nextTrade = nextSlot
      ? isTrade(nextSlot)
      : forever && !slot.intro && drumsFour(chorus + 1, 0) // an endless block ends at the end of a chorus
    const newGroup = !nextSlot || group(nextSlot) !== group(slot)
    // where chords start over this bar and the next ones, for the pianist's two-bar figures,
    // plus the first beat strictly past this bar where harmony changes or breaks to N.C.
    const ahead: number[] = []
    const aheadClasses: string[] = []
    let nextStop: number | undefined
    for (let j = i, off = 0; j < slots.length && off < 12; j++) {
      const am = measures[slots[j].measure]
      for (const c of j === i ? effective : resolvedChords(measures, slots[j].measure)) {
        if (c.cell === -1) continue
        if (c.chord) {
          ahead.push(off + c.beat)
          aheadClasses.push(compClass(chordTones(c.chord.quality)))
        }
        if (nextStop === undefined && off + c.beat > m.beats + 0.01) nextStop = off + c.beat
      }
      off += am.beats
    }
    // long notes: how far the bar's last chord rings on through the next bars of this chorus, to the next change
    let ringOn = 0
    const held = effective.at(-1)?.chord
    if (long && held && !trade) {
      const same = (c: Chord | null) => {
        const t = tr(c)
        return !!t && t.root === held.root && t.quality === held.quality && t.bass === held.bass
      }
      scan: for (let j = i + 1; j < slots.length && group(slots[j]) === group(slot) && !isTrade(slots[j]); j++) {
        for (const c of resolvedChords(measures, slots[j].measure)) {
          if (!same(c.chord)) {
            ringOn += c.beat
            break scan
          }
        }
        ringOn += measures[slots[j].measure].beats
      }
    }
    const chInst = INSTRUMENTS[inst('chords')]
    const chordsRange: [number, number] | undefined = chInst ? [Math.max(40, chInst.lo), Math.min(85, chInst.hi + 1)] : undefined
    const gen = generate(
      style,
      {
        ahead,
        aheadClasses,
        nextStop,
        chordsRange,
        nylon: chInst === INSTRUMENTS.guitar,
        chords: effective,
        beats: m.beats,
        next,
        afterNext,
        barInPhrase: pos,
        cue: !slot.intro && (role === 'head' || role === 'out' || total === 1) ? accents?.get(mi) : undefined,
        first: phrased ? !!m.section || i === 0 || group(slots[i - 1]) !== group(slot) : k === startAt && firstPass === 0,
        lastOfChorus: phrased && newGroup,
        rich: s.rich,
        density: s.comping === 'sparse' ? -1 : s.comping === 'busy' ? 1 : 0,
        long: long ? { heldIn, ringOn } : undefined,
        twoFeel: s.twoFeel && arrange,
        pad: !!inst('pad'),
        bass: !!inst('bass'),
        blockEnd: ((!!s.loop || forever) && !nextSlot) || final || (nextTrade && !trade),
        role,
        energy: slot.intro ? 0.3 : energyOf(chorus, pos),
        section: sectionAt[mi],
        sectionEnd: phrased && (newGroup || (!!nextSlot && !!measures[nextSlot.measure].section) || (!sectioned && pos % 8 === 7)),
        drumSolo: trade,
        // a four cut short by the last head still ends on the drummer's fill
        soloBar: trade ? (nextTrade ? tradeBar(chorus, pos) - 4 : 3) : undefined,
        final,
      },
      tempo,
      phrasePiano,
    )
    if (!gen.piano || gen.piano.first || tempo !== phraseTempo || phrase.length === 4) flushPiano()
    if (gen.piano) {
      if (!phrase.length) { phraseStart = time; phraseTempo = tempo }
      phrase.push(gen.piano)
    }
    heldIn = ringOn > 0
    if (nextTrade && !trade) for (const n of gen.notes) n.d = Math.max(0.1, Math.min(n.d, m.beats - n.t - 0.05))
    emit(gen.notes, gen.drums, time, spb)
    if (s.metronome && s.clickBackbeat) {
      // the backbeat: 2 and 4, or in 6/8, 9/8 and 12/8 the second and fourth dotted-quarter pulse
      // counted again in each written bar (a double-length bar holds two)
      const pulse = (m.time[1] === '8' && Number(m.time[0]) % 3 === 0) || m.time === '12' ? 1.5 : 1
      const bar = s.barLength > 1 ? m.beats / s.barLength : m.beats
      for (let o = 0; o < m.beats - 1e-6; o += bar) {
        for (let t = pulse; t < bar - 1e-6; t += 2 * pulse) events.push(click(s, time + (o + t) * spb, false, Math.round(t / pulse), METRONOME_VEL))
      }
    } else if (s.metronome) for (let b = 0; b < m.beats; b++) events.push(click(s, time + b * spb, b === 0, b, METRONOME_VEL))
    // Keep beat cues and also follow changes between beats, including % bars.
    const cues = new Set(chords.map((c) => c.beat).filter((b) => b < m.beats))
    for (let b = 0; b < m.beats; b++) cues.add(b)
    for (const b of [...cues].sort((a, b) => a - b)) {
      let cell: number | null = null
      for (const c of m.chords) if (c.beat <= b + 1e-6) cell = c.cell
      const v: Visual = { time: time + b * spb, order: slot.intro ? -1 : base + k, measure: mi, cell, chorus, transpose, tempo, beat: b, loop: !!s.loop }
      if (slot.intro) v.intro = true
      if (trade) v.trade = true
      visuals.push(v)
    }
    time += m.beats * spb
  }
  flushPiano()
  let end = time
  if (finalChord) {
    const fin = ending(style, finalChord, finalBeats, !!inst('pad'), lastPiano)
    emit(fin.notes, fin.drums, time, finalSpb)
    end = time + Math.max(3, finalBeats) * finalSpb
  }
  events.sort((a, b) => a.time - b.time)
  const last = order[order.length - 1]
  return { events, visuals, duration: end + 1.5, end, nextPass: (s.loop || forever) && last ? last.chorus + 1 : undefined, measures, style }
}

/**
 * Which beats of the count-in are played. A two-bar count-in is the band count-off,
 * half time and then on every beat ("one ... two ... one two three four"): beats 1 and 3
 * of the first bar in 4/4, the downbeat alone in 3/4, every other beat in other even meters,
 * 1 and the middle of other odd ones (5/4 counts 1 and 4). A one-bar count-in clicks every beat.
 */
export function countInClick(bars: number, beatsPerBar: number, beat: number): boolean {
  if (bars < 2 || beat >= beatsPerBar) return true
  if (beatsPerBar === 3) return beat === 0
  if (beatsPerBar % 2 === 0) return beat % 2 === 0
  return beat === 0 || beat === Math.ceil(beatsPerBar / 2)
}

/** a drummer never hits twice the same: small fixed velocity variations, so a performance is repeatable */
const CLICK_HUMANIZE = [0, -0.04, 0.02, -0.02, 0.03, -0.05, 0.01, -0.01]
// the metronome sits a little under the count-in
const METRONOME_VEL = 0.88

/** a count-in or metronome click: the accent (beat 1) is a harder hit, about 2 dB up */
function click(s: PlaySettings, time: number, accent: boolean, beat: number, scale: number): Ev {
  const vel = ((accent ? 0.95 : 0.8) + CLICK_HUMANIZE[beat % CLICK_HUMANIZE.length]) * scale
  return { time, kind: 'drum', drum: clickDrum(accent ? s.click1 : s.click2, accent), vel, click: true }
}

/** the chord the band ends on: the last chord if it is on the tonic, otherwise the tonic of the key */
function endingChord(last: Chord | null, key: string, style: StyleDef, sharps: boolean): Chord {
  const { pc, minor } = keyRoot(key)
  if (last && last.root !== 'W' && pitchClass(last.root) === pc) return { root: last.root, quality: last.quality }
  const jazz = style.group === 'Jazz' || ['bossa', 'samba', 'latin', 'bolero'].includes(style.family)
  return { root: noteName(pc, sharps), quality: minor ? (jazz ? '-6' : '-') : jazz ? '69' : '' }
}

/** one block of an endless performance: whole choruses from the one holding play-order position `firstPass`'s start + `startAt`, a couple of minutes of them */
function foreverBlock(measures: Measure[], firstPass: number, startAt: number, tempoAt: (chorus: number) => number) {
  const head = expandForm(measures, { first: true, last: false })
  const mid = expandForm(measures, { first: false, last: false })
  const startOf = (c: number) => (c === 0 ? 0 : head.length + (c - 1) * mid.length)
  const g = startOf(firstPass) + startAt
  const c0 = g < head.length || !mid.length ? 0 : 1 + Math.floor((g - head.length) / mid.length)
  const order: { measure: number; chorus: number }[] = []
  let secs = 0
  for (let c = c0; (c < c0 + 2 || secs < 120) && c < c0 + 500; c++) {
    const form = c === 0 ? head : mid
    if (!form.length) break
    for (const mi of form) {
      order.push({ measure: mi, chorus: c })
      secs += (measures[mi].beats * 60) / tempoAt(c)
    }
  }
  return { order, base: startOf(c0), startAt: g - startOf(c0) }
}

/** the play order the chart follows: `repeats` choruses, or for an endless performance enough of them to never run out */
export function formOrder(measures: Measure[], repeats: number): { measure: number; chorus: number }[] {
  return playOrder(measures, repeats > 0 ? repeats : 200)
}

/** Seek to the nearest occurrence of a bar, staying in the current chorus when possible. */
export function barPosition(measures: Measure[], order: { measure: number; chorus: number }[], repeats: number, measure: number, visual: Visual | null) {
  const chorus = visual?.chorus ?? 0
  const here = visual?.order ?? 0
  let best = -1
  const consider = (pos: number) => {
    if (best < 0 || Math.abs(pos - here) < Math.abs(best - here)) best = pos
  }
  if (repeats <= 0) {
    const first = expandForm(measures, { first: true, last: false })
    const form = chorus ? expandForm(measures, { first: false, last: false }) : first
    const start = chorus ? first.length + (chorus - 1) * form.length : 0
    form.forEach((mi, i) => { if (mi === measure) consider(start + i) })
    return best >= 0 ? best : first.indexOf(measure)
  }
  order.forEach((o, i) => { if (o.chorus === chorus && o.measure === measure) consider(i) })
  return best >= 0 ? best : order.findIndex((o) => o.measure === measure)
}

const ROLL: Record<string, number> = { guitar: 0.012, piano: 0.003, epiano: 0.002, vibes: 0.002 }

/**
 * The practice tempo of a chorus (or loop pass): it climbs, drops, or climbs for
 * `practiceTempoUp` choruses and comes back down to the start (120, 140, 160, 140, 120, 140...),
 * staying between a playable floor and ceiling.
 */
export const MAX_PRACTICE_TEMPO = 360
/** the slowest a tempo slows down to: the bottom of a metronome, still a pulse you can feel (a slower tune starts and stays at its own tempo) */
export const MIN_PRACTICE_TEMPO = 40
export function practiceTempoAt(base: number, s: Pick<PlaySettings, 'practiceTempo' | 'practiceTempoMode' | 'practiceTempoUp'>, chorus: number): number {
  const step = s.practiceTempo
  if (!(step > 0)) return base
  if (s.practiceTempoMode === 'down') return Math.max(base - step * chorus, Math.min(base, MIN_PRACTICE_TEMPO))
  let n = chorus
  if (s.practiceTempoMode === 'updown') {
    const up = Math.max(1, Math.round(s.practiceTempoUp) || 1)
    n = chorus % (2 * up)
    if (n > up) n = 2 * up - n
  }
  return Math.min(base + step * n, Math.max(base, MAX_PRACTICE_TEMPO))
}

/**
 * The tempos a practice ramp goes through, for showing it: the choruses that are played (one
 * up-and-down cycle, or the first few, when it never ends), a tempo held at the floor or the
 * ceiling once. `more` when it goes on past them.
 */
export function practiceTempoRamp(base: number, s: Pick<PlaySettings, 'practiceTempo' | 'practiceTempoMode' | 'practiceTempoUp' | 'repeats' | 'loop'>): { tempos: number[]; more: boolean } {
  const at = (c: number) => Math.round(practiceTempoAt(base, s, c))
  const choruses = s.loop || s.repeats <= 0 ? Infinity : s.repeats
  const n = Math.min(choruses, s.practiceTempoMode === 'updown' ? 2 * Math.max(1, s.practiceTempoUp) + 1 : 4)
  const tempos: number[] = []
  for (let c = 0; c < n; c++) if (at(c) !== tempos[tempos.length - 1]) tempos.push(at(c))
  const more = s.practiceTempoMode !== 'updown' && choruses > n && at(n) !== tempos[tempos.length - 1]
  return { tempos, more }
}

/** `practiceTranspose` value that moves to a random key each chorus */
export const RANDOM_KEY = 12
let keySeed = 1
/** a new random order of keys (each play from the top); the blocks of the same performance share it */
export function newKeySeed(seed = Math.floor(Math.random() * 2 ** 31)) {
  keySeed = seed
}
function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const decks = new Map<string, number[]>()
/**
 * Semitones practice transposition adds in chorus `chorus`. Random keys come as shuffled
 * rounds of all twelve: the written key first, then the other eleven, then new rounds that
 * never repeat the key just played.
 */
export function practiceShift(step: number, chorus: number, seed = keySeed): number {
  if (step !== RANDOM_KEY) return step * chorus
  if (chorus <= 0) return 0
  const round = Math.floor(chorus / 12)
  const id = `${seed}:${round}`
  let deck = decks.get(id)
  if (!deck) {
    const rand = mulberry(seed * 31 + round * 7919)
    deck = round === 0 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[deck[i], deck[j]] = [deck[j], deck[i]]
    }
    if (round === 0) deck.unshift(0)
    else {
      const before = (((practiceShift(step, round * 12 - 1, seed) % 12) + 12) % 12)
      if (deck[0] === before) [deck[0], deck[1]] = [deck[1], deck[0]]
    }
    if (decks.size > 64) decks.clear()
    decks.set(id, deck)
  }
  const pc = deck[chorus % 12]
  return pc > 6 ? pc - 12 : pc
}

/** One block of a loop: the selected measures as written, about two minutes of passes (each pass is a chorus). */
function loopOrder(measures: Measure[], [a, b]: [number, number], tempo: number, firstPass: number): { measure: number; chorus: number }[] {
  const lo = Math.max(0, Math.min(a, b))
  const hi = Math.min(measures.length - 1, Math.max(a, b))
  let beats = 0
  for (let i = lo; i <= hi; i++) beats += measures[i].beats
  const passes = Math.max(2, Math.min(500, Math.ceil(120 / Math.max(0.1, (beats * 60) / tempo))))
  const out: { measure: number; chorus: number }[] = []
  for (let c = firstPass; c < firstPass + passes; c++) for (let i = lo; i <= hi; i++) out.push({ measure: i, chorus: c })
  return out
}

// ---------------- audio graph ----------------

const sampleCache = new Map<string, AudioBuffer>()
/** held instruments whose recordings are shorter than a long chord: they loop their steady middle */
const SUSTAIN = new Set(['strings', 'organ', 'epiano'])
const sampleLoops = new WeakMap<AudioBuffer, SampleLoop>()
/** a loop in a recording, in seconds of the buffer; decay: how fast the level falls (natural log per second) */
export interface SampleLoop {
  start: number
  end: number
  decay: number
}

/**
 * Make [from, to) of a recording loop seamlessly, in place: the loop is a whole number of periods of
 * the note, its natural decay is taken out (the player puts it back with the gain) and its last
 * `fade` seconds crossfade into the audio just before the loop start. Up to to - fade nothing changes.
 */
export function makeLoop(channels: Float32Array[], rate: number, midi: number, from = 1, to = 3, fade = 0.25): SampleLoop | null {
  const b = Math.round(to * rate)
  if (b > channels[0].length) return null
  const f0 = 440 * 2 ** ((midi - 69) / 12)
  const L = Math.round((Math.round((to - from) * f0) * rate) / f0)
  const a = b - L
  const F = Math.round(fade * rate)
  if (a - F < 0) return null
  // fit the decay over the loop: least squares on the log level of 50 ms windows
  const w = Math.round(0.05 * rate)
  const pts: [number, number][] = []
  for (let i = a; i + w <= b; i += w) {
    let e = 0
    for (const x of channels) for (let j = i; j < i + w; j++) e += x[j] * x[j]
    if (e > 0) pts.push([(i - a) / rate, 0.5 * Math.log(e / w / channels.length)])
  }
  const mx = pts.reduce((t, [x]) => t + x, 0) / pts.length
  const my = pts.reduce((t, [, y]) => t + y, 0) / pts.length
  const slope = pts.reduce((t, [x, y]) => t + (x - mx) * (y - my), 0) / Math.max(1e-9, pts.reduce((t, [x]) => t + (x - mx) ** 2, 0))
  const k = Math.max(0, -slope)
  const flat = (i: number) => Math.exp((k * (i - a)) / rate)
  for (const x of channels) {
    for (let i = a; i < b; i++) x[i] *= flat(i)
    for (let i = b - F; i < b; i++) {
      const g = (i - (b - F)) / F
      x[i] = x[i] * (1 - g) + x[i - L] * flat(i - L) * g
    }
  }
  return { start: a / rate, end: b / rate, decay: k }
}
const loading = new Map<string, Promise<void>>()

function samplePitch(inst: string, midi: number) {
  const d = INSTRUMENTS[inst]
  let m = midi
  while (m < d.lo - 1) m += 12
  while (m > d.hi + 1) m -= 12
  const base = Math.max(d.lo, Math.min(d.hi, d.lo + Math.round((m - d.lo) / 3) * 3))
  return { base, rate: 2 ** ((m - base) / 12) }
}

function loadSample(ctx: BaseAudioContext, inst: string, base: number, id: string) {
  if (sampleCache.has(id)) return
  let job = loading.get(id)
  if (!job) {
    job = fetch(`/samples/${id}.mp3`).then(async r => {
      if (!r.ok) throw new Error(id)
      const audio = await ctx.decodeAudioData(await r.arrayBuffer())
      if (SUSTAIN.has(inst)) {
        const loop = makeLoop(Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c)), audio.sampleRate, base)
        if (loop) sampleLoops.set(audio, loop)
      }
      sampleCache.set(id, audio)
    }).finally(() => loading.delete(id))
    loading.set(id, job)
  }
  return job
}

// Only decode the pitches and dynamics in this chart. For open-ended loops the
// next chorus can use new voicings or keys, so load the full instrument up front.
type Note = { inst: string; midi: number; vel: number }
async function loadNotes(ctx: BaseAudioContext, notes: Note[], continuous = false, drums: Iterable<Drum> = [], onProgress?: (fraction: number) => void) {
  const jobs = new Map<string, { inst: string; base: number }>()
  const add = (inst: string, base: number, take: number) => jobs.set(sampleId(inst, base, take), { inst, base })
  if (continuous) {
    for (const inst of new Set(notes.map(n => n.inst))) {
      const d = INSTRUMENTS[inst]
      if (!d) continue
      for (let m = d.lo; m <= d.hi; m += 3) for (const take of takes(inst, m)) add(inst, m, take)
    }
  } else {
    for (const { inst, midi, vel } of notes) {
      if (!INSTRUMENTS[inst]) continue
      const { base } = samplePitch(inst, midi)
      const first = firstTake(inst, vel)
      for (let i = 0; i < variants(inst, base, first); i++) add(inst, base, first + i)
    }
  }
  const hits = kitJobs(ctx, drums)
  const total = jobs.size + hits.length
  let done = 0
  const loaded = () => onProgress?.(++done / total)
  const queue = jobs.entries()
  const workers = Array.from({ length: Math.min(jobs.size, 8) }, async () => {
    for (const [id, { inst, base }] of queue) {
      await loadSample(ctx, inst, base, id)
      loaded()
    }
  })
  await Promise.all([...workers, ...hits.map(hit => hit.then(loaded))])
}

function loadSounds(ctx: BaseAudioContext, p: Performance, onProgress?: (fraction: number) => void) {
  return loadNotes(ctx, p.events.filter(e => e.kind === 'note'), p.nextPass !== undefined, kitPieces(p), onProgress)
}

// ---- recorded drum kit ----
const kitCache = new Map<string, AudioBuffer>()
const kitLoading = new Map<string, Promise<void>>()

/** fetch and decode the recorded hits for these pieces (decoded buffers work in any context) */
function kitJobs(ctx: BaseAudioContext, drums: Iterable<Drum>) {
  const jobs: Promise<void>[] = []
  for (const drum of drums) {
    const p = KIT[drum]
    if (!p) continue
    p.layers.forEach((names, layer) =>
      names.forEach((_, rr) => {
        const url = kitFile(drum, layer, rr)
        if (kitCache.has(url)) return
        let job = kitLoading.get(url)
        if (!job) {
          job = fetch(url)
            .then((r) => {
              if (!r.ok) throw new Error(url)
              return r.arrayBuffer()
            })
            .then((b) => ctx.decodeAudioData(b))
            .then((buf) => void kitCache.set(url, buf))
            .finally(() => kitLoading.delete(url))
          kitLoading.set(url, job)
        }
        jobs.push(job)
      }),
    )
  }
  return jobs
}

// loudness of each recorded piece next to the rest of the band (balanced against real jazz trio recordings)
const KIT_GAIN: Partial<Record<Drum, number>> = {
  kick: 1.0, snare: 1.3, ghost: 2.1, rim: 1.2, hat: 0.35, hatFoot: 1.6, hatOpen: 1.1, ride: 1.25, rideBell: 2.0, crash: 1.7, tom: 1.8,
  congaHigh: 2.0, congaLow: 2.6, congaSlap: 2.8, bongo: 2.8, shaker: 1.3, clave: 3.8, cowbell: 1.15, guiro: 3.8, tambourine: 3.4,
}
// count-in and metronome clicks all hit as loud as each other (same max momentary loudness of
// the sample, ffmpeg ebur128, -26.9 LUFS before the mix), so changing the sound keeps the level
const CLICK_GAIN: Partial<Record<Drum, number>> = { sticks: 1.4, rim: 1.67, hatFoot: 6.1, cowbell: 0.86, clave: 5.96, kick: 0.3 }
const robin = new Map<string, number>()
let openHat: { g: GainNode; ctx: BaseAudioContext } | null = null

/** play a recorded hit; false when the piece is not sampled or not loaded yet (the synth plays instead) */
function playKit(ctx: BaseAudioContext, out: AudioNode, drum: Drum, t: number, vel: number, click = false): boolean {
  const p = KIT[drum]
  if (!p) return false
  const L = p.layers.length
  const layer = Math.max(0, Math.min(L - 1, Math.floor(((vel - 0.3) / 0.7) * L)))
  const n = p.layers[layer].length
  const rkey = `${drum}-${layer}`
  const rr = (robin.get(rkey) ?? 0) % n
  robin.set(rkey, rr + 1)
  const buf = kitCache.get(kitFile(drum, layer, rr))
  if (!buf) return false
  const src = ctx.createBufferSource()
  src.buffer = buf
  // a touch of pitch variation keeps repeated hits from sounding machine-made
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.012
  const g = ctx.createGain()
  // layers are level-matched at build time: the layer sets the tone, velocity sets the loudness
  g.gain.value = ((click ? CLICK_GAIN[drum] : KIT_GAIN[drum]) ?? 0.8) * 0.87 * ((0.12 + 0.88 * Math.pow(vel, 1.6)) / (0.12 + 0.88 * Math.pow(0.8, 1.6)))
  src.connect(g).connect(out)
  src.start(t)
  // the hi-hat pedal closes an open hat (a metronome click is not the drummer's foot)
  if (click) return true
  if (drum === 'hatOpen') openHat = { g, ctx }
  else if ((drum === 'hat' || drum === 'hatFoot') && openHat && openHat.ctx === ctx) {
    openHat.g.gain.setTargetAtTime(0, t, 0.02)
    openHat = null
  }
  return true
}

function playSample(ctx: BaseAudioContext, out: AudioNode, inst: string, midi: number, t: number, dur: number, vel: number, plucks?: Map<number, number>) {
  const d = INSTRUMENTS[inst]
  if (!d) return
  const { base, rate } = samplePitch(inst, midi)
  let take = firstTake(inst, vel)
  const count = variants(inst, base, take)
  if (count > 1 && plucks) {
    const index = plucks.get(base) ?? 0
    plucks.set(base, (index + 1) % count)
    take += index
  }
  const buf = sampleCache.get(sampleId(inst, base, take))
  if (!buf) return
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.playbackRate.value = rate
  const g = ctx.createGain()
  const peak = 0.15 + vel * vel * 0.85
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(peak, t + 0.005)
  const end = t + dur
  let level = peak
  const loop = sampleLoops.get(buf)
  if (loop) {
    // a note held past the recording loops its steady middle, the gain carrying on its decay
    src.loop = true
    src.loopStart = loop.start
    src.loopEnd = loop.end
    const from = t + loop.start / rate
    if (loop.decay && end > from) {
      // strings and organ hold the level the recording ends on; an electric piano keeps dying away
      const until = inst === 'epiano' ? end : Math.min(end, from + (loop.end - loop.start) / rate)
      level = Math.max(0.0002, peak * Math.exp(-loop.decay * rate * (until - from)))
      g.gain.setValueAtTime(peak, from)
      g.gain.exponentialRampToValueAtTime(level, until)
    }
  }
  const release = inst === 'piano'
    ? (dur >= 0.45 ? 0.38 : 0.28)
    : inst === 'guitar' && dur >= 0.45 ? 0.28 : d.release
  g.gain.setValueAtTime(level, end)
  g.gain.exponentialRampToValueAtTime(0.0001, end + release)
  if (BRIGHTNESS[inst]) {
    // Single-layer instruments still need a darker tone on soft notes.
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = BRIGHTNESS[inst] * (0.25 + 0.75 * vel * vel)
    f.Q.value = 0.5
    src.connect(f).connect(g).connect(out)
  } else src.connect(g).connect(out)
  src.start(t)
  src.stop(end + release + 0.05)
}

const BRIGHTNESS: Record<string, number> = { epiano: 9000, vibes: 12000 }

/** a small warm room: short pre-delay, decorrelated stereo tail that loses its highs as it decays */
function makeImpulse(ctx: BaseAudioContext, seconds = 1.45): AudioBuffer {
  const rate = ctx.sampleRate
  const len = Math.floor(rate * seconds)
  const pre = Math.floor(rate * 0.012)
  const b = ctx.createBuffer(2, len, rate)
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch)
    let lp = 0
    for (let i = pre; i < len; i++) {
      const x = (i - pre) / (len - pre)
      // one-pole low-pass whose cutoff falls over time (air absorbs highs first)
      const a = 0.32 + 0.62 * x
      lp = lp * a + (Math.random() * 2 - 1) * (1 - a)
      d[i] = lp * Math.exp(-6.2 * x) * (1 + 1.5 * (1 - x))
    }
    // A few staggered wall reflections before the diffuse tail dies away.
    const ms = ch ? [14, 23, 36] : [12, 27, 33]
    ms.forEach((delay, i) => { d[Math.round(rate * delay / 1000)] += [24, -16, 10][i] })
  }
  return b
}

interface Graph {
  master: GainNode
  tracks: Record<Track, GainNode>
  clickGain: GainNode
  reverbSend: GainNode
  plucks: Map<number, number>
}

/** the click bus level for a count-in volume (the default 0.8 is unity) */
const clickLevel = (v: number) => v / 0.8

// A new DynamicsCompressorNode starts fully closed and opens over ~150 ms (measured in Chromium:
// -8 dB at once, -0.8 dB after 100 ms), which swallowed the first count-in click. Each output
// keeps one bus compressor, so it is settled by the time music reaches it.
const COMP_SETTLE = 0.25
const compressors = new WeakMap<AudioNode, { node: DynamicsCompressorNode; ready: number }>()
function busCompressor(ctx: BaseAudioContext, out: AudioNode = ctx.destination) {
  let c = compressors.get(out)
  if (!c) {
    const node = ctx.createDynamicsCompressor()
    node.threshold.value = -14
    node.ratio.value = 2.5
    node.attack.value = 0.01
    node.release.value = 0.2
    node.connect(out)
    c = { node, ready: ctx.currentTime + COMP_SETTLE }
    compressors.set(out, c)
  }
  return c
}

// Track bus scaling matched to real jazz trio balance (piano ~7 dB under bass, drums sitting warmly under piano)
const TRACK_GAIN: Record<Track, number> = { chords: 1.25, pad: 1, bass: 1.3, drums: 0.46 }

function buildGraph(ctx: BaseAudioContext, s: PlaySettings, out: AudioNode = ctx.destination): Graph {
  const master = ctx.createGain()
  master.gain.value = s.master
  master.connect(busCompressor(ctx, out).node)
  const reverb = ctx.createConvolver()
  reverb.buffer = makeImpulse(ctx)
  const reverbSend = ctx.createGain()
  reverbSend.gain.value = s.reverb
  reverbSend.connect(reverb).connect(master)
  // a little stereo placement, like a trio on a small stage
  const mk = (v: number, pan: number, send: number, filter?: BiquadFilterNode) => {
    const g = ctx.createGain()
    g.gain.value = v
    const tail: AudioNode = filter ? g.connect(filter) : g
    const p = ctx.createStereoPanner()
    p.pan.value = pan
    tail.connect(p).connect(master)
    const sg = ctx.createGain()
    sg.gain.value = send
    tail.connect(sg).connect(reverbSend)
    return g
  }
  // Gentle high-shelf tames bright overhead cymbal sizzle to match warm vintage jazz drum recordings
  const drumTone = ctx.createBiquadFilter()
  drumTone.type = 'highshelf'
  drumTone.frequency.value = 5500
  drumTone.gain.value = -4.5
  const tracks = {
    chords: mk(s.volumes.chords * TRACK_GAIN.chords, -0.2, 1),
    pad: mk(s.volumes.pad * TRACK_GAIN.pad, 0.25, 1.2),
    bass: mk(s.volumes.bass * TRACK_GAIN.bass, 0.05, 0.4),
    drums: mk(s.volumes.drums * TRACK_GAIN.drums, 0.1, 0.65, drumTone),
  }
  // clicks sit in the middle, mostly dry, with a little of the room so they sound like the drummer's sticks
  const clickGain = ctx.createGain()
  clickGain.gain.value = clickLevel(s.countInVolume)
  clickGain.connect(master)
  const clickSend = ctx.createGain()
  clickSend.gain.value = 0.3
  clickGain.connect(clickSend).connect(reverbSend)
  return { master, tracks, clickGain, reverbSend, plucks: new Map() }
}

function scheduleEvent(ctx: BaseAudioContext, g: Graph, e: Ev, offset: number) {
  const t = e.time + offset
  if (e.kind === 'note') playSample(ctx, g.tracks[e.track], e.inst, e.midi, t, e.dur, e.vel, g.plucks)
  else if (e.click) {
    if (!playKit(ctx, g.clickGain, e.drum, t, e.vel, true)) playDrum(ctx, g.clickGain, e.drum, t, e.vel)
  } else if (!playKit(ctx, g.tracks.drums, e.drum, t, e.vel)) playDrum(ctx, g.tracks.drums, e.drum, t, e.vel)
}

/** recorded drum pieces the performance uses, count-in and metronome clicks included */
function kitPieces(p: Performance): Set<Drum> {
  const set = new Set<Drum>()
  for (const e of p.events) if (e.kind === 'drum' && KIT[e.drum]) set.add(e.drum)
  return set
}

// ---------------- live player ----------------

export type PlayerListener = (v: Visual | null, playing: boolean, loading: boolean) => void

/** seconds of music scheduled at once while the page is hidden */
const HIDDEN_AHEAD = 90

export class Player {
  ctx: AudioContext | null = null
  /** the band's output, kept across songs so a recording can listen in (src/record) */
  bus: GainNode | null = null
  graph: Graph | null = null
  perf: Performance | null = null
  startTime = 0
  idx = 0
  timer: number | null = null
  raf: number | null = null
  vIdx = 0
  playing = false
  loading = false
  loaded = 0
  listeners = new Set<PlayerListener>()
  errorListeners = new Set<(msg: string) => void>()
  last: Visual | null = null
  song: Song | null = null
  settings: PlaySettings = DEFAULT_SETTINGS
  private token = 0
  private tempoOrigin = 0
  private onHide: (() => void) | null = null
  private scheduledNotes: Extract<Ev, { kind: 'note' }>[] = []

  ensureCtx(): AudioContext {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AC({ latencyHint: 'interactive' })
      this.bus = this.ctx.createGain()
      this.bus.connect(this.ctx.destination)
      const nav = navigator as Navigator & { audioSession?: { type: string } }
      if (nav.audioSession) nav.audioSession.type = 'playback'
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  subscribe(fn: PlayerListener) {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  onError(fn: (msg: string) => void) {
    this.errorListeners.add(fn)
    return () => {
      this.errorListeners.delete(fn)
    }
  }
  private emit() {
    for (const l of this.listeners) l(this.last, this.playing, this.loading)
  }

  async play(song: Song, s: PlaySettings, startAt = 0, firstPass = 0) {
    const loopChanged = this.settings.loop?.[0] !== s.loop?.[0] || this.settings.loop?.[1] !== s.loop?.[1]
    if (!this.playing || this.song?.id !== song.id || loopChanged) this.tempoOrigin = 0
    this.stop(false)
    const token = ++this.token
    const ctx = this.ensureCtx()
    busCompressor(ctx, this.bus ?? ctx.destination) // starts settling while the samples load
    // unlock iOS audio by playing a silent buffer synchronously within the gesture
    const silent = ctx.createBufferSource()
    silent.buffer = ctx.createBuffer(1, 1, 22050)
    silent.connect(ctx.destination)
    silent.start()
    this.song = song
    this.settings = s
    if (startAt === 0 && firstPass === 0) newKeySeed()
    const perf = buildPerformance(song, s, startAt, firstPass, this.tempoOrigin)
    this.loaded = 0
    this.loading = true
    this.playing = true
    this.emit()
    try {
      await loadSounds(ctx, perf, fraction => {
        if (token !== this.token || !this.loading || fraction - this.loaded < 0.04) return
        this.loaded = fraction
        this.emit()
      })
    } catch {
      if (token !== this.token) return
      this.stop()
      for (const l of this.errorListeners) l(navigator.onLine ? 'Could not load the instrument sounds' : 'Instrument sounds need a connection the first time')
      return
    }
    if (token !== this.token) return
    this.loading = false
    this.graph = buildGraph(ctx, this.settings, this.bus ?? ctx.destination)
    this.perf = perf
    // the bus compressor settles once per context, the first time something plays
    this.startTime = Math.max(ctx.currentTime + 0.1, busCompressor(ctx, this.bus ?? ctx.destination).ready - 0.05)
    this.idx = 0
    this.vIdx = 0
    this.tick()
    this.timer = window.setInterval(() => this.tick(), 25)
    // schedule ahead the moment the page goes to the background, before timers slow down
    this.onHide = () => this.tick()
    document.addEventListener('visibilitychange', this.onHide)
    const frame = () => {
      this.updateVisual()
      if (this.playing) this.raf = requestAnimationFrame(frame)
    }
    this.raf = requestAnimationFrame(frame)
    this.emit()
  }

  private tick() {
    if (!this.ctx || !this.perf || !this.graph) return
    const now = this.ctx.currentTime - this.startTime
    // a phone throttles timers in a background tab (a tick a second, or less), so a hidden page
    // schedules well ahead: the audio clock keeps playing it on time with no timer at all
    const horizon = now + (document.hidden ? HIDDEN_AHEAD : 0.2)
    for (let n = 0; n < 4 && this.perf.nextPass !== undefined && horizon > this.perf.end - 5; n++) this.extendLoop()
    const ev = this.perf.events
    this.scheduledNotes = this.scheduledNotes.filter((e) => e.time + e.dur > now)
    while (this.idx < ev.length && ev[this.idx].time < horizon) {
      const event = ev[this.idx++]
      if (event.time < now - 0.05) continue
      scheduleEvent(this.ctx, this.graph, event, this.startTime)
      if (event.kind === 'note' && (event.track === 'chords' || event.track === 'bass')) this.scheduledNotes.push(event)
    }
    if (now > this.perf.duration) this.stop()
  }

  /** append the next block of a loop, so it plays until stopped */
  private extendLoop() {
    const p = this.perf
    if (!p || p.nextPass === undefined || !this.song) return
    const next = buildPerformance(this.song, { ...this.settings, countIn: 'off' }, 0, p.nextPass, this.tempoOrigin)
    // every new event starts at or after p.end, so the arrays stay in time order
    const shift = p.end - 0.05
    for (const e of next.events) p.events.push({ ...e, time: e.time + shift })
    for (const v of next.visuals) p.visuals.push({ ...v, time: v.time + shift })
    p.end = next.end + shift
    p.duration = next.duration + shift
    p.nextPass = next.nextPass
  }

  private updateVisual() {
    if (!this.ctx || !this.perf) return
    const now = this.ctx.currentTime - this.startTime
    const vs = this.perf.visuals
    let changed = false
    while (this.vIdx < vs.length && vs[this.vIdx].time <= now) {
      this.last = vs[this.vIdx]
      this.vIdx++
      changed = true
    }
    if (changed) this.emit()
  }

  /** Active note events on the audio clock, excluding the release tails. */
  sounding(): { chords: number[]; bass: number | null } | null {
    if (!this.playing || !this.ctx || !this.perf) return null
    const now = this.ctx.currentTime - this.startTime
    const chords = new Set<number>()
    let bass: number | null = null
    for (const e of this.scheduledNotes) {
      if (e.time > now) break
      if (e.time + e.dur <= now || !this.settings.volumes[e.track] || !this.settings.master) continue
      if (e.track === 'chords') chords.add(e.midi)
      else bass = e.midi
    }
    return { chords: [...chords].sort((a, b) => a - b), bass }
  }

  upcomingSection(): string | null {
    if (!this.ctx || !this.perf || !this.last) return null
    const next = this.perf.visuals[this.vIdx]
    if (!next || next.beat !== 0 || next.measure < 0) return null
    const inSeconds = next.time - (this.ctx.currentTime - this.startTime)
    if (inSeconds <= 0 || inSeconds > 60 / this.last.tempo + 0.02) return null
    return this.perf.measures[next.measure]?.section ?? null
  }

  /** live mixer changes (no rebuild needed) */
  applyMix(s: PlaySettings) {
    this.settings = s
    if (!this.graph || !this.ctx) return
    const t = this.ctx.currentTime
    this.graph.master.gain.setTargetAtTime(s.master, t, 0.02)
    this.graph.reverbSend.gain.setTargetAtTime(s.reverb, t, 0.02)
    this.graph.clickGain.gain.setTargetAtTime(clickLevel(s.countInVolume), t, 0.02)
    for (const k of ['chords', 'pad', 'bass', 'drums'] as Track[]) {
      this.graph.tracks[k].gain.setTargetAtTime(s.volumes[k] * TRACK_GAIN[k], t, 0.02)
    }
  }

  /** restart from the current position with new settings */
  restart(song: Song, s: PlaySettings, patch: Partial<PlaySettings>) {
    if (!this.playing) return
    const last = this.last
    // A manual tempo becomes the new starting point, even many passes into a ramp.
    // Resume this bar so crossing a loop boundary cannot immediately add another step.
    const rebase = patch.tempo !== undefined && s.practiceTempo > 0
    if (rebase) this.tempoOrigin = last?.chorus ?? 0
    const keepBar = rebase || (patch.transpose !== undefined && s.practiceTranspose !== 0)
    const advance = keepBar ? 0 : 1
    if (s.loop && last?.loop && last.measure >= 0) {
      // keep the pass count (and so the practice tempo and key) where it was
      const lo = Math.min(s.loop[0], s.loop[1])
      void this.play(song, { ...s, countIn: 'off' }, last.measure - lo + advance, last.chorus)
      return
    }
    const pos = last && last.order >= 0 ? last.order + advance : 0
    void this.play(song, { ...s, countIn: 'off', intro: pos === 0 && !keepBar ? s.intro : false }, pos)
  }

  stop(emit = true) {
    this.token++
    if (this.timer) clearInterval(this.timer)
    if (this.onHide) document.removeEventListener('visibilitychange', this.onHide)
    this.onHide = null
    if (this.raf) cancelAnimationFrame(this.raf)
    this.timer = null
    this.raf = null
    if (this.graph && this.ctx) {
      const g = this.graph
      g.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03)
      setTimeout(() => g.master.disconnect(), 300)
    }
    this.graph = null
    this.perf = null
    this.scheduledNotes = []
    this.playing = false
    this.loading = false
    this.last = null
    if (emit) this.emit()
  }

  /** play a single chord (chord diagrams / editor preview) */
  async preview(notes: number[], inst = 'piano') {
    const ctx = this.ensureCtx()
    await loadNotes(ctx, notes.map(midi => ({ inst, midi, vel: 0.6 })))
    const out = ctx.createGain()
    out.gain.value = 0.7
    out.connect(ctx.destination)
    const t = ctx.currentTime + 0.02
    notes.forEach((n, i) => playSample(ctx, out, inst, n, t + i * 0.01, 1.2, 0.6))
  }
}

export const player = new Player()

// ---------------- export ----------------

/** the performance as a WAV file (no count-in; metronome clicks at the count-in volume, through the click bus) */
export async function renderWav(song: Song, s: PlaySettings, onProgress?: (p: number) => void): Promise<Blob> {
  const perf = buildPerformance(song, { ...s, countIn: 'off', loop: null, repeats: s.repeats || 3 })
  const rate = 44100
  // the music starts once the bus compressor has settled
  const lead = COMP_SETTLE - 0.05
  const ctx = new OfflineAudioContext(2, Math.ceil((perf.duration + lead) * rate), rate)
  await loadSounds(ctx, perf)
  const g = buildGraph(ctx, s)
  for (const e of perf.events) scheduleEvent(ctx, g, e, lead)
  onProgress?.(0.5)
  const buf = await ctx.startRendering()
  onProgress?.(1)
  return wavBlob(buf)
}

function wavBlob(buf: AudioBuffer): Blob {
  const ch = buf.numberOfChannels
  const len = buf.length * ch * 2 + 44
  const view = new DataView(new ArrayBuffer(len))
  let p = 0
  const w32 = (v: number) => {
    view.setUint32(p, v, true)
    p += 4
  }
  const w16 = (v: number) => {
    view.setUint16(p, v, true)
    p += 2
  }
  const str = (s: string) => {
    for (const c of s) view.setUint8(p++, c.charCodeAt(0))
  }
  str('RIFF')
  w32(len - 8)
  str('WAVE')
  str('fmt ')
  w32(16)
  w16(1)
  w16(ch)
  w32(buf.sampleRate)
  w32(buf.sampleRate * ch * 2)
  w16(ch * 2)
  w16(16)
  str('data')
  w32(buf.length * ch * 2)
  const data = Array.from({ length: ch }, (_, i) => buf.getChannelData(i))
  for (let i = 0; i < buf.length; i++)
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]))
      view.setInt16(p, v < 0 ? v * 0x8000 : v * 0x7fff, true)
      p += 2
    }
  return new Blob([view], { type: 'audio/wav' })
}

const GM_PROGRAM: Record<string, number> = { piano: 0, epiano: 4, guitar: 24, vibes: 11, organ: 16, strings: 48, bass: 32, ebass: 33 }
const GM_DRUM: Partial<Record<Drum, number>> = {
  kick: 36, snare: 38, ghost: 38, rim: 37, hat: 42, hatOpen: 46, hatFoot: 44, ride: 51, rideBell: 53, crash: 49,
  brush: 40, brushTap: 38, shaker: 70, clave: 75, cowbell: 56, congaLow: 64, congaHigh: 63, congaSlap: 62, bongo: 60,
  tom: 45, guiro: 73, tambourine: 54, click: 33, clickAccent: 34, sticks: 31,
}

export function renderMidi(song: Song, s: PlaySettings): Blob {
  const perf = buildPerformance(song, { ...s, countIn: 'off', loop: null, repeats: s.repeats || 3 })
  const tempo = effectiveTempo(song, s)
  const PPQ = 480
  const toTicks = (sec: number) => Math.round((sec * tempo * PPQ) / 60)
  const chanOf: Record<Track, number> = { chords: 0, pad: 1, bass: 2, drums: 9 }
  type Raw = { tick: number; data: number[] }
  const raws: Raw[] = []
  const progs = new Map<number, number>()
  for (const e of perf.events) {
    if (e.kind === 'note') {
      const level = s.volumes[e.track] * s.master
      if (level <= 0) continue
      const ch = chanOf[e.track]
      progs.set(ch, GM_PROGRAM[e.inst] ?? 0)
      const v = Math.max(1, Math.min(127, Math.round(e.vel * 110 * level)))
      raws.push({ tick: toTicks(e.time), data: [0x90 | ch, e.midi, v] })
      raws.push({ tick: toTicks(e.time + e.dur), data: [0x80 | ch, e.midi, 0] })
    } else {
      // metronome clicks follow the count-in volume (played live through the click bus gain)
      const level = (e.click ? clickLevel(s.countInVolume) : s.volumes.drums) * s.master
      if (level <= 0) continue
      const n = GM_DRUM[e.drum] ?? 76
      raws.push({ tick: toTicks(e.time), data: [0x99, n, Math.max(1, Math.min(127, Math.round(e.vel * 110 * level)))] })
      raws.push({ tick: toTicks(e.time) + 60, data: [0x89, n, 0] })
    }
  }
  raws.sort((a, b) => a.tick - b.tick || (a.data[0] & 0xf0) - (b.data[0] & 0xf0))
  const bytes: number[] = []
  const vlq = (n: number) => {
    const out = [n & 0x7f]
    while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80)
    bytes.push(...out)
  }
  const usPerQ = Math.round(60000000 / tempo)
  vlq(0)
  bytes.push(0xff, 0x51, 0x03, (usPerQ >> 16) & 0xff, (usPerQ >> 8) & 0xff, usPerQ & 0xff)
  for (const [ch, prog] of progs) {
    vlq(0)
    bytes.push(0xc0 | ch, prog)
  }
  let last = 0
  for (const r of raws) {
    vlq(Math.max(0, r.tick - last))
    last = Math.max(last, r.tick)
    bytes.push(...r.data)
  }
  vlq(0)
  bytes.push(0xff, 0x2f, 0x00)
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff]
  const trk = [0x4d, 0x54, 0x72, 0x6b, (bytes.length >>> 24) & 0xff, (bytes.length >> 16) & 0xff, (bytes.length >> 8) & 0xff, bytes.length & 0xff]
  return new Blob([new Uint8Array([...header, ...trk, ...bytes])], { type: 'audio/midi' })
}
