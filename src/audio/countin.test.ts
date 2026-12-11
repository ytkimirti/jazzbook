import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import type { Song } from '../lib/ireal'
import { mergePrefs } from '../state/store'
import { CLICK_SOUNDS, clickDrum } from './drums'
import { buildPerformance, countInClick, DEFAULT_SETTINGS, renderMidi } from './engine'
import { KIT, kitFile } from './kit'

const lib = (await Bun.file(new URL('../../public/data/library.json', import.meta.url)).json()) as {
  songs: [string, string, string, string, number, string, string, number, number, string][]
}
const songs: Song[] = lib.songs.map((r) => ({ id: r[9], title: r[0], composer: r[1], style: r[2], key: r[3], transpose: r[4], music: r[5], groove: r[6], bpm: r[7], repeats: r[8] }))
const byTitle = (t: string) => songs.find((s) => s.title === t)!

const clicks = (song: Song, countIn: '1' | '2') => {
  const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, countIn, tempo: 120 })
  return perf.events.filter((e) => e.kind === 'drum' && e.click).map((e) => ({ beat: Math.round((e.time - 0.05) * 2), drum: e.kind === 'drum' ? e.drum : '', vel: e.kind === 'drum' ? e.vel : 0 }))
}

describe('count-in', () => {
  test('the count spans exactly one bar in odd eighth-note meters', () => {
    for (const n of [5, 7]) {
      const song = { ...byTitle('Autumn Leaves'), music: '[T' + n + '8C   Z' }
      const perf = buildPerformance(song, { ...DEFAULT_SETTINGS, tempo: 120, repeats: 1 })
      expect(perf.visuals.find((v) => v.measure === 0)!.time - 0.05).toBeCloseTo(n / 4)
    }
  })
  test('one bar clicks every beat, two bars count off half time first', () => {
    const song = byTitle('Autumn Leaves')
    expect(clicks(song, '1').map((c) => c.beat)).toEqual([0, 1, 2, 3])
    expect(clicks(song, '2').map((c) => c.beat)).toEqual([0, 2, 4, 5, 6, 7])
  })
  test('a waltz counts off "one ... one two three"', () => {
    const waltz = songs.find((s) => s.music && buildPerformance(s, { ...DEFAULT_SETTINGS, countIn: '2', repeats: 1 }).visuals.filter((v) => v.order === -1).length === 6)!
    expect(waltz).toBeTruthy()
    expect(clicks(waltz, '2').map((c) => c.beat)).toEqual([0, 3, 4, 5])
  })
  test('other meters', () => {
    const on = (beats: number) => Array.from({ length: beats }, (_, b) => b).filter((b) => countInClick(2, beats, b))
    expect(on(2)).toEqual([0])
    expect(on(5)).toEqual([0, 3])
    expect(on(6)).toEqual([0, 2, 4])
    expect(on(7)).toEqual([0, 4])
    for (const n of [2, 3, 4, 5, 6, 7]) for (let b = n; b < 2 * n; b++) expect(countInClick(2, n, b)).toBe(true)
  })
  test('sticks by default, the downbeat a harder hit, repeatable', () => {
    const song = byTitle('Autumn Leaves')
    const a = clicks(song, '1')
    expect(a.every((c) => c.drum === 'sticks')).toBe(true)
    expect(a[0].vel).toBeGreaterThan(Math.max(...a.slice(1).map((c) => c.vel)))
    expect(clicks(song, '1')).toEqual(a)
  })
  test('every recorded click sound has its samples', () => {
    for (const c of CLICK_SOUNDS) {
      for (const accent of [true, false]) {
        const drum = clickDrum(c.id, accent)
        const p = KIT[drum]
        if (c.id === 'click' || c.id === 'brushTap') {
          expect(p).toBeUndefined()
          continue
        }
        expect(p).toBeTruthy()
        p!.layers.forEach((names, layer) => names.forEach((_, rr) => expect(existsSync(new URL(`../../public${kitFile(drum, layer, rr)}`, import.meta.url))).toBe(true)))
      }
    }
  })
})

describe('click settings', () => {
  const saved = (click1: string, click2: string, version?: number) =>
    mergePrefs({ version, play: { ...DEFAULT_SETTINGS, click1, click2 } } as Parameters<typeof mergePrefs>[0]).play
  test('old default clicks become sticks', () => {
    expect(saved('cowbell', 'rim')).toMatchObject({ click1: 'sticks', click2: 'sticks' })
  })
  test('a choice is kept', () => {
    expect(saved('clave', 'rim')).toMatchObject({ click1: 'clave', click2: 'rim' })
    expect(saved('cowbell', 'rim', 2)).toMatchObject({ click1: 'cowbell', click2: 'rim' })
  })
  test('unknown sounds fall back to sticks', () => {
    expect(saved('woodblock', 'hat')).toMatchObject({ click1: 'sticks', click2: 'hat' })
  })
  test('migrated settings are marked', () => {
    expect(mergePrefs({}).version).toBe(2)
    expect(mergePrefs(undefined).play.click1).toBe('sticks')
  })
  test('the old player-open setting is dropped', () => {
    expect('playerOpen' in mergePrefs({ playerOpen: false } as never)).toBe(false)
  })
})

/** note-on velocities per (channel, note) in a one-track MIDI file */
async function midiNotes(blob: Blob): Promise<{ ch: number; note: number; vel: number }[]> {
  const b = new Uint8Array(await blob.arrayBuffer())
  const out: { ch: number; note: number; vel: number }[] = []
  let p = 22 // header (14) and track header (8)
  while (p < b.length) {
    while (b[p++] & 0x80); // delta time
    const st = b[p++]
    if (st === 0xff) {
      p += 1
      p += b[p] + 1
    } else if ((st & 0xf0) === 0xc0 || (st & 0xf0) === 0xd0) p += 1
    else {
      if ((st & 0xf0) === 0x90 && b[p + 1] > 0) out.push({ ch: st & 0x0f, note: b[p], vel: b[p + 1] })
      p += 2
    }
  }
  return out
}

describe('MIDI export', () => {
  test('muted tracks are silent, independently of the metronome', async () => {
    const s = { ...DEFAULT_SETTINGS, repeats: 1, volumes: { bass: 0, chords: 0, drums: 0, pad: 0 } }
    expect(await midiNotes(renderMidi(songs[0], s))).toEqual([])
    expect((await midiNotes(renderMidi(songs[0], { ...s, metronome: true }))).length).toBeGreaterThan(0)
    const bass = await midiNotes(renderMidi(songs[0], { ...s, volumes: { ...s.volumes, bass: 1 } }))
    expect([...new Set(bass.map((n) => n.ch))]).toEqual([2])
  })
  test('metronome click velocities follow the count-in volume; the band does not change', async () => {
    const song = byTitle('Autumn Leaves')
    // the beep click is a note the band never plays (GM 33 and 34)
    const at = (countInVolume: number) => midiNotes(renderMidi(song, { ...DEFAULT_SETTINGS, metronome: true, click1: 'click', click2: 'click', countInVolume, repeats: 1 }))
    const isClick = (n: { ch: number; note: number }) => n.ch === 9 && (n.note === 33 || n.note === 34)
    const [full, half, off] = await Promise.all([at(0.8), at(0.4), at(0)])
    const fc = full.filter(isClick)
    const hc = half.filter(isClick)
    expect(fc.length).toBeGreaterThan(20)
    expect(hc.length).toBe(fc.length)
    for (let i = 0; i < fc.length; i++) expect(Math.abs(hc[i].vel - fc[i].vel / 2)).toBeLessThanOrEqual(1)
    expect(off.filter(isClick)).toEqual([])
    expect(full.filter((n) => !isClick(n))).toEqual(half.filter((n) => !isClick(n)))
  })
})
