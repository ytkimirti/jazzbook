import { describe, expect, test } from 'bun:test'
import { memoryKV, TakeStore } from './storage'
import {
  balanceGains,
  encodeWav,
  findLag,
  extensionFor,
  formatBytes,
  formatDuration,
  isAppleWebKit,
  makeTake,
  mediaErrorMessage,
  mixStems,
  mixStemsWav,
  monoHead,
  LAG_SECONDS,
  pickMime,
  playbackSchedule,
  roundTripLatency,
  storageWarning,
  takeFileName,
  WARN_BYTES,
  type TakeMeta,
} from './takes'
import { addWebmDuration } from './webm'

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1'

function take(p: Partial<Parameters<typeof makeTake>[0]> = {}): TakeMeta {
  return makeTake({
    songId: 'b1',
    songTitle: 'Autumn Leaves',
    createdAt: new Date(2026, 11, 5, 14, 32).getTime(),
    duration: 93.456,
    tempo: 120.4,
    key: 'G-',
    video: false,
    mime: 'audio/mp4',
    stemsMime: 'audio/mp4',
    size: 1000,
    latency: 0.02345,
    ...p,
  })
}

describe('take metadata', () => {
  test('makeTake rounds and starts with no adjustments', () => {
    const t = take()
    expect(t.id).toMatch(/^t[0-9a-z]+$/)
    expect(t.duration).toBe(93.46)
    expect(t.tempo).toBe(120)
    expect(t.latency).toBe(0.0235)
    expect(t.offset).toBe(0)
    expect(t.balance).toBe(0.5)
  })
  test('ids differ for takes made at the same moment', () => {
    expect(take().id).not.toBe(take().id)
  })
  test('file name has title, key, tempo, date and the right extension', () => {
    expect(takeFileName(take())).toBe('Autumn Leaves - Gm 120 bpm - 2026-12-05 1432.m4a')
    expect(takeFileName(take({ mime: 'video/webm;codecs=vp9,opus', songTitle: 'A/B: "C"?' }))).toBe('AB C - Gm 120 bpm - 2026-12-05 1432.webm')
    expect(takeFileName(take(), 'wav')).toEndWith('.wav')
  })
  test('extensions', () => {
    expect(extensionFor('video/mp4;codecs=avc1,mp4a.40.2')).toBe('mp4')
    expect(extensionFor('audio/mp4')).toBe('m4a')
    expect(extensionFor('audio/webm;codecs=opus')).toBe('webm')
    expect(extensionFor('video/webm')).toBe('webm')
    expect(extensionFor('audio/ogg;codecs=opus')).toBe('ogg')
  })
  test('durations and sizes', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(59.6)).toBe('1:00')
    expect(formatDuration(125)).toBe('2:05')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(5.25 * 1024 * 1024)).toBe('5.3 MB')
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB')
  })
  test('storage warning', () => {
    expect(storageWarning(10e6)).toBe('')
    expect(storageWarning(WARN_BYTES + 1)).not.toBe('')
    expect(storageWarning(90e6, 100e6)).toContain('almost full')
  })
  test('media errors in words', () => {
    expect(mediaErrorMessage({ name: 'NotAllowedError' }, false)).toContain('No access to the microphone')
    expect(mediaErrorMessage({ name: 'NotAllowedError' }, true)).toContain('camera and microphone')
    expect(mediaErrorMessage({ name: 'NotFoundError' }, false)).toBe('No microphone found')
  })
})

describe('formats', () => {
  const only = (...ok: string[]) => (t: string) => ok.includes(t)
  test('H.264 mp4 wins wherever it exists', () => {
    expect(pickMime(true, only('video/webm', 'video/mp4;codecs=avc1,mp4a.40.2'), false)).toBe('video/mp4;codecs=avc1,mp4a.40.2')
  })
  test('Chromium without H.264 records webm, not VP9-in-mp4', () => {
    const chromium = only('video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm', 'audio/mp4', 'audio/webm;codecs=opus')
    expect(pickMime(true, chromium, false)).toBe('video/webm;codecs=vp9,opus')
    expect(pickMime(false, chromium, false)).toBe('audio/webm;codecs=opus')
  })
  test('Safari gets mp4 even when it can also do webm', () => {
    const safari = only('video/mp4', 'video/webm', 'audio/mp4', 'audio/webm')
    expect(pickMime(true, safari, true)).toBe('video/mp4')
    expect(pickMime(false, safari, true)).toBe('audio/mp4')
  })
  test('throwing support checks are skipped; nothing supported lets the browser choose', () => {
    expect(
      pickMime(
        false,
        (t) => {
          if (t.includes('codecs')) throw new Error('bad')
          return t === 'audio/webm'
        },
        false,
      ),
    ).toBe('audio/webm')
    expect(pickMime(true, () => false, false)).toBe('')
  })
  test('Apple WebKit detection', () => {
    expect(isAppleWebKit(SAFARI)).toBe(true)
    expect(isAppleWebKit(IPHONE_CHROME)).toBe(true)
    expect(isAppleWebKit(CHROME)).toBe(false)
    expect(isAppleWebKit(SAFARI.replace('Version/18.2 ', ''), 5)).toBe(true) // iPad as desktop
  })
})

describe('sync', () => {
  test('round trip adds base, output and input latency', () => {
    expect(roundTripLatency({ baseLatency: 0.005, outputLatency: 0.02, inputLatency: 0.01 })).toBeCloseTo(0.035, 6)
  })
  test('missing or zero output latency falls back to defaults', () => {
    expect(roundTripLatency({ baseLatency: 0.01, outputLatency: 0 })).toBeCloseTo(0.03, 6)
    expect(roundTripLatency({})).toBeCloseTo(0.02, 6)
    expect(roundTripLatency({ baseLatency: NaN, outputLatency: -1, inputLatency: Infinity })).toBeCloseTo(0.02, 6)
  })
  test('round trip is capped', () => {
    expect(roundTripLatency({ baseLatency: 0.5, outputLatency: 0.5, inputLatency: 0.5 })).toBeLessThanOrEqual(0.8)
  })
  test('positive offset starts your part further in (you move earlier)', () => {
    expect(playbackSchedule(0, 50)).toEqual({ bandAt: 0, voiceAt: 0.05, voiceDelay: 0 })
    expect(playbackSchedule(10, 50)).toEqual({ bandAt: 10, voiceAt: 10.05, voiceDelay: 0 })
  })
  test('negative offset delays your part', () => {
    const s = playbackSchedule(0, -80)
    expect(s.voiceAt).toBe(0)
    expect(s.voiceDelay).toBeCloseTo(0.08, 9)
    const mid = playbackSchedule(5, -80)
    expect(mid.voiceAt).toBeCloseTo(4.92, 9)
    expect(mid.voiceDelay).toBe(0)
  })
  test('balance: both full in the middle, one side fades out', () => {
    expect(balanceGains(0.5)).toEqual({ band: 1, voice: 1 })
    expect(balanceGains(0)).toEqual({ band: 1, voice: 0 })
    expect(balanceGains(1)).toEqual({ band: 0, voice: 1 })
    expect(balanceGains(0.75)).toEqual({ band: 0.5, voice: 1 })
    expect(balanceGains(7)).toEqual({ band: 0, voice: 1 })
  })
  test('mixdown moves your part by the offset', () => {
    const rate = 1000
    const band = new Float32Array(100)
    const voice = new Float32Array(100)
    voice[30] = 1 // you played at 30 ms...
    band[20] = 0.5 // ...against a band hit at 20 ms: 10 ms late
    const fixed = mixStems(band, voice, rate, 10, 0.5)
    expect(fixed[20]).toBeCloseTo(1.5, 6)
    expect(fixed[30]).toBe(0)
    const late = mixStems(band, voice, rate, -10, 0.5)
    expect(late[40]).toBe(1)
    const bandOnly = mixStems(band, voice, rate, 0, 0)
    expect(bandOnly[30]).toBe(0)
    expect(bandOnly[20]).toBe(0.5)
  })
  test('finds how far the video file is shifted against the stems', () => {
    const rate = 48000
    let seed = 7
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
    const ref = new Float32Array(rate * 4).map(noise)
    // the main file started 80 ms later, so everything in it comes 80 ms earlier
    const shift = Math.round(0.08 * rate)
    const main = new Float32Array(ref.length)
    for (let i = 0; i < main.length; i++) main[i] = (ref[i + shift] ?? 0) * 0.7 + noise() * 0.1
    expect(findLag(main, ref, rate)!).toBeCloseTo(-0.08, 3)
    const late = new Float32Array(ref.length)
    for (let i = shift; i < late.length; i++) late[i] = ref[i - shift]
    expect(findLag(late, ref, rate)!).toBeCloseTo(0.08, 3)
    expect(findLag(new Float32Array(rate).map(noise), new Float32Array(rate).map(noise), rate)).toBeNull()
  })
  test('the chunked WAV mixdown is byte for byte the one-piece one', async () => {
    const rate = 1000
    let seed = 3
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2.4 - 1.2 // some clip
    const band = new Float32Array(2500).map(noise)
    const voice = new Float32Array(2500).map(noise)
    for (const [offset, balance] of [[0, 0.5], [37, 0.3], [-120, 0.9]]) {
      const whole = new Uint8Array(encodeWav([mixStems(band, voice, rate, offset, balance)], rate))
      const parts = mixStemsWav(band, voice, rate, offset, balance, 700)
      expect(parts.length).toBe(1 + Math.ceil(2500 / 700))
      expect(new Uint8Array(await new Blob(parts).arrayBuffer())).toEqual(whole)
    }
    // no voice channel at all
    expect(new Uint8Array(await new Blob(mixStemsWav(band, new Float32Array(0), rate, 0, 0.5)).arrayBuffer())).toEqual(new Uint8Array(encodeWav([mixStems(band, new Float32Array(band.length), rate, 0, 0.5)], rate)))
  })
  test('lag measuring copies only the start it reads, and finds the same lag', () => {
    const a = new Float32Array([1, 2, 3, 4, 5])
    const b = new Float32Array([10, 20, 30, 40, 50])
    expect([...monoHead([a, b], 3)]).toEqual([11, 22, 33])
    expect(monoHead([a], 99).length).toBe(5)
    const rate = 4000
    let seed = 11
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
    const ref = new Float32Array(rate * (LAG_SECONDS + 10)).map(noise)
    const shift = Math.round(0.05 * rate)
    const main = new Float32Array(ref.length)
    for (let i = shift; i < main.length; i++) main[i] = ref[i - shift]
    const head = rate * LAG_SECONDS
    expect(findLag(monoHead([main], head), monoHead([ref], head), rate)).toBe(findLag(main, ref, rate))
    expect(findLag(monoHead([main], head), monoHead([ref], head), rate)!).toBeCloseTo(0.05, 3)
  })
  test('wav header and samples', () => {
    const buf = encodeWav([new Float32Array([0, 1, -1])], 48000)
    const v = new DataView(buf)
    expect(buf.byteLength).toBe(44 + 6)
    expect(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3))).toBe('RIFF')
    expect(v.getUint16(22, true)).toBe(1)
    expect(v.getUint32(24, true)).toBe(48000)
    expect(v.getInt16(46, true)).toBe(0x7fff)
    expect(v.getInt16(48, true)).toBe(-0x8000)
  })
})

describe('storage', () => {
  test('save, list newest first, per song, sizes, files, update, delete', async () => {
    const store = new TakeStore(memoryKV())
    let changes = 0
    store.subscribe(() => changes++)
    const a = take({ createdAt: 1000, size: 300 })
    const b = take({ createdAt: 2000, size: 500, songId: 'b2' })
    await store.save(a, new Blob(['main-a'], { type: 'audio/mp4' }), new Blob(['stems-a']))
    await store.save(b, new Blob(['main-b']), new Blob(['stems-b']))
    expect((await store.list()).map((t) => t.id)).toEqual([b.id, a.id])
    expect((await store.forSong('b1')).map((t) => t.id)).toEqual([a.id])
    expect(await (await store.file(a.id, 'main'))!.text()).toBe('main-a')
    expect(await (await store.file(a.id, 'stems'))!.text()).toBe('stems-a')
    await store.update(a.id, { offset: 25, balance: 0.7 })
    const a2 = (await store.list()).find((t) => t.id === a.id)!
    expect(a2.offset).toBe(25)
    expect(a2.balance).toBe(0.7)
    await store.remove(a.id)
    expect((await store.list()).map((t) => t.id)).toEqual([b.id])
    expect(await store.file(a.id, 'main')).toBeUndefined()
    expect(changes).toBe(4)
  })
  test('concurrent metadata changes merge and never revive deleted takes', async () => {
    const kv = memoryKV()
    const store = new TakeStore(kv)
    await kv.set('m:a', { id: 'a', offset: 0 })
    await Promise.all([store.update('a', { offset: 10 }), store.update('a', { mainLag: 0.1 })])
    expect(await kv.get('m:a')).toEqual({ id: 'a', offset: 10, mainLag: 0.1 })
    await Promise.all([store.update('a', { offset: 20 }), store.remove('a')])
    expect(await kv.keys()).toEqual([])
  })

  test('a take whose files failed to save is not listed', async () => {
    const kv = memoryKV()
    const store = new TakeStore({
      ...kv,
      set: async (k, v) => {
        if (k.startsWith('s:')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
        return kv.set(k, v)
      },
    })
    await expect(store.save(take(), new Blob(['x']), new Blob(['y']))).rejects.toThrow('full')
    expect(await store.list()).toEqual([])
    expect(await kv.keys()).toEqual([])
  })
  test('any failed save leaves no files behind', async () => {
    // the stems fail even as plain bytes (after the main file went in); the metadata fails; the main file fails
    const failures: ((k: string) => boolean)[] = [
      (k) => k.startsWith('s:'),
      (k) => k.startsWith('m:'),
      (k) => k.startsWith('a:'),
    ]
    for (const fails of failures) {
      const kv = memoryKV()
      const store = new TakeStore({
        ...kv,
        set: async (k, v) => {
          if (fails(k)) throw new Error('broken')
          return kv.set(k, v)
        },
      })
      await expect(store.save(take(), new Blob(['x']), new Blob(['y']))).rejects.toThrow('broken')
      expect(await store.list()).toEqual([])
      expect(await kv.keys()).toEqual([])
    }
  })
  test('deleting a song deletes its takes', async () => {
    const store = new TakeStore(memoryKV())
    let changes = 0
    store.subscribe(() => changes++)
    const a = take({ songId: 'b1' })
    const b = take({ songId: 'b1' })
    const c = take({ songId: 'b2' })
    for (const t of [a, b, c]) await store.save(t, new Blob(['m']), new Blob(['s']))
    changes = 0
    expect(await store.removeSong('b1')).toBe(2)
    expect((await store.list()).map((t) => t.id)).toEqual([c.id])
    expect(await store.file(a.id, 'main')).toBeUndefined()
    expect(changes).toBe(1)
    expect(await store.removeSong('nope')).toBe(0)
    expect(changes).toBe(1)
  })
  test('falls back to raw bytes when the browser cannot store blobs', async () => {
    const kv = memoryKV()
    const store = new TakeStore({
      ...kv,
      set: async (k, v) => {
        if (v instanceof Blob) throw new Error('DataCloneError')
        return kv.set(k, v)
      },
    })
    const t = take()
    await store.save(t, new Blob(['hello'], { type: 'audio/mp4' }), new Blob(['stems']))
    const f = await store.file(t.id, 'main')
    expect(await f!.text()).toBe('hello')
    expect(f!.type).toBe('audio/mp4')
  })
})

describe('webm duration', () => {
  // EBML header, Segment (unknown size), Info { TimecodeScale 1000000 }, Cluster (unknown size)
  const header = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]
  const segment = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
  const info = [0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]
  const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00]
  const file = new Uint8Array([...header, ...segment, ...info, ...cluster])

  test('adds a Duration element to Info and keeps the rest', () => {
    const out = addWebmDuration(file, 8123.5)!
    expect(out).not.toBeNull()
    expect(out.length).toBe(file.length + 7 + 11) // 8-byte size instead of 1, plus the element
    const infoAt = header.length + segment.length
    expect([...out.subarray(infoAt, infoAt + 4)]).toEqual([0x15, 0x49, 0xa9, 0x66])
    expect(out[infoAt + 4]).toBe(0x01)
    expect(out[infoAt + 11]).toBe(7 + 11) // new Info size
    const durAt = infoAt + 12 + 7
    expect([out[durAt], out[durAt + 1], out[durAt + 2]]).toEqual([0x44, 0x89, 0x88])
    expect(new DataView(out.buffer, out.byteOffset).getFloat64(durAt + 3)).toBe(8123.5)
    expect([...out.subarray(out.length - cluster.length)]).toEqual(cluster)
  })
  test('leaves files that already have a duration, or are not webm', () => {
    const once = addWebmDuration(file, 1000)!
    expect(addWebmDuration(once, 2000)).toBeNull()
    expect(addWebmDuration(new Uint8Array([0, 0, 0, 0]), 1000)).toBeNull()
  })
})
