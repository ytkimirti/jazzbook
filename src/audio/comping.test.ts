import { describe, expect, test } from 'bun:test'
import { buildMeasures, parseMusic, resolvedChords } from '../lib/chart'
import { bassNote, type Chord } from '../lib/chords'
import type { Song } from '../lib/ireal'
import { buildPerformance, DEFAULT_SETTINGS, makeLoop } from './engine'
import { melodyCues } from './melody'
import { styleFor, type MeasureInput } from './styles'
import { swingPianist } from './swingPiano'
import { chordNotes, compChordNotes, corpusVoice, pianoVoices, voiceFor } from './voicing'

const lib = (await Bun.file(new URL('../../public/data/library.json', import.meta.url)).json()) as {
  songs: [string, string, string, string, number, string, string, number, number, string][]
}
const songs: Song[] = lib.songs.map((r) => ({ id: r[9], title: r[0], composer: r[1], style: r[2], key: r[3], transpose: r[4], music: r[5], groove: r[6], bpm: r[7], repeats: r[8] }))
const ch = (s: string): Chord => ({ root: /^[A-G][b#]?/.exec(s)![0], quality: s.replace(/^[A-G][b#]?/, '') }) as Chord
const pcs = (v: number[]) => v.map((n) => n % 12).sort((a, b) => a - b)

describe('voicings', () => {
  test('a ii-V-I gets the classic rootless voicings, alternating forms with smooth voice leading', () => {
    let prev: number[] | null = null
    const out = ['D-7', 'G7', 'C^7'].map((c) => (prev = voiceFor(ch(c), prev, 'jazz')))
    expect(pcs(out[0])).toEqual(pcs([5, 9, 0, 4])) // F A C E
    expect(pcs(out[1])).toEqual(pcs([11, 4, 5, 9])) // B E F A
    expect(pcs(out[2])).toEqual(pcs([4, 7, 11, 2])) // E G B D
    for (const v of out) {
      expect(v[0]).toBeGreaterThanOrEqual(48)
      expect(v[0]).toBeLessThanOrEqual(59)
    }
    // each voice moves a step or less
    for (let i = 1; i < out.length; i++) for (let k = 0; k < 4; k++) expect(Math.abs(out[i][k] - out[i - 1][k])).toBeLessThanOrEqual(2)
  })
  test('altered and half-diminished chords get their own colours', () => {
    expect(pcs(voiceFor(ch('G7alt'), null, 'jazz'))).toEqual(pcs([11, 3, 5, 10])) // B Eb F A#
    expect(pcs(voiceFor(ch('Bh7'), null, 'jazz'))).toEqual(pcs([2, 5, 9, 11])) // D F A B
  })
  test('pop styles play the chord with its root', () => {
    expect(pcs(voiceFor(ch('C'), null, 'pop'))).toEqual([0, 4, 7])
  })
})

describe('bass and comping across the library', () => {
  test('walking lines stay in range and land on the bass note when the chord changes on the downbeat', () => {
    let checked = 0
    // includes songs with breaks (N.C.): the bass comes back in on the root
    const breaks = songs.filter((s) => ['Boom Boom (1992)', 'The Intrepid Fox', 'Butterfly'].includes(s.title))
    for (const [song, style] of [...songs.slice(0, 150), ...breaks].flatMap((s) => ['Jazz-Medium Swing', ...(breaks.includes(s) ? ['Jazz-Waltz', 'Jazz-Swing Two/Four'] : [])].map((st) => [s, st] as const))) {
      const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 1, style })
      const measures = buildMeasures(parseMusic(song.music))
      const bass = perf.events.filter((e) => e.kind === 'note' && e.track === 'bass') as { time: number; midi: number }[]
      for (const e of bass) {
        expect(e.midi).toBeGreaterThanOrEqual(28)
        expect(e.midi).toBeLessThanOrEqual(52)
      }
      const starts = perf.visuals.filter((v) => v.beat === 0 && v.order >= 0)
      for (const v of starts) {
        const first = resolvedChords(measures, v.measure)[0]
        if (!first?.chord || first.beat !== 0 || first.chord.root === 'W') continue
        const note = bass.find((e) => Math.abs(e.time - v.time) < 0.01)
        if (!note) continue
        const want = (bassNote(first.chord) + ((v.transpose % 12) + 12)) % 12
        // a chord carrying on from the bar before may start on another chord tone
        const prevBar = starts[starts.indexOf(v) - 1]
        const pc = prevBar ? resolvedChords(measures, prevBar.measure).at(-1)?.chord : null
        if (pc && pc.root === first.chord.root && pc.quality === first.chord.quality) continue
        expect(note.midi % 12).toBe(want)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(1000)
  })
  test('every written chord is comped, once per hit, at any tempo', () => {
    for (const title of ['Satin Doll', 'For Minors Only', 'Sweet Lorraine', 'Giant Steps']) {
      const song = songs.find((s) => s.title === title)!
      for (const style of ['Jazz-Medium Swing', 'Jazz-Up Tempo Swing']) {
        // every chorus: the light head, the solos and the last head
        const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 4, style })
        const measures = buildMeasures(parseMusic(song.music))
        const comp = perf.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number; midi: number; dur: number }[]
        // no note struck twice at once
        for (let i = 1; i < comp.length; i++) for (let j = i - 1; j >= 0 && comp[i].time - comp[j].time < 0.05; j--) expect(comp[j].midi).not.toBe(comp[i].midi)
        const starts = perf.visuals.filter((v) => v.beat === 0 && v.order >= 0)
        for (const v of starts) {
          const spb = 60 / v.tempo
          for (const c of resolvedChords(measures, v.measure)) {
            if (!c.chord || c.beat === 0) continue // the downbeat may ring on from a push
            const at = v.time + c.beat * spb
            // struck from just before the chord (a push) until it ends, or still ringing from a push
            const hit = comp.some((e) => e.time >= at - 0.52 * spb && e.time < at + c.beats * spb)
            expect(hit).toBe(true)
          }
        }
      }
    }
  })
  test('a slash chord with no named chord walks its written bass note', () => {
    const song = songs.find((s) => s.title === 'For Minors Only')!
    const measures = buildMeasures(parseMusic(song.music))
    for (const style of ['Jazz-Medium Swing', 'Jazz-Waltz', 'Jazz-Swing Two/Four']) {
      const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 1, style })
      const bass = perf.events.filter((e) => e.kind === 'note' && e.track === 'bass') as { time: number; midi: number }[]
      let n = 0
      for (const v of perf.visuals.filter((v) => v.beat === 0 && v.order >= 0)) {
        for (const c of resolvedChords(measures, v.measure)) {
          if (c.chord?.root !== 'W' || !c.chord.bass) continue
          const at = v.time + c.beat * (60 / v.tempo)
          const note = bass.find((e) => Math.abs(e.time - at) < 0.01)
          expect(note && note.midi % 12).toBe(bassNote(c.chord) % 12)
          n++
        }
      }
      expect(n).toBeGreaterThan(1)
    }
  })
  test('long bars stay quick to build (a loop block is built while playing)', () => {
    const song = songs.find((s) => s.title === 'Forty Days And Forty Nights')!
    const t = performance.now()
    buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', barLength: 2, style: 'Jazz-Medium Swing' })
    expect(performance.now() - t).toBeLessThan(400)
  })
  test('every chord in a swing bar is comped', () => {
    const song = songs.find((s) => s.title === 'Satin Doll')!
    const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 1 })
    const chords = perf.events.filter((e) => e.kind === 'note' && e.track === 'chords')
    expect(chords.length).toBeGreaterThan(100)
  })
  test('the piano marks each new change even when the bass is muted', () => {
    const song = songs.find((s) => s.title === 'Autumn Leaves')!
    const settings = { ...DEFAULT_SETTINGS, countIn: 'off' as const, tempo: 120, repeats: 4 }
    const perf = buildPerformance(song, { ...settings, instruments: { ...settings.instruments, bass: 'off' } })
    const bars = perf.visuals.filter((v) => v.beat === 0 && v.order >= 0)
    const [f7, next] = bars.slice(1, 3)
    expect(perf.events.some((e) => e.kind === 'note' && e.track === 'chords'
      && e.time >= f7.time - .24 && e.time < next.time - .24)).toBe(true)
  })
  test('swing keeps closely spaced written changes in short bars', () => {
    for (const [title, guideTone] of [['All Alone', 4], ['A Blossom Fell', 10]] as const) {
      const song = songs.find((s) => s.title === title)!
      const perf = buildPerformance(song, {
        ...DEFAULT_SETTINGS, countIn: 'off', style: 'Jazz-Medium Swing', tempo: 120,
        barLength: .5, repeats: 1, arrange: false,
      })
      const last = perf.visuals.findLast((v) => v.beat === 0)!
      const start = last.time + .5
      expect(perf.events.some((e) => e.kind === 'note' && e.track === 'chords'
        && e.time >= start - .22 && e.time < start + .20 && e.midi % 12 === guideTone)).toBe(true)
    }
  })
})

describe('band arrangement', () => {
  const song = songs.find((s) => s.title === 'Autumn Leaves')!
  const notes = (perf: ReturnType<typeof buildPerformance>, track: string) => perf.events.filter((e) => e.kind === 'note' && e.track === track) as { time: number; midi: number; dur: number }[]
  test('the tune ends on the tonic, held after the last bar', () => {
    const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 3 })
    const lastBar = perf.visuals.at(-1)!
    const barEnd = lastBar.time + 60 / lastBar.tempo
    const fin = notes(perf, 'bass').filter((e) => e.time >= barEnd - 0.01)
    expect(fin.length).toBe(1)
    expect(fin[0].midi % 12).toBe(7) // G minor
    expect(perf.duration).toBeGreaterThan(barEnd + 1.5)
    // without the arrangement it stops after the last bar
    const plain = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 3, arrange: false })
    expect(notes(plain, 'bass').every((e) => e.time < barEnd - 0.01)).toBe(true)
  })
  test('the head is lighter than the solos', () => {
    const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 4 })
    const byChorus = (c: number) => {
      const vs = perf.visuals.filter((v) => v.chorus === c && v.order >= 0)
      const [a, b] = [vs[0].time, vs.at(-1)!.time]
      const comp = notes(perf, 'chords').filter((e) => e.time >= a && e.time <= b)
      const beats = vs.filter((v) => v.beat === 0).length * 4
      return { beats, vel: comp.reduce((x, e) => x + (e as unknown as { vel: number }).vel, 0) / comp.length, bass: notes(perf, 'bass').filter((e) => e.time >= a && e.time <= b).length }
    }
    const head = byChorus(0)
    const solo = byChorus(2)
    // the bass walks quarter notes in the head too
    expect(head.bass).toBeGreaterThanOrEqual(head.beats - 4)
    expect(head.vel).toBeLessThan(solo.vel)
  })
  test('half bars comp with real figures: off the beat, not just on each change', () => {
    let off = 0, all = 0
    for (const repeats of [2, 3, 4]) {
      const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats, barLength: .5, arrange: false })
      const spb = 60 / perf.visuals[0].tempo
      const starts = perf.visuals.filter((v) => v.order >= 0).map((v) => v.time)
      const comp = notes(perf, 'chords')
      off += comp.filter((e) => {
        const beat = (e.time - starts[0]) / spb
        return Math.abs(beat - Math.round(beat)) > .2
      }).length
      all += comp.length
    }
    expect(off / all).toBeGreaterThan(.25)
  })
  test('comping density and a head in two follow the settings', () => {
    const hits = (comping: 'sparse' | 'normal' | 'busy') => [3, 4, 5].reduce((n, repeats) =>
      n + notes(buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats, comping }), 'chords').length, 0)
    expect(hits('sparse')).toBeLessThan(hits('normal') * .8)
    expect(hits('busy')).toBeGreaterThan(hits('normal') * 1.2)
    const bass = (twoFeel: boolean) => {
      const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 3, twoFeel })
      const end = perf.visuals.find((v) => v.chorus === 1)!.time
      return notes(perf, 'bass').filter((e) => e.time < end - .05).length
    }
    expect(bass(true)).toBeLessThan(bass(false) * .8)
  })
  test('an intro plays the last four bars in, and trading fours leaves the drums alone', () => {
    const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 4, intro: true, trade4: true })
    const intro = perf.visuals.filter((v) => v.intro && v.beat === 0)
    expect(intro.length).toBe(4)
    const trade = perf.visuals.filter((v) => v.trade)
    expect(trade.length).toBeGreaterThan(30)
    for (const v of trade) {
      const at = notes(perf, 'bass').concat(notes(perf, 'chords')).filter((e) => e.time >= v.time + 0.05 && e.time < v.time + 60 / v.tempo - 0.05)
      expect(at.length).toBe(0)
    }
    // every chorus between the heads trades: 4 choruses, the two in the middle
    expect([...new Set(trade.map((v) => v.chorus))]).toEqual([1, 2])
  })
  test('trading fours: the default three choruses trade the middle one, and the fours run on across a blues', () => {
    const bars = (perf: ReturnType<typeof buildPerformance>) => perf.visuals.filter((v) => v.beat === 0 && !v.intro && v.order >= 0)
    const three = bars(buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true }))
    expect([...new Set(three.filter((v) => v.trade).map((v) => v.chorus))]).toEqual([1])
    // the heads never trade, so one or two choruses have nothing to trade
    for (const repeats of [1, 2]) expect(buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true, repeats }).visuals.some((v) => v.trade)).toBe(false)
    const blues = songs.find((x) => x.title === 'Blue Monk')!
    const b = bars(buildPerformance(blues, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true, repeats: 4 }))
    const traded = b.filter((v) => v.chorus === 1 || v.chorus === 2)
    expect(traded.length).toBe(24)
    // you 4, drums 4, you 4 | drums 4, you 4, drums 4
    expect(traded.map((v) => (v.trade ? 'd' : 'y')).join('')).toBe('yyyyddddyyyyddddyyyydddd')
    // until stopped: every chorus after the head trades
    const endless = bars(buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true, repeats: 0 }))
    expect(endless.some((v) => v.chorus === 0 && v.trade)).toBe(false)
    const later = [...new Set(endless.map((v) => v.chorus))].filter((c) => c > 0)
    expect(later.length).toBeGreaterThan(0)
    for (const c of later) expect(endless.some((v) => v.chorus === c && v.trade)).toBe(true)
    // and the next block keeps trading
    const next = bars(buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true, repeats: 0 }, 0, Math.max(...later) + 1))
    expect(next.some((v) => v.trade)).toBe(true)
    // off: nothing trades
    expect(buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 4 }).visuals.some((v) => v.trade)).toBe(false)
  })
  test("trading fours: every drummer's four opens with its crash, also when a chorus is not a multiple of four bars", () => {
    const foggy = songs.find((x) => x.title === 'A Foggy Day')!
    // A Child Is Born's trading stops partway through a drum four
    const child = songs.find((x) => x.title === 'A Child Is Born')!
    for (const perf of [
      buildPerformance(foggy, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true, repeats: 4 }),
      buildPerformance(foggy, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true, repeats: 0 }),
      buildPerformance(child, { ...DEFAULT_SETTINGS, countIn: 'off', trade4: true }),
    ]) {
      const bars = perf.visuals.filter((v) => v.beat === 0 && v.order >= 0 && !v.intro)
      const crashAt = (v: (typeof bars)[number]) => perf.events.some((e) => e.kind === 'drum' && e.drum === 'crash' && Math.abs(e.time - v.time) < 0.05)
      const opens = bars.filter((v, i) => v.trade && !bars[i - 1]?.trade && bars[i + 1]?.trade)
      expect(opens.length).toBeGreaterThan(3)
      for (const v of opens) expect(crashAt(v)).toBe(true)
      // and no other bar of a four does
      for (const v of bars.filter((v, i) => v.trade && bars[i - 1]?.trade)) expect(crashAt(v)).toBe(false)
      // every four, also one cut short by the last head, ends on a tom fill
      const ends = bars.filter((v, i) => v.trade && bars[i + 1] && !bars[i + 1].trade)
      expect(ends.length).toBeGreaterThan(0)
      for (const v of ends) {
        const bar = 4 * (60 / v.tempo)
        expect(perf.events.some((e) => e.kind === 'drum' && e.drum === 'tom' && e.time > v.time + bar / 2 && e.time < v.time + bar)).toBe(true)
      }
    }
  })
  test('the metronome can click on 2 and 4 only', () => {
    const clicks = (clickBackbeat: boolean) => {
      const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 1, metronome: true, clickBackbeat })
      const bar = perf.visuals.filter((v) => v.beat === 0 && v.order >= 0)[1]
      const spb = 60 / bar.tempo
      return perf.events.filter((e) => e.kind === 'drum' && e.click && e.time >= bar.time - 0.01 && e.time < bar.time + 4 * spb - 0.01).map((e) => Math.round((e.time - bar.time) / spb))
    }
    expect(clicks(false)).toEqual([0, 1, 2, 3])
    expect(clicks(true)).toEqual([1, 3])
    // 12/8: the second and fourth dotted-quarter pulse
    const blues = songs.find((x) => x.title === 'Señor Blues')!
    const perf = buildPerformance(blues, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 1, metronome: true, clickBackbeat: true })
    const bar = perf.visuals.filter((v) => v.beat === 0 && v.order >= 0)[1]
    const spb = 60 / bar.tempo
    const at = perf.events.filter((e) => e.kind === 'drum' && e.click && e.time >= bar.time - 0.01 && e.time < bar.time + 6 * spb - 0.01).map((e) => (e.time - bar.time) / spb)
    expect(at.map((t) => Math.round(t * 2) / 2)).toEqual([1.5, 4.5])
  })
  test('until stopped: blocks keep the play order and every chord of the form', () => {
    const s = { ...DEFAULT_SETTINGS, countIn: 'off' as const, repeats: 0 }
    const a = buildPerformance(song, s)
    expect(a.nextPass).toBeGreaterThan(1)
    const b = buildPerformance(song, s, 0, a.nextPass)
    const firstB = b.visuals.find((v) => v.order >= 0)!
    const lastA = a.visuals.at(-1)!
    expect(firstB.order).toBe(lastA.order + 1)
    expect(firstB.chorus).toBe(lastA.chorus + 1)
    // resuming at a play-order position lands on that bar
    const r = buildPerformance(song, s, lastA.order)
    expect(r.visuals.find((v) => v.order >= 0)!.measure).toBe(lastA.measure)
  })
})

describe('swing piano phrases', () => {
  const song = songs.find(s => s.title === 'Autumn Leaves')!
  const settings = { ...DEFAULT_SETTINGS, countIn: 'off' as const, tempo: 172, repeats: 3 }

  test('with bass off, moving a higher note inside still leaves the low shell open', () => {
    const voices = pianoVoices(ch('Bsus'), null, [36, 84], false, true)
    const low = voices.filter(v => v.notes[0] === 47)
    expect(low.length).toBeGreaterThan(0)
    for (const { notes } of low) expect(notes[1] - notes[0]).toBeGreaterThanOrEqual(6)
  })

  test('the melody moves over a static minor eleventh without losing the harmony', () => {
    const tune = songs.find(s => s.title === 'So What')!
    for (const transpose of [0, 3, -5]) {
      const { events } = buildPerformance(tune, { ...settings, style: 'Jazz-Medium Swing', transpose })
      const hits: number[][] = []
      let last = -1
      for (const e of events) {
        if (e.kind !== 'note' || e.track !== 'chords' || e.time >= 8 * 4 * 60 / settings.tempo) continue
        if (e.time - last > .05) hits.push([])
        hits.at(-1)!.push(e.midi - transpose)
        last = e.time
      }
      const melody = hits.map(notes => Math.max(...notes))
      expect(new Set(melody).size).toBeGreaterThanOrEqual(3)
      for (const notes of hits) {
        // Dm11: F, C, E and G stay audible, even as the top changes.
        expect(pcs(notes)).toEqual(expect.arrayContaining([5, 0, 4, 7]))
      }
    }
  })

  test('a split swing bar can answer the bass on the offbeat without adding a stroke', () => {
    const style = styleFor('Jazz-Medium Swing', '')
    const bar: MeasureInput = {
      chords: [{ beat: 0, beats: 2, chord: ch('D-7') }, { beat: 2, beats: 2, chord: ch('G7') }],
      beats: 4, next: ch('C^7'), barInPhrase: 0, first: true, lastOfChorus: false,
      rich: false, density: 0, bass: true, pad: false, role: 'head',
    }
    // The opening figure calls for the & of three.
    const play = (m: MeasureInput) => swingPianist(style, () => .1)([m], 120, 2 / 3)
    const hits = play(bar)
    expect(hits).toHaveLength(3)
    expect(hits[0].t).toBeLessThan(.05)
    expect(hits[2].t).toBeCloseTo(2 + 2 / 3, 1)
    expect(hits[2].d).toBeGreaterThan(.7)
    expect(hits[2].t + hits[2].d).toBeLessThan(4)
    expect(pcs(hits[2].notes)).toEqual(expect.arrayContaining([11, 5]))
    expect(play({ ...bar, bass: false })[2].t).toBeCloseTo(2, 1)
    expect(play({ ...bar, sectionEnd: true })[2].t).toBeCloseTo(2, 1)
  })

  test('the head leaves space through the turnaround and gives pickups a lighter touch', () => {
    const perf = buildPerformance(song, settings)
    const bar = 4 * 60 / settings.tempo
    const hits: { time: number; dur: number; vel: number }[] = []
    for (const e of perf.events) {
      if (e.kind !== 'note' || e.track !== 'chords' || e.time >= 32 * bar) continue
      if (hits.length && e.time - hits.at(-1)!.time < .04) continue
      hits.push(e)
    }
    for (const [i, h] of hits.entries()) {
      expect(h.dur).toBeGreaterThan(.12)
      if (i) {
        expect(h.time - hits[i - 1].time).toBeGreaterThan(.2)
        expect(h.time).toBeGreaterThan(hits[i - 1].time + hits[i - 1].dur)
      }
    }
    const mean = (hs: typeof hits) => hs.reduce((sum, h) => sum + h.vel, 0) / hs.length
    expect(mean(hits.filter(h => h.dur < .22))).toBeLessThan(mean(hits.filter(h => h.dur > .45)))
    for (let b = 26; b < 32; b++) {
      const count = hits.filter(h => h.time >= b * bar && h.time < (b + 1) * bar).length
      expect(count).toBeLessThanOrEqual(3)
    }
  })

  for (const [style, title, tempo] of [
    ['Jazz-Medium Swing', 'Autumn Leaves', 120],
    ['Jazz-Medium Up Swing', 'There Will Never Be Another You', 175],
    ['Jazz-Up Tempo Swing', 'Cherokee', 250],
    ['Jazz-Slow Swing', 'Body And Soul', 82],
    ['Jazz-Swing Two/Four', 'All Of Me', 120],
    ['Jazz-Ballad Swing', 'Misty', 65],
    ['Jazz-Waltz', 'Someday My Prince Will Come', 150],
    ['Latin-Brazil: Bossa Electric', 'Blue Bossa', 130],
  ] as const) {
    test(`${style} responds to comping density without moving bass or drums`, () => {
      const tune = songs.find(s => s.title === title)!
      const parts = (['sparse', 'normal', 'busy'] as const).map(comping => {
        const { events } = buildPerformance(tune, { ...settings, style, tempo, comping })
        const keys = events.filter(e => e.kind === 'note' && e.track === 'chords')
        const hits = keys.filter((e, i) => !i || e.time - keys[i - 1].time > .05)
        const backing = events.filter(e => e.kind === 'drum' || e.track === 'bass')
        return { hits, backing }
      })
      const [sparse, normal, busy] = parts
      expect(sparse.backing, style).toEqual(normal.backing)
      expect(busy.backing, style).toEqual(normal.backing)
      expect(sparse.hits.length, style).toBeLessThan(normal.hits.length)
      expect(normal.hits.length, style).toBeLessThan(busy.hits.length)
      for (const h of normal.hits) {
        if (h.kind !== 'note') continue
        if (style === 'Jazz-Up Tempo Swing') expect(h.dur).toBeGreaterThan(.14)
        if (style === 'Latin-Brazil: Bossa Electric') {
          expect(h.inst).toBe('epiano')
          // Straight eighths, including when a chord arrives early.
          const eighth = (h.time - .05) * tempo / 30
          expect(Math.abs(eighth - Math.round(eighth))).toBeLessThan(.2)
        }
      }
    })
  }

  test('a waltz can answer a two-beat chord without losing the change on three', () => {
    const tune = songs.find(s => s.title === '502 Blues')!
    const counts = (['sparse', 'normal', 'busy'] as const).map(comping => {
      const { events } = buildPerformance(tune, { ...settings, style: 'Jazz-Waltz', tempo: 150, loop: [11, 11], comping })
      const keys = events.filter(e => e.kind === 'note' && e.track === 'chords')
      const beats = keys.filter((e, i) => !i || e.time - keys[i - 1].time > .05).map(e => Math.round((e.time - .05) * 2.5) % 3)
      return [0, 1, 2].map(beat => beats.filter(b => b === beat).length)
    })
    for (const [first, , third] of counts) expect(third).toEqual(first)
    expect(counts[0][1]).toBe(0)
    expect(counts[1][1]).toBeGreaterThan(0)
    expect(counts[2][1]).toBeGreaterThan(counts[1][1])
  })

  test('density still changes the rhythm when every bar has two chords', () => {
    const chain = songs.find(s => s.title === 'II-V Chain')!
    const hits = (repeats: number, comping: 'normal' | 'sparse' | 'busy') => {
      const { events } = buildPerformance(chain, { ...settings, repeats, comping })
      const piano = events.filter(e => e.kind === 'note' && e.track === 'chords')
      return piano.filter((e, i) => !i || e.time - piano[i - 1].time > .05).length
    }
    for (const repeats of [2, 3]) {
      const normal = hits(repeats, 'normal')
      expect(hits(repeats, 'sparse')).toBeLessThan(normal)
      expect(hits(repeats, 'busy')).toBeGreaterThan(normal)
    }
  })

  test('a two-beat chord followed by two single beats leaves no room for an extra head hit', () => {
    const cute = songs.find(s => s.title === 'Cute')!
    const { events } = buildPerformance(cute, settings)
    const first = events.filter(e => e.kind === 'note' && e.track === 'chords' && e.time < 4 * 60 / settings.tempo)
    expect(first.filter((e, i) => !i || e.time - first[i - 1].time > .05)).toHaveLength(3)
  })
})

describe('long notes comping', () => {
  /** each chord struck once when it changes (or the band comes back in), held until the next change */
  const check = (song: Song, s: Partial<typeof DEFAULT_SETTINGS>, track = 'chords', startAt = 0, firstPass = 0) => {
    const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', ...s, comping: 'long' }, startAt, firstPass)
    const measures = buildMeasures(parseMusic(song.music))
    const bars = perf.visuals.filter((v) => v.beat === 0 && (v.order >= 0 || v.intro))
    const barLength = s.barLength ?? 1
    // the expected attacks, each with the time it is held until
    const want: { time: number; until: number; spb: number }[] = []
    const keyOf = (c: Chord | null) => (c ? `${c.root}${c.quality}/${c.bass ?? ''}` : '')
    let key = ''
    let group: string | null = null
    const stop = (t: number) => {
      const last = want.at(-1)
      if (last && last.until < 0) last.until = t
    }
    for (const v of bars) {
      const spb = 60 / v.tempo
      const g = v.intro ? 'intro' : String(v.chorus)
      const chords = resolvedChords(measures, v.measure)
      if (v.trade) {
        // the piano drops out for the drummer's four
        stop(v.time)
        group = null
        if (chords.length) key = keyOf(chords.at(-1)!.chord)
        continue
      }
      if (g !== group) {
        // a new chorus (or the band coming back after the drums) strikes the chord sounding at its start
        stop(v.time)
        group = g
        if (key && (!chords.length || chords[0].beat > 0)) want.push({ time: v.time, until: -1, spb })
        else key = ''
      }
      for (const c of chords) {
        const k = keyOf(c.chord)
        if (k === key) continue
        const t = v.time + c.beat * barLength * spb
        stop(t)
        key = k
        if (k) want.push({ time: t, until: -1, spb })
      }
    }
    const lastBar = bars.at(-1)!
    const end = lastBar.time + measures[lastBar.measure].beats * barLength * 60 / lastBar.tempo
    stop(end)
    // rolled chords (a guitar strums) count as one attack
    const hits: { time: number; dur: number }[] = []
    for (const e of perf.events.filter((e) => e.kind === 'note' && e.track === track && e.time < end - 0.01) as { time: number; dur: number }[]) {
      const h = hits.at(-1)
      if (h && e.time - h.time < 0.1) h.dur = Math.max(h.dur, e.time - h.time + e.dur)
      else hits.push({ time: e.time, dur: e.dur })
    }
    expect(hits.length).toBe(want.length)
    for (const [i, w] of want.entries()) {
      expect(hits[i].time).toBeCloseTo(w.time, 3)
      expect(Math.abs(hits[i].time + hits[i].dur - w.until)).toBeLessThan(0.1 * w.spb)
    }
    return hits.length
  }
  const autumn = songs.find((s) => s.title === 'Autumn Leaves')!
  const styles = ['Jazz-Medium Swing', 'Jazz-Up Tempo Swing', 'Jazz-Ballad Swing', 'Jazz-Ballad Even', 'Jazz-Waltz', 'Jazz-Bossa Nova', 'Jazz-Latin', 'Jazz-Afro 12/8', 'Jazz-Gypsy Jazz', 'Pop-Rock', 'Pop-Funk', 'Latin-Argentina: Tango']
  test('every style strikes each change once and holds it, at every bar length', () => {
    for (const title of ['Autumn Leaves', 'Satin Doll', 'Someday My Prince Will Come', 'Blue Bossa', 'Giant Steps']) {
      const song = songs.find((s) => s.title === title)!
      for (const style of styles) for (const barLength of [0.5, 1, 2] as const) expect(check(song, { style, barLength, repeats: 2 })).toBeGreaterThan(5)
    }
  })
  test('the pad holds the same long notes', () => {
    check(autumn, { style: 'Jazz-Ballad Even', repeats: 2 }, 'pad')
    check(autumn, { style: 'Pop-Soul', barLength: 0.5, repeats: 2 }, 'pad')
  })
  test('with an intro, trading fours, a loop and until stopped', () => {
    for (const barLength of [0.5, 1] as const) {
      check(autumn, { barLength, repeats: 4, intro: true, trade4: true })
      check(autumn, { barLength, loop: [4, 9] })
      const forever = buildPerformance(autumn, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 0, comping: 'long', barLength })
      check(autumn, { barLength, repeats: 0 })
      check(autumn, { barLength, repeats: 0, trade4: true }, 'chords', 0, forever.nextPass)
    }
  })
  test('a held strings, organ or electric piano note loops its recording seamlessly, carrying on its decay', () => {
    const rate = 16000
    const f0 = 440 * 2 ** ((48 - 69) / 12)
    for (const k of [0, 0.5]) {
      const n = Math.round(3.16 * rate)
      const orig = Float32Array.from({ length: n }, (_, i) => Math.exp(-k * i / rate) * (Math.sin(2 * Math.PI * f0 * i / rate) + 0.5 * Math.sin(4 * Math.PI * f0 * i / rate + 1) + 0.3 * Math.sin(6 * Math.PI * f0 * i / rate + 2) + 0.4 * Math.sin(2 * Math.PI * f0 * 1.013 * i / rate)))
      const x = orig.slice()
      const loop = makeLoop([x], rate, 48)!
      expect(loop.decay).toBeCloseTo(k, 1)
      const a = Math.round(loop.start * rate)
      const b = Math.round(loop.end * rate)
      // what the player sounds over 12 s: the loop wraps, the gain carries the decay on from the loop start
      const play = (i: number) => {
        const p = i < b ? i : a + ((i - a) % (b - a))
        return x[p] * (i > a ? Math.exp(-loop.decay * (i - a) / rate) : 1)
      }
      // up to the crossfade it is the recording, untouched
      for (let i = 0; i < b - 0.25 * rate; i += 7) expect(Math.abs(play(i) - orig[i])).toBeLessThan(1e-3)
      // the level follows the decay all the way, with no gap or click at the seams
      const peakStep = Math.max(...orig.slice(1, rate).map((v, i) => Math.abs(v - orig[i])))
      for (let i = 1; i < 12 * rate; i++) expect(Math.abs(play(i) - play(i - 1))).toBeLessThan(peakStep * 1.05 + 1e-6)
      for (let w = 0; w < 12 * rate; w += 0.05 * rate) {
        let e = 0
        for (let i = w; i < w + 0.05 * rate; i++) e += play(i) ** 2
        // (an ensemble's slightly detuned voice beats, so the level swings by up to 6 dB)
        const want = Math.exp(-k * (w + 0.025 * rate) / rate) * Math.sqrt((1 + 0.25 + 0.09 + 0.16) / 2)
        expect(Math.abs(20 * Math.log10(Math.sqrt(e / (0.05 * rate)) / want))).toBeLessThan(6)
      }
    }
  })
  test('the final chord still rings after the last bar', () => {
    const perf = buildPerformance(autumn, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 1, comping: 'long' })
    const lastBar = perf.visuals.at(-1)!
    const barEnd = lastBar.time + 60 / lastBar.tempo
    expect(perf.events.some((e) => e.kind === 'note' && e.track === 'chords' && Math.abs(e.time - barEnd) < 0.01 && e.dur > 1)).toBe(true)
  })
})

describe('voicings from the recorded pianist', () => {
  // every chord quality the library writes, on every root
  const qualities = new Set<string>()
  for (const s of songs) for (const m of s.music.matchAll(/[A-G][b#]?((?:sus|alt|add|[+\-^\dhob#])*)/g)) qualities.add(m[1])
  const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
  let seed = 11
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  test('sound every written note, never one the symbol rules out, and sit above the bass', () => {
    let voiced = 0
    for (const q of qualities) {
      const { allowed, required, anyOf } = compChordNotes(q)
      for (const [r, root] of ROOTS.entries()) for (const rich of [false, true]) for (let i = 0; i < 6; i++) {
        const v = corpusVoice(ch(root + q), null, 67, false, random, rich)
        if (!v) continue
        voiced++
        const rel = new Set(v.map((n) => (n - r + 120) % 12))
        const where = `${root}${q} ${v.join(' ')}`
        expect([...rel].filter((x) => !allowed.has(x)), where).toEqual([])
        expect(required.filter((x) => !rel.has(x)), where).toEqual([])
        if (anyOf.length) expect(anyOf.some((x) => rel.has(x)), where).toBe(true)
        expect(v[0], where).toBeGreaterThanOrEqual(40)
        // acoustic low-interval limits: wide open shells below C3, no close clusters below F3
        if (v[0] < 45) expect(v[1] - v[0], where).toBeGreaterThanOrEqual(7)
        else if (v[0] < 48) expect(v[1] - v[0], where).toBeGreaterThanOrEqual(6)
        else if (v[0] < 53) expect(v[1] - v[0], where).toBeGreaterThan(3)
        if (rich) expect(v.length, where).toBeGreaterThanOrEqual(4)
        expect(rel.size, where).toBeGreaterThanOrEqual(2)
      }
    }
    expect(voiced).toBeGreaterThan(1000)
  })
  test('the symbol decides the notes', () => {
    const has = (q: string, x: number) => chordNotes(q).allowed.has(x)
    // C11 keeps its 11th and C9#5 its natural ninth
    expect(chordNotes('11').required).toEqual(expect.arrayContaining([5]))
    expect(chordNotes('9#5').required).toEqual(expect.arrayContaining([2, 8]))
    expect(has('9#5', 1) || has('9#5', 3) || has('9#5', 7) || has('9#5', 9)).toBe(false)
    // 13b9 keeps its 13th and never takes a b13 or a natural ninth
    expect(chordNotes('13b9').required).toEqual(expect.arrayContaining([1, 9]))
    expect(has('13b9', 8) || has('13b9', 2)).toBe(false)
    // a minor sixth chord never takes a flat seventh; a minor-major one must have its major seventh
    expect(has('-6', 10)).toBe(false)
    expect(chordNotes('-^7').required).toContain(11)
    expect(chordNotes('alt').anyOf.length).toBeGreaterThan(1)
    // over a slash bass, no added note a half step from it: C/Bb takes no major 7th, C-/Ab no natural 6th
    expect(chordNotes('', 10).allowed.has(11)).toBe(false)
    expect(chordNotes('-', 8).allowed.has(9)).toBe(false)
    // plain maj7 does not add #11 unasked
    expect(chordNotes('^7').allowed.has(6)).toBe(false)
  })
  test('plain chords keep their defining identity, low shells stay on chord/slash bass, and vibes stays in range', () => {
    const pick = (c: Chord, next: Chord | null = null, range?: [number, number]) => corpusVoice(c, null, 59, false, random, false, next, range)
    for (let i = 0; i < 300; i++) {
      const h = pick(ch('Bh7'), ch('E7'))!
      const hp = new Set(h.map((x) => (x - 11 + 120) % 12))
      if (h.length >= 3) expect(hp.has(6)).toBe(true)
      const m = pick(ch('D-7'), ch('G7'))!
      const mp = new Set(m.map((x) => (x - 2 + 120) % 12))
      if (m.length >= 3) expect(mp.has(3)).toBe(true)
      expect(mp.has(10)).toBe(true)
      const mj = pick(ch('C^7'))!
      const mjp = new Set(mj.map((x) => x % 12))
      expect(mjp.has(4) || mjp.has(11)).toBe(true)
      expect(mjp.has(6)).toBe(false)
      if (mj[0] < 48) expect([0, 4, 7, 11]).toContain(mj[0] % 12)
      const d = pick(ch('G7'), ch('C^7'))!
      const dp = new Set(d.map((x) => (x - 7 + 120) % 12))
      if (d.length >= 3) expect(dp.has(4) && dp.has(10)).toBe(true)
      if (d[0] < 48) expect([0, 4, 7, 10]).toContain((d[0] - 7 + 120) % 12)
      const sl = pick({ root: 'Bb', quality: '^7', bass: 'D' })!
      if (sl[0] < 48) expect(sl[0] % 12).toBe(2)
    }
    // vibraphone voicings stay >= 48 (no octave-folding duplicates)
    const satin = songs.find((s) => s.title === 'Satin Doll')!
    const vp = buildPerformance(satin, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, instruments: { ...DEFAULT_SETTINGS.instruments, chords: 'vibes' } })
    for (const e of vp.events) if (e.kind === 'note' && e.track === 'chords') {
      expect(e.midi).toBeGreaterThanOrEqual(48)
      expect(e.midi).toBeLessThanOrEqual(85)
    }
    // balladSwing at swing tempo keeps walking bass independent of comping density
    const al = songs.find((s) => s.title === 'Autumn Leaves')!
    const bassOf = (comping: 'normal' | 'busy') => buildPerformance(al, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, style: 'Jazz-Ballad Swing', tempo: 110, comping })
      .events.filter((e) => e.kind === 'note' && e.track === 'bass')
    expect(bassOf('normal')).toEqual(bassOf('busy'))
  })
  test('multi-style corpus comping covers sus chords, jazz waltz, bossa nova, ballads, and up-tempo swing', () => {
    // sus chords voice from the corpus with required 4th/7th and optional 9/13 colors, while chordNotes() stays strict
    expect(chordNotes('7sus').allowed.has(2)).toBe(false)
    expect(compChordNotes('7sus').allowed.has(2)).toBe(true)
    expect(compChordNotes('7sus').allowed.has(9)).toBe(true)
    expect(compChordNotes('7b9sus').allowed.has(2)).toBe(false)
    expect(compChordNotes('7b9sus').allowed.has(9)).toBe(false)
    for (const q of ['7sus', '9sus', '13sus', 'sus', '6sus']) {
      const v = corpusVoice(ch('D' + q), null, 59, false, random, false)
      expect(v, `D${q}`).not.toBeNull()
      for (let i = 1; i < v!.length; i++) expect(v![i], `D${q} ascending`).toBeGreaterThan(v![i - 1])
      const rel = new Set(v!.map((n) => (n - 2 + 120) % 12))
      expect(rel.has(5), `D${q} must sound the 4th`).toBe(true)
      if (q !== 'sus' && q !== '6sus') expect(rel.has(10), `D${q} must sound the b7`).toBe(true)
    }
    // Bossa guitar stays inside guitar's playable range (<= 77) even on swingVoice fallbacks like Favela
    const favela = songs.find((s) => s.title === 'Favela')!
    const favPerf = buildPerformance(favela, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, style: 'Jazz-Bossa Nova' })
    for (const e of favPerf.events) if (e.kind === 'note' && e.track === 'chords') {
      expect(e.midi).toBeGreaterThanOrEqual(40)
      expect(e.midi).toBeLessThanOrEqual(77)
    }
    // Bossa Nova, Jazz Waltz, Jazz Ballad (<100 bpm), and Up-Tempo Swing (>=195 bpm) all comp cleanly across bar lengths
    const cases: [string, string, number][] = [
      ['Blue Bossa', 'Jazz-Bossa Nova', 140],
      ['Someday My Prince Will Come', 'Jazz-Waltz', 150],
      ['But Beautiful', 'Jazz-Ballad Swing', 70],
      ['Giant Steps', 'Jazz-Up Tempo Swing', 240],
    ]
    for (const [title, style, tempo] of cases) {
      const song = songs.find((s) => s.title === title)!
      for (const barLength of [0.5, 1] as const) {
        const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, style, tempo, barLength })
        const comp = perf.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number; midi: number; dur: number }[]
        expect(comp.length, `${title} barLength=${barLength}`).toBeGreaterThan(40)
        // no duplicate MIDI pitch struck simultaneously (55 ms covers rolled ballad chords)
        for (let i = 1; i < comp.length; i++)
          for (let j = i - 1; j >= 0 && comp[i].time - comp[j].time < 0.055; j--)
            expect(comp[j].midi, `${title} dup`).not.toBe(comp[i].midi)
        // in slow ballads, no full 4-beat bar with a new harmony goes completely silent (normal or sparse)
        if (style === 'Jazz-Ballad Swing' && barLength === 1) {
          for (const comping of ['normal', 'sparse'] as const) {
            const bp = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, style, tempo, comping })
            const bc = bp.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number }[]
            const bars = bp.visuals.filter((v) => v.beat === 0 && v.order >= 0)
            const spb = 60 / tempo
            const silent = bars.filter((v) => !bc.some((e) => e.time >= v.time - 0.52 * spb && e.time < v.time + 3.95 * spb))
            expect(silent.length, `${title} silent ballad bars (${comping})`).toBe(0)
          }
        }
      }
    }
  })
  test('sequence voice-leading, cleanliness, smooth dynamics, and ballad legato (v4)', () => {
    // Corpus shapes never emit hollow 2-PC stacks on 3+ notes, top-voice minor-2nd rubs, or spans > 22
    const al = songs.find((s) => s.title === 'Autumn Leaves')!
    const alPerf = buildPerformance(al, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 3, style: 'Jazz-Medium Swing', tempo: 140 })
    const groupHits = (evs: { time: number; midi: number; dur: number; vel: number }[]) => {
      const hits: { t: number; notes: number[]; dur: number; vels: number[] }[] = []
      for (const e of evs) {
        const last = hits[hits.length - 1]
        if (last && e.time - last.t < 0.055) {
          last.notes.push(e.midi)
          last.dur = Math.max(last.dur, e.dur)
          last.vels.push(e.vel)
        } else {
          hits.push({ t: e.time, notes: [e.midi], dur: e.dur, vels: [e.vel] })
        }
      }
      for (const h of hits) h.notes.sort((a, b) => a - b)
      return hits
    }
    const alComp = alPerf.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number; midi: number; dur: number; vel: number }[]
    const alHits = groupHits(alComp)
    let cliffCount = 0
    for (let i = 0; i < alHits.length; i++) {
      const ns = alHits[i].notes
      expect(ns[ns.length - 1]).toBeLessThanOrEqual(77)
      expect(ns[ns.length - 1] - ns[0]).toBeLessThanOrEqual(22)
      if (ns.length >= 3) {
        expect(new Set(ns.map((n) => n % 12)).size).toBeGreaterThanOrEqual(3)
        expect(ns[ns.length - 1] - ns[ns.length - 2]).not.toBe(1)
      }
      if (i > 0) {
        const p = alHits[i - 1].notes
        if (Math.abs(ns[ns.length - 1] - p[p.length - 1]) > 10) cliffCount++
      }
    }
    expect(cliffCount / Math.max(1, alHits.length - 1)).toBeLessThan(0.03)
    // Expressive velocity phrasing has positive lag-1 autocorrelation (smooth phrase arcs, not white noise)
    // (pooled over three song lengths, so one unlucky chorus cannot decide it)
    let num = 0, den = 0
    for (const repeats of [3, 4, 5]) {
      const perf = repeats === 3 ? alPerf : buildPerformance(al, { ...DEFAULT_SETTINGS, countIn: 'off', repeats, style: 'Jazz-Medium Swing', tempo: 140 })
      const hs = repeats === 3 ? alHits : groupHits(perf.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number; midi: number; dur: number; vel: number }[])
      const vels = hs.map((h) => h.vels.reduce((a, b) => a + b, 0) / h.vels.length)
      const mv = vels.reduce((a, b) => a + b, 0) / vels.length
      for (let i = 1; i < vels.length; i++) {
        num += (vels[i - 1] - mv) * (vels[i] - mv)
        den += (vels[i] - mv) ** 2
      }
    }
    expect(num / Math.max(1e-9, den)).toBeGreaterThan(0.25)
    // Slow ballad stays <= Db5 (73) and never emits isolated <0.45-beat staccato blips
    const bb = songs.find((s) => s.title === 'But Beautiful')!
    const bbTempo = 65
    const bbSpb = 60 / bbTempo
    const bbPerf = buildPerformance(bb, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, style: 'Jazz-Ballad Swing', tempo: bbTempo })
    const bbHits = groupHits(bbPerf.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number; midi: number; dur: number; vel: number }[])
    for (let i = 0; i < bbHits.length; i++) {
      const ns = bbHits[i].notes
      expect(ns[ns.length - 1]).toBeLessThanOrEqual(73)
      const gapBeats = i + 1 < bbHits.length ? (bbHits[i + 1].t - bbHits[i].t) / bbSpb : 4
      if (gapBeats >= 0.75) expect(bbHits[i].dur / bbSpb).toBeGreaterThanOrEqual(0.42)
    }
    // Tritone-sub guide-tone resolution (Db7 -> C^7): rewards resolving 3rd->3rd (F->E) rather than penalizing 3rds
    const prevDb7 = [53, 59, 63, 68] // F3 B3 Eb4 Ab4
    let withThirdTri = 0, withThirdNone = 0
    for (let k = 0; k < 200; k++) {
      const v1 = corpusVoice(ch('C^7'), prevDb7, 60, false, random, false, null, undefined, { prevChord: ch('Db7') })!
      const v0 = corpusVoice(ch('C^7'), prevDb7, 60, false, random, false, null, undefined, { prevChord: null })!
      if (v1.some((n) => n % 12 === 4)) withThirdTri++
      if (v0.some((n) => n % 12 === 4)) withThirdNone++
    }
    expect(withThirdTri).toBeGreaterThanOrEqual(withThirdNone - 5)
    // Non-push cross-bar ties never overlap a re-strike, and fallback voicings obey ballad maxTop & span <= 22
    for (const [title, style, tempo, barLength, rich] of [
      ['For Minors Only', 'Jazz-Ballad Swing', 65, 1, false],
      ['A Shade Of Jade', 'Jazz-Ballad Swing', 65, 1, false],
      ['Afro Blue', 'Jazz-Waltz', 150, 1, false],
      ['Lush Life', 'Jazz-Medium Swing', 140, 1, true],
    ] as const) {
      const song = songs.find((s) => s.title === title)!
      const p = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 2, style, tempo, barLength, rich })
      const hs = groupHits(p.events.filter((e) => e.kind === 'note' && e.track === 'chords') as { time: number; midi: number; dur: number; vel: number }[])
      for (let i = 0; i < hs.length; i++) {
        const ns = hs[i].notes
        expect(ns[ns.length - 1] - ns[0], `${title} span`).toBeLessThanOrEqual(22)
        if (style === 'Jazz-Ballad Swing') expect(ns[ns.length - 1], `${title} ballad top`).toBeLessThanOrEqual(73)
        if (i + 1 < hs.length) expect(hs[i].t + hs[i].dur, `${title} overlap`).toBeLessThanOrEqual(hs[i + 1].t + 0.06)
      }
    }
  })
})

describe('melody-aware comping', () => {
  const leaves = songs.find(s => s.title === 'Autumn Leaves')!
  const settings = { ...DEFAULT_SETTINGS, countIn: 'off' as const, tempo: 120, repeats: 1 }
  const unmarked = { ...leaves, id: 'my-copy' }

  test('tied notes belong to their first bar, not a later section with similar chords', () => {
    const cues = (title: string) => melodyCues(songs.find(s => s.title === title)!)
    const mood = cues('Mood Indigo')
    expect(mood.has(1)).toBe(false)
    expect(mood.has(5)).toBe(false)
    expect(mood.get(17)).toBe(3)
    const topsy = cues('Topsy')
    expect(topsy.get(1)).toBe(7)
    expect(topsy.has(2)).toBe(false)
    expect(topsy.has(7)).toBe(false)
    expect(cues('Witchcraft').get(1)).toBe(3)
  })

  test('a held note on the return vetoes the earlier beat-three accent', () => {
    const tune = songs.find(s => s.title === 'All Or Nothing At All')!
    expect(melodyCues(tune).size).toBeGreaterThan(0)
    expect(melodyCues(tune).has(10)).toBe(false)
  })

  test('a shorter arrangement cannot supply later hits for a silent first pass', () => {
    const tune = songs.find(s => s.title === 'The Way You Look Tonight')!
    const cues = melodyCues(tune)
    expect(cues.has(13) || cues.has(14)).toBe(false)
  })

  test('a displaced bridge cannot override the opening key', () => {
    const tune = songs.find(s => s.title === 'Yes And No')!
    expect(melodyCues(tune).has(27)).toBe(false)
  })

  test('busy fast comping cannot revive a stroke that was too close to play', () => {
    const tune = songs.find(s => s.title === 'Invitation')!
    const counts = (song: Song) => {
      const p = buildPerformance(song, { ...settings, tempo: 350, comping: 'busy', repeats: 3 })
      return p.visuals.filter(v => v.beat === 0 && (v.measure === 0 || v.measure === 8) && v.chorus !== 1)
        .map(v => p.events.filter(e => e.kind === 'note' && e.track === 'chords' && e.time >= v.time && e.time < v.time + 4 * 60 / 350).length)
    }
    expect(counts(tune)).toEqual(counts({ ...tune, id: 'my-copy' }))
  })

  test('only piano and guitar follow the melody', () => {
    const tune = songs.find(s => s.title === 'Con Alma')!
    for (const chords of ['organ', 'strings', 'vibes']) {
      const opts = { ...settings, tempo: 110, instruments: { ...settings.instruments, chords } }
      const play = (song: Song) => buildPerformance(song, opts).events
      expect(play(tune)).toEqual(play({ ...tune, id: 'my-copy' }))
    }
  })

  test('Con Alma follows the 12/8 shaker on the dotted beat', () => {
    const tune = songs.find(s => s.title === 'Con Alma')!
    const p = buildPerformance(tune, { ...settings, tempo: 110, repeats: 3 })
    const start = p.visuals.find(v => v.measure === 8 && v.beat === 0)!.time
    expect(p.events.some(e => e.kind === 'note' && e.track === 'chords' && Math.abs(e.time - start - 1.5 * 60 / 110) < .02)).toBe(true)
  })

  test('retiming the head leaves the piano hand position for the solo unchanged', () => {
    const tune = songs.find(s => s.title === 'Confirmation')!
    const solo = (song: Song) => {
      const p = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', repeats: 3 })
      const start = p.visuals.find(v => v.chorus === 1)!.time
      const end = p.visuals.find(v => v.chorus === 2)!.time
      return p.events.filter(e => e.kind === 'note' && e.track === 'chords' && e.time >= start && e.time < end)
    }
    expect(solo(tune)).toEqual(solo({ ...tune, id: 'my-copy' }))
  })

  test('the pickup is not a full bar: catch the next entrance on beat two of bar two', () => {
    for (const transpose of [-5, 0, 4]) {
      const p = buildPerformance(leaves, { ...settings, transpose })
      const start = p.visuals.find(v => v.measure === 1 && v.beat === 0)!.time
      expect(p.events.some(e => e.kind === 'note' && e.track === 'chords' && Math.abs(e.time - start - .5) < .05)).toBe(true)
    }
  })

  test('Blue Bossa catches the straight & of four without a new strum', () => {
    const tune = songs.find(s => s.title === 'Blue Bossa')!
    const firstBar = (song: Song, tempo = 120) => {
      const p = buildPerformance(song, { ...settings, tempo })
      const t = p.visuals[0].time
      return p.events.filter(e => e.kind === 'note' && e.track === 'chords' && e.time < t + 4 * 60 / tempo).map(e => e.time - t)
    }
    const before = firstBar({ ...tune, id: 'my-copy' }), after = firstBar(tune)
    expect(after.length).toBe(before.length)
    expect(before.some(t => Math.abs(t - 1.75) < .04)).toBe(false)
    expect(after.some(t => Math.abs(t - 1.75) < .04)).toBe(true)
    // At 334 BPM the last eighth is too short for the fingers to sound.
    expect(firstBar(tune, 334)).toEqual(firstBar({ ...tune, id: 'my-copy' }, 334))
  })

  test('the head follows the melody, but not the rhythm section or the solo chorus', () => {
    const play = (song: Song) => buildPerformance(song, { ...settings, repeats: 3 })
    const a = play(leaves), b = play(unmarked)
    const start = a.visuals.find(v => v.chorus === 1)!.time
    const end = a.visuals.find(v => v.chorus === 2)!.time
    const chords = (p: typeof a, from: number, to: number) => p.events.filter(e => e.kind === 'note' && e.track === 'chords' && e.time >= from && e.time < to)
    expect(chords(a, 0, start)).not.toEqual(chords(b, 0, start))
    expect(chords(a, start, end)).toEqual(chords(b, start, end))
    expect(chords(a, end, Infinity)).not.toEqual(chords(b, end, Infinity))
    expect(a.events.filter(e => e.kind !== 'note' || e.track !== 'chords')).toEqual(b.events.filter(e => e.kind !== 'note' || e.track !== 'chords'))
  })

  test('unchanged performance for other forms, loops, long notes and arrangement off', () => {
    for (const opts of [{ loop: [0, 7] as [number, number] }, { comping: 'long' as const }, { arrange: false }, { barLength: 2 as const }]) {
      const s = { ...settings, ...opts }
      expect(buildPerformance(leaves, s).events).toEqual(buildPerformance(unmarked, s).events)
    }
    const edited = { ...leaves, music: songs.find(s => s.title === 'Satin Doll')!.music }
    expect(buildPerformance(edited, settings).events).toEqual(buildPerformance({ ...edited, id: 'my-copy' }, settings).events)
  })
})
