import { describe, expect, test } from 'bun:test'
import { buildMeasures, extraGap, parseMusic, playOrder, resolvedChords, serializeMusic, type Measure } from './chart'
import { useSharps } from './chords'
import { encodeLink, parseLink, type Song } from './ireal'
import { cellsToText, normalizeChord, textToCells } from './textchart'

const lib = (await Bun.file(new URL('../../public/data/library.json', import.meta.url)).json()) as {
  songs: [string, string, string, string, number, string, string, number, number, string][]
}
const songs: Song[] = lib.songs.map((r) => ({ id: r[9], title: r[0], composer: r[1], style: r[2], key: r[3], transpose: r[4], music: r[5], groove: r[6], bpm: r[7], repeats: r[8] }))
const byTitle = (t: string) => songs.find((s) => s.title === t)!
const measuresOf = (music: string) => buildMeasures(parseMusic(music))
const sig = (ms: Measure[]) =>
  ms.map((m) => m.chords.map((c) => `${c.chord ? c.chord.root + c.chord.quality + (c.chord.bass ?? '') : 'NC'}@${c.beat}+${c.beats}`).join(' ') + (m.repeatSym ?? '') + (m.ending ?? '') + (m.codaMark ? 'Q' : ''))
const serialize = (text: string) => serializeMusic(textToCells(text).cells)
const chordsPlayed = (text: string, repeats = 1) => {
  const ms = measuresOf(serialize(text))
  return playOrder(ms, repeats).map((p) => ms[p.measure].chords.map((c) => c.chord?.root).join('')).join(' ')
}

describe('library', () => {
  test('ids are unique', () => {
    expect(new Set(songs.map((s) => s.id)).size).toBe(songs.length)
  })
  test('links round-trip every song', () => {
    for (const s of songs) {
      const back = parseLink(encodeLink([s])).songs[0]
      expect(back.music).toBe(s.music)
      expect(back.title).toBe(s.title)
    }
  })
  test('chord durations fill every bar exactly', () => {
    for (const s of songs)
      for (const m of measuresOf(s.music)) {
        if (!m.chords.length) continue
        const total = m.chords.reduce((a, c) => a + c.beats, 0) + m.chords[0].beat
        expect(Math.abs(total - m.beats)).toBeLessThan(1e-9)
      }
  })
  test('editing a song as text and saving keeps its chords and timing', () => {
    let bad = 0
    for (const s of songs) {
      const a = measuresOf(s.music)
      const b = buildMeasures(textToCells(cellsToText(parseMusic(s.music))).cells)
      if (sig(a).join('|') !== sig(b).join('|')) bad++
    }
    expect(bad).toBe(0)
  })
})

describe('beats', () => {
  test('held bars and both halves of a repeat survive at the end of a chart', () => {
    expect(measuresOf(serialize('C | / |'))).toHaveLength(2)
    const pair = measuresOf(serialize('C | D | %% | . |'))
    expect(pair).toHaveLength(4)
    expect(resolvedChords(pair, 3)[0].chord?.root).toBe('D')
    expect(playOrder(measuresOf(byTitle('Killer Joe').music), 1)).toHaveLength(32)
    const chain = measuresOf(serialize('C D | ' + '% | '.repeat(12)))
    expect(resolvedChords(chain, 12)).toEqual(chain[0].chords)
  })
  test('editor rejects unrepresentable meters and keeps fermatas and suspensions', () => {
    for (const meter of ['11/8', '1/2']) expect(textToCells(meter + ' C |').errors).toContain(meter)
    expect(chordsPlayed('c | f | g | c |')).toBe('C F G C')
    expect(chordsPlayed('c f g c |')).toBe('CFGC')
    const bar = measuresOf(serialize('12/8 Csus2 C7sus2 fermata |'))[0]
    expect(bar.beats).toBe(6)
    expect(bar.fermata).toBe(true)
    expect(bar.chords.map((c) => c.chord?.quality)).toEqual(['sus2', '7sus2'])
  })
  test('chord count decides durations', () => {
    const beats = (t: string) => measuresOf(serialize(t))[0].chords.map((c) => c.beats)
    expect(beats('C D |')).toEqual([2, 2])
    expect(beats('C D E |')).toEqual([2, 1, 1])
    expect(beats('3/4 C D |')).toEqual([2, 1])
    expect(beats('5/4 C D |')).toEqual([3, 2])
    expect(beats('C / / D |')).toEqual([3, 1])
  })
})

describe('form', () => {
  test('Aja takes the second ending before the solo, then repeats the coda eight times', () => {
    const order = playOrder(measuresOf(byTitle('Aja').music), 1).map((o) => o.measure)
    expect(order.filter((i) => i === 47)).toHaveLength(2)
    expect(order.filter((i) => i === 67)).toHaveLength(2)
    expect(order.slice(order.indexOf(63), order.indexOf(67))).toEqual([63, 64, 65, 66])
    expect(order.slice(-16)).toEqual(Array(8).fill([85, 86]).flat())
  })
  test('numbered endings can cross sections and start another repeat', () => {
    for (const [title, bars] of [['The Nearness Of You', 36], ['Luiza', 45], ['The Christmas Song', 34]] as const) {
      expect(playOrder(measuresOf(byTitle(title).music), 1)).toHaveLength(bars)
    }
    expect(chordsPlayed('{ C | 1. D } { 2. E | F }')).toBe('C D C E F E F')
  })
  test('three endings take one pass each', () => {
    expect(chordsPlayed('{ C | D | 1. E } 2. F } 3. G |]')).toBe('C D E C D F C D G')
  })
  test('repeat count after the bar', () => {
    expect(chordsPlayed('{ C | D } 3x')).toBe('C D C D C D')
  })
  test('D.C. jumps at the end of the phrase, not the bar with the text', () => {
    const ms = measuresOf(byTitle('Cherokee').music)
    const order = playOrder(ms, 1).map((p) => p.measure)
    // the bridge (measures 20-35) is played whole before going back to the top
    expect(order.slice(order.indexOf(20), order.indexOf(20) + 17)).toEqual([...Array.from({ length: 16 }, (_, i) => 20 + i), 0])
  })
  test('coda only on the last chorus', () => {
    const ms = measuresOf(byTitle('A Night In Tunisia').music)
    const one = playOrder(ms, 2)
    expect(one.filter((p) => p.chorus === 0).some((p) => p.measure >= 24)).toBe(false)
    expect(one.filter((p) => p.chorus === 1).some((p) => p.measure === 39)).toBe(true)
  })
})

describe('chords', () => {
  test('editor accepts common spellings', () => {
    expect(normalizeChord('C7(b9)')?.quality).toBe('7b9')
    expect(normalizeChord('C6/9')?.quality).toBe('69')
    expect(normalizeChord('Cmadd9')?.quality).toBe('-add9')
    expect(normalizeChord('Cmaj7')?.quality).toBe('^7')
    expect(normalizeChord('Cø7')?.quality).toBe('h7')
    expect(normalizeChord('G7b9/F')?.bass).toBe('F')
  })
  test('flat keys spell with flats', () => {
    expect(useSharps('Gb')).toBe(false)
    expect(useSharps('Eb-')).toBe(false)
    expect(useSharps('F#')).toBe(true)
    expect(useSharps('E')).toBe(true)
  })
})

describe('loop playback', () => {
  const play = async () => (await import('../audio/engine')) as typeof import('../audio/engine')
  test('a selected range plays only those bars, in order, pass after pass', async () => {
    const { buildPerformance, DEFAULT_SETTINGS } = await play()
    const perf = buildPerformance(byTitle("Ain't She Sweet"), { ...DEFAULT_SETTINGS, countIn: 'off', loop: [4, 6] })
    const seq = perf.visuals.filter((v) => v.beat === 0).map((v) => v.measure)
    expect(seq.slice(0, 6)).toEqual([4, 5, 6, 4, 5, 6])
    expect(new Set(seq)).toEqual(new Set([4, 5, 6]))
  })
  test('a loop is built a couple of minutes at a time and the next block carries on the pass count', async () => {
    const { buildPerformance, DEFAULT_SETTINGS } = await play()
    const song = byTitle("Ain't She Sweet")
    const s = { ...DEFAULT_SETTINGS, countIn: 'off' as const, loop: [0, 1] as [number, number] }
    const a = buildPerformance(song, s)
    expect(a.end).toBeGreaterThan(110)
    expect(a.end).toBeLessThan(200)
    expect(a.nextPass).toBe(Math.max(...a.visuals.map((v) => v.chorus)) + 1)
    const b = buildPerformance(song, s, 0, a.nextPass)
    expect(b.visuals[0].chorus).toBe(a.nextPass!)
    expect(b.visuals[0].measure).toBe(0)
    // the form and exports are not loops
    expect(buildPerformance(song, { ...s, loop: null }).nextPass).toBeUndefined()
  })
  test('a loop starting on a held bar plays the chord written before it', async () => {
    const { buildPerformance, DEFAULT_SETTINGS } = await play()
    // a bar that only continues the chord before it, as written in the library
    const song = byTitle('All Of A Sudden My Heart Sings')
    const ms = measuresOf(song.music)
    const i = ms.findIndex((m, k) => k > 0 && !m.chords.length && !m.repeatSym && !ms[k - 1].repeatSym)
    expect(i).toBeGreaterThan(0)
    const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn: 'off', loop: [i, i + 1], instruments: { chords: '', pad: 'off', bass: '', drums: 'off' } })
    expect(perf.events.filter((e) => e.kind === 'note' && e.time < 0.2).length).toBeGreaterThan(0)
  })
  test('practice tempo tops out on a long loop', async () => {
    const { buildPerformance, DEFAULT_SETTINGS, MAX_PRACTICE_TEMPO } = await play()
    const perf = buildPerformance(byTitle("Ain't She Sweet"), { ...DEFAULT_SETTINGS, countIn: 'off', practiceTempo: 5, loop: [0, 1] }, 0, 400)
    expect(Math.max(...perf.visuals.map((v) => v.tempo))).toBe(MAX_PRACTICE_TEMPO)
  })
  test('a short loop does not crash or fill on every pass', async () => {
    const { buildPerformance, DEFAULT_SETTINGS } = await play()
    const perf = buildPerformance(byTitle("Ain't She Sweet"), { ...DEFAULT_SETTINGS, countIn: 'off', loop: [0, 1] })
    const passes = perf.visuals.filter((v) => v.beat === 0 && v.measure === 0).length
    const crashes = perf.events.filter((e) => e.kind === 'drum' && e.drum === 'crash').length
    expect(passes).toBeGreaterThan(30)
    expect(crashes).toBeLessThanOrEqual(1)
  })
  test('later loop blocks and restarts do not crash at their first bar', async () => {
    const { buildPerformance, DEFAULT_SETTINGS } = await play()
    const s = { ...DEFAULT_SETTINGS, countIn: 'off' as const, loop: [0, 1] as [number, number] }
    const b = buildPerformance(byTitle("Ain't She Sweet"), s, 0, 40)
    expect(b.events.filter((e) => e.kind === 'drum' && e.drum === 'crash').length).toBe(0)
  })
  test('resuming past the end of a loop block starts it again', async () => {
    const { buildPerformance, DEFAULT_SETTINGS } = await play()
    const perf = buildPerformance(byTitle("Ain't She Sweet"), { ...DEFAULT_SETTINGS, countIn: 'off', loop: [2, 3] }, 10_000_001)
    expect(perf.visuals.find((v) => v.order >= 0)?.measure).toBe(3)
  })
})

describe('extraGap', () => {
  test('a section row gets room for its letter box, except the first row', () => {
    expect(extraGap([{ section: 'A' }], 0)).toBe(0)
    expect(extraGap([{ section: 'B' }], 3)).toBeCloseTo(0.2)
    expect(extraGap([{}, {}], 3)).toBe(0)
  })
  test('spacer lines add to it', () => {
    expect(extraGap([{ spacer: 1, section: 'C' }], 2)).toBeCloseTo(0.65)
    expect(extraGap([{ spacer: 2 }], 0)).toBeCloseTo(0.9)
  })
})
