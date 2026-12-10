// Records you (and optionally your camera) over the band.
//
// Sync: the band and your mic meet in the player's own AudioContext. The band is tapped from
// the player's bus and delayed by the measured round trip (output + input latency), so it
// lines up with what you played on hearing it. Two recorders run off that graph:
//  - main: band + you mixed (and the camera), the file you download or share
//  - stems: two channels, band left and you right, encoded together so they stay sample-locked;
//    the takes panel plays these so the balance and the sync slider can fix things afterwards.
import { effectiveTempo, player, type PlaySettings } from '../audio/engine'
import { transposeKey } from '../lib/chords'
import { saveFile, sharesFiles } from '../lib/saveFile'
import type { Song } from '../lib/ireal'
import { takes } from './db'
import { isAppleWebKit, makeTake, MAX_TAKE_SECONDS, mediaErrorMessage, pickMime, roundTripLatency, takeFileName, type TakeMeta } from './takes'
import { fixWebmDuration } from './webm'

export type RecStatus = 'idle' | 'starting' | 'waiting' | 'recording' | 'saving'

export interface RecState {
  status: RecStatus
  video: boolean
  songId: string | null
  startedAt: number // performance.now() when the recorders started
  preview: MediaStream | null // camera, for the live preview
  error: string
  notice: string
  saved: TakeMeta | null // the take saved last
}

interface Session {
  token: number
  song: Song
  settings: PlaySettings
  video: boolean
  stream: MediaStream | null
  ctx: AudioContext
  nodes: AudioNode[]
  bandIn: GainNode | null
  analyser: AnalyserNode | null
  main: MediaRecorder | null
  stems: MediaRecorder | null
  mainChunks: Blob[]
  stemsChunks: Blob[]
  mainMime: string
  stemsMime: string
  latency: number
  started: boolean
  finishing: boolean
  createdAt: number
  unsubPlayer: (() => void) | null
  timers: number[]
}

type AudioSessionNav = Navigator & { audioSession?: { type: string } }

function setAudioSession(type: 'playback' | 'play-and-record') {
  const nav = navigator as AudioSessionNav
  try {
    if (nav.audioSession) nav.audioSession.type = type
  } catch {
    // older WebKit: read-only or missing
  }
}

function stopRecorder(r: MediaRecorder | null): Promise<void> {
  if (!r || r.state === 'inactive') return Promise.resolve()
  return new Promise((res) => {
    const t = setTimeout(res, 4000)
    r.addEventListener(
      'stop',
      () => {
        clearTimeout(t)
        res()
      },
      { once: true },
    )
    try {
      r.requestData()
    } catch {
      // not recording
    }
    r.stop()
  })
}

export function canRecord(): boolean {
  return typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined'
}

const IDLE: RecState = { status: 'idle', video: false, songId: null, startedAt: 0, preview: null, error: '', notice: '', saved: null }

export class Recorder {
  state: RecState = IDLE
  private listeners = new Set<() => void>()
  private session: Session | null = null
  private token = 0
  private askedPersist = false
  private levelBuf: Float32Array<ArrayBuffer> | null = null

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  getState = () => this.state
  private set(patch: Partial<RecState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }
  clearMessages() {
    if (this.state.error || this.state.notice || this.state.saved) this.set({ error: '', notice: '', saved: null })
  }

  /** your input level right now, 0 to 1 (for the meter) */
  level(): number {
    const a = this.session?.analyser
    if (!a) return 0
    if (this.levelBuf?.length !== a.fftSize) this.levelBuf = new Float32Array(a.fftSize)
    const buf = this.levelBuf
    a.getFloatTimeDomainData(buf)
    let peak = 0
    for (const v of buf) peak = Math.max(peak, Math.abs(v))
    return Math.min(1, peak)
  }

  /**
   * Start a take: ask for the mic (and camera), then start the band with `play` (count-in and
   * all) and record from the moment it starts until the band stops. Call from a tap: it unlocks
   * audio synchronously before the permission prompt.
   */
  start(opts: { song: Song; settings: PlaySettings; video: boolean; play: () => void }) {
    if (this.state.status !== 'idle') return
    if (!canRecord()) {
      this.set({ error: 'This browser cannot record. Try Safari or Chrome.', notice: '', saved: null })
      return
    }
    // inside the tap: wake the audio (iOS only allows this in a gesture)
    const ctx = player.ensureCtx()
    try {
      const silent = ctx.createBufferSource()
      silent.buffer = ctx.createBuffer(1, 1, 22050)
      silent.connect(ctx.destination)
      silent.start()
    } catch {
      // fine without
    }
    if (player.playing) player.stop()
    setAudioSession('play-and-record')
    const token = ++this.token
    const s: Session = {
      token,
      song: opts.song,
      settings: opts.settings,
      video: opts.video,
      stream: null,
      ctx,
      nodes: [],
      bandIn: null,
      analyser: null,
      main: null,
      stems: null,
      mainChunks: [],
      stemsChunks: [],
      mainMime: '',
      stemsMime: '',
      latency: 0,
      started: false,
      finishing: false,
      createdAt: Date.now(),
      unsubPlayer: null,
      timers: [],
    }
    this.session = s
    // record from when the band starts until it stops; a stop before that (another song picked
    // while the permission prompt is up) cancels
    s.unsubPlayer = player.subscribe((_v, playing, loading) => {
      if (!playing) void this.finish(s)
      else if (!loading && !s.started && s.main) this.begin(s)
    })
    this.set({ status: 'starting', video: opts.video, songId: opts.song.id, error: '', notice: '', saved: null, preview: null })
    void this.open(s, opts.play)
  }

  private async open(s: Session, play: () => void) {
    // raw sound for music: no echo cancelling, noise gate or auto gain pumping the band
    const audio: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    const video: MediaTrackConstraints = { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: s.video ? video : false })
    } catch (e) {
      const name = (e as { name?: string })?.name
      // no camera (or it's busy): record the sound alone rather than nothing
      if (s.video && (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError')) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio })
          s.video = false
          this.set({ video: false, notice: 'No camera available, recording sound only' })
        } catch (e2) {
          return this.fail(s, mediaErrorMessage(e2, false))
        }
      } else return this.fail(s, mediaErrorMessage(e, s.video))
    }
    s.stream = stream
    if (s.token !== this.token) return this.cleanup(s)
    const ctx = s.ctx
    if (ctx.state !== 'running') {
      // iOS can pause the audio while the permission prompt is up
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1000))])
    }
    if (s.token !== this.token) return this.cleanup(s)
    if (!player.bus) return this.fail(s, 'Audio is not ready, try again')

    try {
      const micTrack = stream.getAudioTracks()[0]
      const mic = ctx.createMediaStreamSource(new MediaStream([micTrack]))
      const inputLatency = (micTrack.getSettings() as MediaTrackSettings & { latency?: number }).latency
      s.latency = roundTripLatency({ baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency, inputLatency })

      const bandIn = ctx.createGain()
      player.bus.connect(bandIn)
      s.bandIn = bandIn
      const delay = ctx.createDelay(1)
      delay.delayTime.value = s.latency
      bandIn.connect(delay)

      // main mix (stereo band, you in the middle), with a limiter so a loud horn doesn't clip the file
      const mixDest = ctx.createMediaStreamDestination()
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -3
      limiter.knee.value = 0
      limiter.ratio.value = 20
      limiter.attack.value = 0.002
      limiter.release.value = 0.1
      delay.connect(limiter)
      mic.connect(limiter)
      limiter.connect(mixDest)

      // stems: band summed to mono on the left, you on the right
      const mono = () => {
        const g = ctx.createGain()
        g.channelCount = 1
        g.channelCountMode = 'explicit'
        g.channelInterpretation = 'speakers'
        return g
      }
      const bandMono = mono()
      const micMono = mono()
      delay.connect(bandMono)
      mic.connect(micMono)
      const merger = ctx.createChannelMerger(2)
      bandMono.connect(merger, 0, 0)
      micMono.connect(merger, 0, 1)
      const stemsDest = ctx.createMediaStreamDestination()
      stemsDest.channelCount = 2
      merger.connect(stemsDest)

      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      mic.connect(analyser)
      s.analyser = analyser
      s.nodes = [mic, bandIn, delay, limiter, mixDest, bandMono, micMono, merger, stemsDest, analyser]

      const preferMp4 = isAppleWebKit(navigator.userAgent, navigator.maxTouchPoints)
      const supported = (t: string) => MediaRecorder.isTypeSupported(t)
      s.mainMime = pickMime(s.video, supported, preferMp4)
      s.stemsMime = pickMime(false, supported, preferMp4)
      const mainStream = new MediaStream([...mixDest.stream.getAudioTracks(), ...(s.video ? stream.getVideoTracks() : [])])
      s.main = new MediaRecorder(mainStream, {
        ...(s.mainMime ? { mimeType: s.mainMime } : {}),
        audioBitsPerSecond: 160_000,
        ...(s.video ? { videoBitsPerSecond: 2_500_000 } : {}),
      })
      s.stems = new MediaRecorder(stemsDest.stream, { ...(s.stemsMime ? { mimeType: s.stemsMime } : {}), audioBitsPerSecond: 192_000 })
      s.main.ondataavailable = (e) => e.data.size && s.mainChunks.push(e.data)
      s.stems.ondataavailable = (e) => e.data.size && s.stemsChunks.push(e.data)
      s.main.onerror = () => void this.finish(s)
    } catch {
      return this.fail(s, 'Recording is not supported in this browser')
    }

    // the mic or camera going away (unplugged, taken by a call, page sent to the background on iOS)
    for (const t of stream.getTracks()) t.addEventListener('ended', () => void this.finish(s))

    this.set({ status: 'waiting', preview: s.video ? new MediaStream(stream.getVideoTracks()) : null })
    play()
  }

  private begin(s: Session) {
    if (s.token !== this.token || !s.main || !s.stems) return
    try {
      s.main.start(1000)
      s.stems.start(1000)
    } catch {
      void this.fail(s, 'Could not start recording')
      player.stop()
      return
    }
    s.started = true
    // video piles up in memory fast on a phone, so it gets half as long
    s.timers.push(window.setTimeout(() => this.stopAll(), (s.video ? MAX_TAKE_SECONDS / 2 : MAX_TAKE_SECONDS) * 1000))
    this.set({ status: 'recording', startedAt: performance.now() })
  }

  /** stop the band and the take (the take saves) */
  stopAll() {
    const s = this.session
    if (!s) return
    if (player.playing) player.stop() // the player listener finishes the take
    void this.finish(s)
  }

  private async finish(s: Session) {
    if (s.finishing || this.session !== s) return
    s.finishing = true
    s.unsubPlayer?.()
    s.unsubPlayer = null
    if (!s.started) {
      this.token++
      this.cleanup(s)
      this.session = null
      this.set({ ...IDLE, error: this.state.error, notice: this.state.notice })
      return
    }
    const duration = (performance.now() - this.state.startedAt) / 1000
    this.set({ status: 'saving', preview: null })
    await Promise.all([stopRecorder(s.main), stopRecorder(s.stems)])
    const videoSettings = s.video ? s.stream?.getVideoTracks()[0]?.getSettings() : undefined
    this.cleanup(s)
    const mainType = s.main?.mimeType || s.mainMime || (s.video ? 'video/webm' : 'audio/webm')
    const stemsType = s.stems?.mimeType || s.stemsMime || 'audio/webm'
    let main = new Blob(s.mainChunks, { type: mainType })
    let stems = new Blob(s.stemsChunks, { type: stemsType })
    this.session = null
    if (!main.size || !stems.size || duration < 1) {
      this.set({ ...IDLE, error: duration < 1 ? '' : 'Nothing was recorded' })
      return
    }
    main = await fixWebmDuration(main, duration)
    stems = await fixWebmDuration(stems, duration)
    const meta = makeTake({
      songId: s.song.id,
      songTitle: s.song.title,
      createdAt: s.createdAt,
      duration,
      tempo: effectiveTempo(s.song, s.settings),
      key: transposeKey(s.song.key || 'C', s.settings.transpose),
      video: s.video,
      mime: mainType,
      stemsMime: stemsType,
      size: main.size + stems.size,
      latency: s.latency,
      width: videoSettings?.width,
      height: videoSettings?.height,
    })
    try {
      await takes.save(meta, main, stems)
      this.set({ ...IDLE, saved: meta, notice: this.state.notice })
      this.askPersist()
    } catch {
      // keep the take anyway: hand it over as a file
      const file = new File([main], takeFileName(meta), { type: main.type.split(';')[0] })
      const viaShare = sharesFiles(file.type)
      void saveFile(file, { label: 'No room to keep this take', keep: true })
      // on the share sheet, the bar with the Share button says it (a message here would cover it)
      this.set({ ...IDLE, error: viaShare ? '' : 'Not enough space to keep the take here, so it was downloaded instead' })
    }
  }

  private fail(s: Session, msg: string) {
    if (this.session === s) {
      this.token++
      this.session = null
      this.set({ ...IDLE, error: msg })
    }
    this.cleanup(s)
  }

  private cleanup(s: Session) {
    s.unsubPlayer?.()
    s.unsubPlayer = null
    for (const t of s.timers) clearTimeout(t)
    s.timers = []
    for (const r of [s.main, s.stems]) {
      try {
        if (r && r.state !== 'inactive') r.stop()
      } catch {
        // already stopped
      }
    }
    s.stream?.getTracks().forEach((t) => t.stop())
    if (s.bandIn && player.bus) {
      try {
        player.bus.disconnect(s.bandIn)
      } catch {
        // already disconnected
      }
    }
    for (const n of s.nodes) n.disconnect()
    s.nodes = []
    s.analyser = null
    // a cancelled take cleaning up late (its permission prompt answered after a new take began)
    // must not switch the audio session back to playback under the take now recording
    if (!this.session || this.session.token === s.token) setAudioSession('playback')
  }

  /** ask the browser not to clear the takes when space runs low (Safari otherwise may after weeks unused) */
  private askPersist() {
    if (this.askedPersist || /Firefox\//.test(navigator.userAgent)) return
    this.askedPersist = true
    void navigator.storage?.persist?.().catch(() => {})
  }
}

export const recorder = new Recorder()

// closing or reloading the page mid-take: save what there is (best effort)
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => recorder.stopAll())
