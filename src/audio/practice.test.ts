import { describe, expect, test } from 'bun:test'
import type { Song } from '../lib/ireal'
import { mergePrefs } from '../state/store'
import { barPosition, buildPerformance, effectiveTempo, formOrder, Player, DEFAULT_SETTINGS, MAX_PRACTICE_TEMPO, MIN_PRACTICE_TEMPO, practiceTempoAt, practiceTempoRamp, type PlaySettings, type Visual } from './engine'

const lib = (await Bun.file(new URL('../../public/data/library.json', import.meta.url)).json()) as {
  songs: [string, string, string, string, number, string, string, number, number, string][]
}
const songs: Song[] = lib.songs.map((r) => ({ id: r[9], title: r[0], composer: r[1], style: r[2], key: r[3], transpose: r[4], music: r[5], groove: r[6], bpm: r[7], repeats: r[8] }))
const byTitle = (t: string) => songs.find((s) => s.title === t)!
const song = byTitle("Ain't She Sweet")

test('seeking stays on the current pass, including late in endless practice', () => {
  const chart = { ...song, music: '[C   |G   Z' }
  for (const repeats of [3, 0]) {
    const s = { ...DEFAULT_SETTINGS, repeats, practiceTranspose: 2, practiceTempo: 10 }
    const pass = repeats ? 1 : 210
    const perf = buildPerformance(chart, s, pass * 2)
    const v = perf.visuals.find((v) => v.measure === 0)!
    const pos = barPosition(perf.measures, formOrder(perf.measures, repeats), repeats, 1, v)
    expect(pos).toBe(pass * 2 + 1)
  }
})
test('practice tempo input edits the currently heard tempo', () => {
  for (const practiceTempoMode of ['up', 'down', 'updown'] as const) {
    const s = { ...DEFAULT_SETTINGS, practiceTempo: 10, practiceTempoMode }
    for (const [pass, tempo] of [[1, 340], [8, 120], [20, 355]]) {
      const perf = buildPerformance(song, { ...s, tempo, loop: [0, 0], countIn: 'off', practiceTempo: 20 }, 0, pass, pass)
      expect(perf.visuals[0].tempo).toBe(tempo)
      expect(perf.visuals.find((v) => v.chorus === pass + 1)?.tempo).toBe(practiceTempoAt(tempo, { ...s, practiceTempo: 20 }, 1))
    }
  }
  expect(effectiveTempo({ ...song, bpm: -120 }, { ...DEFAULT_SETTINGS, tempo: -100 })).toBeGreaterThan(0)
})
test('a practice edit on a single-bar chorus stays in the selected key and tempo', () => {
  const chart = { ...song, music: '[C   Z' }
  const s = { ...DEFAULT_SETTINGS, practiceTranspose: 2, practiceTempo: 10, countIn: 'off' as const }
  const player = new Player()
  player.playing = true
  player.last = buildPerformance(chart, s, 1).visuals[0]
  player.play = async (_, next, start, pass) => {
    player.last = buildPerformance(chart, next, start, pass).visuals[0]
  }
  for (const patch of [{ transpose: 5 }, { tempo: 140 }]) {
    player.restart(chart, { ...s, ...patch }, patch)
    expect(player.last?.chorus).toBe(1)
  }
})
test('half-length bars cue every chord, including repeats', () => {
  const perf = buildPerformance({ ...song, music: '[C,D,E,F|x   Z' }, { ...DEFAULT_SETTINGS, repeats: 1, barLength: 0.5 })
  for (const measure of [0, 1]) expect(perf.visuals.filter((v) => v.measure === measure).map((v) => v.beat)).toEqual([0, 0.5, 1, 1.5])
})

type Mode = PlaySettings['practiceTempoMode']
const ramp = (mode: Mode, step: number, n: number, base = 120, up = 2) => Array.from({ length: n }, (_, c) => practiceTempoAt(base, { practiceTempo: step, practiceTempoMode: mode, practiceTempoUp: up }, c))
/** the tempo of each chorus (or loop pass) of a performance, from its bars */
const perChorus = (vs: Visual[]) => {
  const out = new Map<number, number>()
  for (const v of vs) if (v.order >= 0) out.set(v.chorus, v.tempo)
  return out
}

describe('practice tempo', () => {
  test('speed up, slow down, up and back down', () => {
    expect(ramp('up', 20, 5)).toEqual([120, 140, 160, 180, 200])
    expect(ramp('down', 20, 5)).toEqual([120, 100, 80, 60, 40])
    expect(ramp('updown', 20, 9)).toEqual([120, 140, 160, 140, 120, 140, 160, 140, 120])
    expect(ramp('updown', 10, 5, 120, 1)).toEqual([120, 130, 120, 130, 120])
    // off: the step is 0
    expect(ramp('down', 0, 3)).toEqual([120, 120, 120])
  })
  test('the floor and the ceiling', () => {
    expect(ramp('down', 30, 6)).toEqual([120, 90, 60, MIN_PRACTICE_TEMPO, MIN_PRACTICE_TEMPO, MIN_PRACTICE_TEMPO])
    // a tune already slower than the floor never speeds up when slowing down
    expect(ramp('down', 5, 3, 30)).toEqual([30, 30, 30])
    expect(ramp('up', 20, 4, 320)).toEqual([320, 340, MAX_PRACTICE_TEMPO, MAX_PRACTICE_TEMPO])
    expect(ramp('updown', 20, 7, 320, 3)).toEqual([320, 340, MAX_PRACTICE_TEMPO, MAX_PRACTICE_TEMPO, MAX_PRACTICE_TEMPO, 340, 320])
    // a tune already past the ceiling keeps its tempo
    expect(ramp('up', 20, 3, 380)).toEqual([380, 380, 380])
  })
  test('fixed repeats: each chorus at its tempo, the count-in at the first', () => {
    const s: PlaySettings = { ...DEFAULT_SETTINGS, tempo: 120, repeats: 5, practiceTempo: 20, practiceTempoMode: 'updown', practiceTempoUp: 2 }
    const perf = buildPerformance(song, s)
    expect([...perChorus(perf.visuals).values()]).toEqual([120, 140, 160, 140, 120])
    const countIn = perf.visuals.filter((v) => v.order < 0)
    expect(countIn.length).toBeGreaterThan(0)
    expect(countIn.every((v) => v.tempo === 120)).toBe(true)
    // started from a later chorus, the count-in is at that chorus's tempo
    const third = perf.visuals.find((v) => v.order >= 0 && v.chorus === 2)!.order
    const later = buildPerformance(song, { ...s, practiceTempoMode: 'down' }, third)
    expect(later.visuals[0].tempo).toBe(80)
  })
  test('endless play keeps the ramp across blocks', () => {
    const s: PlaySettings = { ...DEFAULT_SETTINGS, tempo: 160, repeats: 0, countIn: 'off', practiceTempo: 20, practiceTempoMode: 'updown', practiceTempoUp: 2 }
    const seen = new Map<number, number>()
    let pass = 0
    for (let b = 0; b < 3; b++) {
      const perf = buildPerformance(song, s, 0, pass)
      for (const [c, t] of perChorus(perf.visuals)) seen.set(c, t)
      pass = perf.nextPass!
    }
    expect(pass).toBeGreaterThan(8)
    for (const [c, t] of seen) expect(t).toBe(practiceTempoAt(160, s, c))
    expect(seen.get(0)).toBe(160)
    expect(seen.get(2)).toBe(200)
    expect(seen.get(4)).toBe(160)
    expect(seen.get(6)).toBe(200)
    // slowing down endlessly settles on the floor
    const down = { ...s, practiceTempoMode: 'down' as const }
    expect(Math.min(...buildPerformance(song, down, 0, 50).visuals.map((v) => v.tempo))).toBe(MIN_PRACTICE_TEMPO)
  })
  test('loop passes count as choruses', () => {
    const s: PlaySettings = { ...DEFAULT_SETTINGS, tempo: 100, countIn: 'off', loop: [0, 1], practiceTempo: 10, practiceTempoMode: 'updown', practiceTempoUp: 3 }
    const perf = buildPerformance(song, s)
    const tempos = [...perChorus(perf.visuals).values()]
    expect(tempos.slice(0, 8)).toEqual([100, 110, 120, 130, 120, 110, 100, 110])
    const next = buildPerformance(song, s, 0, perf.nextPass)
    expect(next.visuals[0].tempo).toBe(practiceTempoAt(100, s, perf.nextPass!))
    const down = buildPerformance(song, { ...s, practiceTempoMode: 'down' })
    expect([...perChorus(down.visuals).values()].slice(0, 3)).toEqual([100, 90, 80])
  })
  test('the ramp shown: the choruses played, a held tempo once', () => {
    const s = { practiceTempo: 20, practiceTempoMode: 'updown' as Mode, practiceTempoUp: 2, repeats: 0, loop: null }
    expect(practiceTempoRamp(120, s)).toEqual({ tempos: [120, 140, 160, 140, 120], more: false })
    expect(practiceTempoRamp(120, { ...s, repeats: 3 }).tempos).toEqual([120, 140, 160])
    expect(practiceTempoRamp(380, s).tempos).toEqual([380])
    expect(practiceTempoRamp(340, s).tempos).toEqual([340, 360, 340])
    expect(practiceTempoRamp(120, { ...s, practiceTempoMode: 'up' })).toEqual({ tempos: [120, 140, 160, 180], more: true })
    expect(practiceTempoRamp(120, { ...s, practiceTempoMode: 'up', repeats: 4 }).more).toBe(false)
    expect(practiceTempoRamp(80, { ...s, practiceTempoMode: 'down' })).toEqual({ tempos: [80, 60, 40], more: false })
    expect(practiceTempoRamp(120, { ...s, practiceTempoMode: 'down', repeats: 0, loop: [0, 1] }).more).toBe(true)
  })
  test('saved settings from before: a step means speed up', () => {
    const play = (p: Record<string, unknown>) => mergePrefs({ play: p } as Parameters<typeof mergePrefs>[0]).play
    expect(play({ practiceTempo: 5 })).toMatchObject({ practiceTempo: 5, practiceTempoMode: 'up', practiceTempoUp: 2 })
    expect(play({ practiceTempo: 0 })).toMatchObject({ practiceTempo: 0, practiceTempoMode: 'up' })
    expect(play({ practiceTempo: 5, practiceTempoMode: 'down', practiceTempoUp: 3 })).toMatchObject({ practiceTempoMode: 'down', practiceTempoUp: 3 })
    expect(play({ practiceTempoMode: 'sideways', practiceTempoUp: 0 })).toMatchObject({ practiceTempoMode: 'up', practiceTempoUp: 2 })
    expect(play({ practiceTempoUp: 2.5 }).practiceTempoUp).toBe(2)
    // the step is remembered while off
    expect(play({ practiceTempo: 15 }).practiceTempoStep).toBe(15)
    expect(play({ practiceTempo: 0, practiceTempoStep: 15 }).practiceTempoStep).toBe(15)
    expect(play({ practiceTempo: 0 }).practiceTempoStep).toBe(5)
  })
})
