// Record yourself over the band: the record button next to play, the takes panel, the live
// camera preview and recording messages. The panel and overlays render once, from RecordLayer.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { PlaySettings } from '../audio/engine'
import type { Song } from '../lib/ireal'
import { takes } from '../record/db'
import { maxAdjustSeconds, maxDecodeSeconds, renderTakeWav, takePlayback } from '../record/playback'
import { downloadBlob, saveFile } from '../lib/saveFile'
import { canRecord, recorder } from '../record/recorder'
import { deletedSongTakes, formatBytes, formatDuration, keyLabel, MAX_OFFSET_MS, MIN_OFFSET_MS, storageWarning, takeDate, takeFileName, type TakeMeta } from '../record/takes'
import { songById, useStore } from '../state/store'
import { composing, useDialogFocus } from './keyboard'
import './record.css'

// ---- small shared UI state (which panel is open), outside React so every button sees it ----

interface RecPrefs {
  video: boolean
  seen: boolean // saw the headphones hint and the first-time setup
}
const PREFS_KEY = 'jazzbook.record'
function loadPrefs(): RecPrefs {
  try {
    return { video: false, seen: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }
  } catch {
    return { video: false, seen: false }
  }
}

interface UiState {
  prefs: RecPrefs
  panel: { songId: string; title: string } | null
  setup: { start: (video: boolean) => void } | null
  toast: string
}
let ui: UiState = { prefs: loadPrefs(), panel: null, setup: null, toast: '' }
const uiListeners = new Set<() => void>()
function setUi(patch: Partial<UiState>) {
  ui = { ...ui, ...patch }
  if (patch.prefs) localStorage.setItem(PREFS_KEY, JSON.stringify(ui.prefs))
  uiListeners.forEach((l) => l())
}
function useUi() {
  return useSyncExternalStore(
    (l) => {
      uiListeners.add(l)
      return () => uiListeners.delete(l)
    },
    () => ui,
  )
}
/** whether the record setup sheet is open (the app closes the player sheet under it) */
export function useRecordSetupOpen() {
  return !!useUi().setup
}
function useRecorder() {
  return useSyncExternalStore(recorder.subscribe, recorder.getState)
}
function usePlayback() {
  return useSyncExternalStore(takePlayback.subscribe, takePlayback.getState)
}

/** takes of one song, and of songs no longer on this device, refreshed when they change */
function useTakes(songId: string) {
  const [all, setAll] = useState<TakeMeta[]>([])
  const deleted = useStore((s) => s.user.deleted)
  useStore((s) => s.user.songs)
  useEffect(() => {
    let live = true
    const load = async () => {
      const list = await takes.list().catch(() => [] as TakeMeta[])
      if (live) setAll(list)
    }
    void load()
    const off = takes.subscribe(() => void load())
    return () => {
      live = false
      off()
    }
  }, [])
  return {
    list: all.filter((t) => t.songId === songId),
    orphans: deletedSongTakes(all, (id) => id === songId || (!!songById(id) && !deleted[id])),
    total: all.reduce((n, t) => n + t.size, 0),
  }
}

function Range({ value, min, max, step, onChange, label, disabled }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; label: string; disabled?: boolean }) {
  const p = ((value - min) / (max - min)) * 100
  return (
    <input
      type="range"
      className="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={label}
      disabled={disabled}
      style={{ '--p': `${Math.max(0, Math.min(100, p))}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  )
}

// ---- deleting a song for good ----

/** how many takes a song has (to say so before deleting it for good) */
export async function songTakeCount(songId: string): Promise<number> {
  return (await takes.forSong(songId).catch(() => [] as TakeMeta[])).length
}
/** a song deleted for good takes its takes with it */
export async function deleteSongTakes(songId: string) {
  if (ui.panel?.songId === songId) setUi({ panel: null })
  const pb = takePlayback.state.id
  if (pb && (await takes.forSong(songId)).some((t) => t.id === pb)) takePlayback.close()
  await takes.removeSong(songId)
}
/** takes of songs that left this device (null: every take, the data was removed from this device) */
export async function deleteTakes(songIds: string[] | null) {
  const all = await takes.list()
  for (const id of new Set(all.map((t) => t.songId))) if (!songIds || songIds.includes(id)) await deleteSongTakes(id)
}

// ---- record button (in the transport, next to play) ----

export function RecordControls({ song, settings, onPlay }: { song: Song; settings: PlaySettings; onPlay: () => void }) {
  const rec = useRecorder()
  const { list, orphans } = useTakes(song.id)
  const busy = rec.status !== 'idle'
  const mine = rec.songId === song.id
  const recording = busy && mine
  const [now, setNow] = useState(0)
  const ring = useRef<HTMLSpanElement>(null)

  // elapsed time and the input level ring while recording
  useEffect(() => {
    if (rec.status !== 'recording') return
    let raf = 0
    let last = 0
    const frame = (t: number) => {
      ring.current?.style.setProperty('--lvl', String(recorder.level()))
      if (t - last > 250) {
        last = t
        setNow(performance.now())
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [rec.status])

  if (!canRecord()) return null

  const start = (video: boolean) => {
    takePlayback.pause()
    recorder.start({ song, settings, video, play: onPlay })
  }
  const onClick = () => {
    if (busy) {
      recorder.stopAll()
      return
    }
    if (!ui.prefs.seen) {
      setUi({ setup: { start } })
      return
    }
    start(ui.prefs.video)
  }
  const label = rec.status === 'recording' ? 'Stop recording' : rec.status === 'saving' ? 'Saving take' : busy ? 'Cancel recording' : 'Record yourself over the band'
  return (
    <span className="rec-controls">
      <button className={`rec-btn${recording ? ` ${rec.status}` : ''}`} onClick={onClick} disabled={rec.status === 'saving'} aria-label={label} title={label}>
        <span className="rec-ring" ref={ring} />
        {recording && rec.status === 'recording' ? <span className="rec-square" /> : <span className="rec-dot" />}
      </button>
      {recording && rec.status === 'recording' && <span className="rec-time">{formatDuration((now - rec.startedAt) / 1000)}</span>}
      {recording && (rec.status === 'starting' || rec.status === 'waiting') && <span className="rec-time muted">{rec.status === 'starting' ? 'Mic…' : 'Ready'}</span>}
      {recording && rec.status === 'saving' && <span className="rec-time muted">Saving</span>}
      {!recording && list.length + orphans.length > 0 && (
        <button className="rec-takes" onClick={() => setUi({ panel: { songId: song.id, title: song.title } })} aria-label={`Takes (${list.length})`} title="Your takes">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M4 7h11M4 12h11M4 17h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
            <path d="M17 13.5v6l4.5-3z" fill="currentColor" />
          </svg>
          {list.length > 0 && <b>{list.length}</b>}
        </button>
      )}
    </span>
  )
}

// ---- everything that floats: setup, takes panel, camera preview, messages ----

/** `songId`: the song on screen */
export function RecordLayer({ songId }: { songId: string | null }) {
  const u = useUi()
  const rec = useRecorder()

  // a finished take: open its takes, or (moved on to another song) say where it went
  useEffect(() => {
    if (!rec.saved) return
    const t = rec.saved
    if (t.songId === songId) setUi({ panel: { songId: t.songId, title: t.songTitle } })
    else setUi({ toast: `Take saved to ${t.songTitle}` })
    recorder.clearMessages()
  }, [rec.saved])
  useEffect(() => {
    if (rec.error) {
      setUi({ toast: rec.error })
      recorder.clearMessages()
    } else if (rec.notice && rec.status !== 'idle') setUi({ toast: rec.notice })
  }, [rec.error, rec.notice, rec.status])
  useEffect(() => {
    if (!u.toast) return
    const t = setTimeout(() => setUi({ toast: '' }), 5000)
    return () => clearTimeout(t)
  }, [u.toast])

  return (
    <>
      {rec.preview && <CameraPreview stream={rec.preview} />}
      {u.setup && <SetupSheet onClose={() => setUi({ setup: null })} start={u.setup.start} />}
      {u.panel && rec.status === 'idle' && <TakesPanel songId={u.panel.songId} title={u.panel.title} onClose={() => {
        takePlayback.close()
        setUi({ panel: null })
      }} />}
      {u.toast && <div className="rec-toast" role="status">{u.toast}</div>}
    </>
  )
}

function CameraPreview({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream
      void ref.current.play().catch(() => {})
    }
  }, [stream])
  return (
    <div className="rec-preview" aria-label="Camera preview">
      <video ref={ref} muted playsInline autoPlay />
      <span className="rec-preview-dot" />
    </div>
  )
}

function VideoToggle() {
  const u = useUi()
  return (
    <div className="checks">
      <label className="check rec-check">
        <input type="checkbox" checked={u.prefs.video} onChange={(e) => setUi({ prefs: { ...u.prefs, video: e.target.checked } })} />
        <span>Record video too (front camera)</span>
      </label>
    </div>
  )
}

const HEADPHONES = 'Use headphones for a clean take.'

/** Esc closes the sheet, like every other sheet (unless the sign-in window is open over it) */
function useEscape(onClose: () => void) {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !composing(e) && !e.defaultPrevented && !document.querySelector('.cl-modalBackdrop')) ref.current()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
}

function SetupSheet({ onClose, start }: { onClose: () => void; start: (video: boolean) => void }) {
  const u = useUi()
  const dialog = useDialogFocus()
  useEscape(onClose)
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet rec-setup" onClick={(e) => e.stopPropagation()} ref={dialog} role="dialog" aria-modal="true" aria-label="Record yourself">
        <div className="sheet-head">
          <h3>Record Yourself</h3>
          <button className="sheet-done" onClick={onClose}>
            Cancel
          </button>
        </div>
        <div className="sheet-body">
          <p className="rec-hint">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M4 15v-3a8 8 0 0 1 16 0v3" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <rect x="3" y="14" width="4.5" height="7" rx="1.5" fill="currentColor" />
              <rect x="16.5" y="14" width="4.5" height="7" rx="1.5" fill="currentColor" />
            </svg>
            {HEADPHONES}
          </p>
          <p className="muted small">The band counts you in and plays as usual while your mic records. Stop when you're done; takes stay on this device and are never uploaded.</p>
          <VideoToggle />
          <button
            className="btn primary wide"
            onClick={() => {
              setUi({ prefs: { ...u.prefs, seen: true }, setup: null })
              start(u.prefs.video)
            }}
          >
            Start Recording
          </button>
        </div>
      </div>
    </div>
  )
}

function canShareFiles(): boolean {
  try {
    return navigator.maxTouchPoints > 0 && !!navigator.canShare?.({ files: [new File([''], 'x.mp4', { type: 'video/mp4' })] })
  } catch {
    return false
  }
}

/** a sound-only take you adjusted: its file is the mix as you hear it, made on the device */
const needsMix = (t: TakeMeta) => !t.video && (t.offset !== 0 || t.balance !== 0.5)
/** can this device apply the sync and balance to the take (playing it or as a file) */
const adjustable = (t: TakeMeta) => t.duration <= maxAdjustSeconds()
const mixKey = (t: TakeMeta) => `${t.id}:${t.offset}:${t.balance}`

/** the file to hand out: the recorded mix, or for a sound-only take you adjusted, the mix as you hear it */
async function exportFile(t: TakeMeta): Promise<File> {
  if (needsMix(t) && adjustable(t)) return new File([await renderTakeWav(t)], takeFileName(t, 'wav'), { type: 'audio/wav' })
  const blob = await takes.file(t.id, 'main')
  if (!blob) throw new Error('missing')
  return new File([blob], takeFileName(t), { type: blob.type.split(';')[0] })
}

function TakesPanel({ songId, title, onClose }: { songId: string; title: string; onClose: () => void }) {
  const { list, orphans, total } = useTakes(songId)
  const pb = usePlayback()
  const dialog = useDialogFocus()
  useEscape(onClose)
  const [selected, setSelected] = useState<string | null>(null)
  const [quota, setQuota] = useState<number | undefined>()
  const [busy, setBusy] = useState('')
  const [url, setUrl] = useState<string | null>(null)
  const [blob, setBlob] = useState<Blob | null>(null)
  const media = useRef<HTMLVideoElement>(null)
  const share = canShareFiles()
  const stored = [...list, ...orphans].find((t) => t.id === selected) ?? list[0]
  // slider moves show (and play) at once and save a moment later, so quick key presses all count
  const [local, setLocal] = useState<{ id: string; offset: number; balance: number } | null>(null)
  const current = stored && local?.id === stored.id ? { ...stored, offset: local.offset, balance: local.balance } : stored
  const pendingSave = useRef<{ id: string; p: { offset: number; balance: number }; timer: number } | null>(null)
  const flushSave = useCallback(() => {
    const s = pendingSave.current
    if (!s) return
    clearTimeout(s.timer)
    pendingSave.current = null
    void takes.update(s.id, s.p)
  }, [])
  // another take picked, or the panel closed: save now
  useEffect(() => flushSave, [stored?.id, flushSave])

  // the adjusted file of a sound-only take, made ahead of a Share tap (iPhone lets a share start
  // only straight from a tap, so it can't wait for the mixdown)
  const [prepared, setPrepared] = useState<{ key: string; file: File } | null>(null)
  const [preparing, setPreparing] = useState('')
  const [shareAsked, setShareAsked] = useState('') // Share tapped before the file was ready
  const wanted = useRef('')
  const prepare = (t: TakeMeta) => {
    const key = mixKey(t)
    if (prepared?.key === key || wanted.current === key) return
    wanted.current = key
    setPreparing(key)
    exportFile(t)
      .then((file) => {
        if (wanted.current === key) setPrepared({ key, file })
      })
      .catch(() => {
        if (wanted.current !== key) return
        wanted.current = ''
        setShareAsked('')
        setUi({ toast: 'Could not export the take' })
      })
      .finally(() => setPreparing((k) => (k === key ? '' : k)))
  }
  const curKey = current ? mixKey(current) : ''
  const premix = !!current && share && needsMix(current) && adjustable(current)
  useEffect(() => {
    if (!premix || !current) return
    // once the sliders settle
    const t = setTimeout(() => prepare(current), 700)
    return () => clearTimeout(t)
  }, [curKey, premix])

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setQuota(e.quota)).catch(() => {})
  }, [total])

  // the selected take's recorded file, for the video (and the fallback player)
  useEffect(() => {
    if (!current) return
    let live = true
    let u: string | null = null
    void takes.file(current.id, 'main').then((b) => {
      if (!live || !b) return
      u = URL.createObjectURL(b)
      setUrl(u)
      setBlob(b)
    })
    return () => {
      live = false
      if (u) URL.revokeObjectURL(u)
      setUrl(null)
      setBlob(null)
    }
  }, [current?.id])
  useEffect(() => {
    takePlayback.attach(media.current)
    return () => takePlayback.attach(null)
  }, [url])

  const playing = pb.playing && pb.id === current?.id
  const pos = pb.id === current?.id ? pb.pos : 0
  const patch = (t: TakeMeta, p: Partial<Pick<TakeMeta, 'offset' | 'balance'>>) => {
    const next = { ...t, ...p }
    setLocal({ id: t.id, offset: next.offset, balance: next.balance })
    takePlayback.update(next)
    if (pendingSave.current && pendingSave.current.id !== t.id) flushSave()
    if (pendingSave.current) clearTimeout(pendingSave.current.timer)
    pendingSave.current = { id: t.id, p: { offset: next.offset, balance: next.balance }, timer: window.setTimeout(flushSave, 400) }
  }
  /** Share from the tap itself, never after waiting: a file not ready yet is made, then "Share now" */
  const shareNow = (t: TakeMeta) => {
    const mixed = needsMix(t) && adjustable(t)
    const f = mixed ? (prepared?.key === mixKey(t) ? prepared.file : null) : blob && new File([blob], takeFileName(t), { type: blob.type.split(';')[0] })
    if (!f) {
      setShareAsked(mixKey(t))
      prepare(t)
      return
    }
    setShareAsked('')
    navigator.share({ files: [f], title: t.songTitle }).catch((e) => {
      if ((e as { name?: string })?.name !== 'AbortError') downloadBlob(f, f.name)
    })
  }
  const download = async (t: TakeMeta) => {
    setBusy(t.id)
    try {
      const f = needsMix(t) && prepared?.key === mixKey(t) ? prepared.file : await exportFile(t)
      void saveFile(f, { label: 'Take ready' })
    } catch {
      setUi({ toast: 'Could not export the take' })
    } finally {
      setBusy('')
    }
  }
  const warn = storageWarning(total, quota)
  const row = (t: TakeMeta, gone = false) => (
    <li key={t.id} className={t.id === current?.id ? 'on' : ''}>
      <button
        className="rec-row"
        onClick={() => {
          if (t.id !== current?.id) {
            takePlayback.close()
            setSelected(t.id)
          }
        }}
      >
        <b>{gone ? t.songTitle : takeDate(t.createdAt)}</b>
        <small>
          {gone ? `${takeDate(t.createdAt)} · ` : ''}
          {keyLabel(t.key)} · {t.tempo} bpm · {formatDuration(t.duration)}
          {t.video ? ' · Video' : ''} · {formatBytes(t.size)}
        </small>
      </button>
      <button className="btn-icon" aria-label="Download take" title="Download" disabled={!!busy} onClick={() => void download(t.id === current?.id ? current : t)}>
        {busy === t.id ? (
          <span className="spinner small" />
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M12 3v12M7.5 10.5 12 15l4.5-4.5M5 20h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
      <button
        className="btn-icon danger"
        aria-label="Delete take"
        title="Delete"
        onClick={() => {
          if (!confirm('Delete this take?')) return
          if (takePlayback.state.id === t.id) takePlayback.close()
          void takes.remove(t.id)
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        </svg>
      </button>
    </li>
  )

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet rec-panel" onClick={(e) => e.stopPropagation()} ref={dialog} role="dialog" aria-modal="true" aria-label="Takes">
        <div className="sheet-head">
          <h3>
            Takes <span className="muted rec-title">{title}</span>
          </h3>
          <button className="sheet-done" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="sheet-body">
          {current ? (
            <div className="rec-player">
              <video
                key={url ?? 'none'}
                ref={media}
                className={current.video ? 'rec-video' : 'rec-video hidden'}
                src={url ?? undefined}
                playsInline
                preload="auto"
                style={current.width && current.height ? { aspectRatio: `${current.width} / ${current.height}` } : undefined}
                onClick={() => (playing ? takePlayback.pause() : void takePlayback.play(current))}
              />
              <div className="rec-transport">
                <button className="rec-play" onClick={() => (playing ? takePlayback.pause() : void takePlayback.play(current))} aria-label={playing ? 'Pause take' : 'Play take'} disabled={!url}>
                  {pb.loading && pb.id === current.id ? (
                    <span className="spinner" />
                  ) : playing ? (
                    <svg viewBox="0 0 24 24">
                      <rect x="6" y="5" width="4" height="14" rx="1" />
                      <rect x="14" y="5" width="4" height="14" rx="1" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24">
                      <path d="M7 4.5v15l12.5-7.5z" />
                    </svg>
                  )}
                </button>
                <Range label="Position" min={0} max={Math.max(0.1, current.duration)} step={0.1} value={Math.min(pos, current.duration)} onChange={(v) => takePlayback.seek(current, v)} />
                <span className="rec-clock">
                  {formatDuration(pos)} / {formatDuration(current.duration)}
                </span>
                {share &&
                  (shareAsked === curKey && preparing !== curKey && prepared?.key === curKey ? (
                    <button className="btn small primary rec-share-now" onClick={() => shareNow(current)}>
                      Share now
                    </button>
                  ) : shareAsked === curKey ? (
                    <button className="btn small rec-share-now" disabled>
                      <span className="spinner small" /> Preparing…
                    </button>
                  ) : (
                    <button className="btn-icon" aria-label="Share take" title="Share (save to Photos, send, post)" disabled={!!busy || !blob} onClick={() => shareNow(current)}>
                      <svg viewBox="0 0 24 24" aria-hidden>
                        <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                      </svg>
                    </button>
                  ))}
              </div>
              <div className="rec-slider">
                <span>Band</span>
                <Range label="Balance between the band and you" min={0} max={1} step={0.05} value={current.balance} disabled={!adjustable(current)} onChange={(v) => patch(current, { balance: v })} />
                <span>You</span>
              </div>
              <div className="rec-slider">
                <span title="Move right if you sound late against the band">Sync</span>
                <Range label="Sync offset in milliseconds" min={MIN_OFFSET_MS} max={MAX_OFFSET_MS} step={5} value={current.offset} disabled={!adjustable(current)} onChange={(v) => patch(current, { offset: v })} />
                <span className="rec-ms">
                  {current.offset > 0 ? '+' : ''}
                  {current.offset} ms
                </span>
                <button className="btn small" disabled={!adjustable(current) || (current.offset === 0 && current.balance === 0.5)} onClick={() => patch(current, { offset: 0, balance: 0.5 })}>
                  Reset
                </button>
              </div>
              <p className="muted small">
                {!adjustable(current)
                  ? 'This take is too long to adjust on this device, so it plays and shares as recorded.'
                  : `Sounding late? Slide Sync right. Already corrected by ${Math.round(current.latency * 1000)} ms when recorded.`}
                {adjustable(current) && current.duration > maxDecodeSeconds() ? ' A take this long plays as recorded here; Sync and Balance apply to the downloaded file.' : ''}
                {current.video && (current.offset !== 0 || current.balance !== 0.5) ? ' Video files keep the recorded mix.' : ''}
              </p>
            </div>
          ) : (
            <p className="muted">No takes for this song yet. Press the red button next to play to record one.</p>
          )}
          {list.length > 0 && <ul className="rec-list">{list.map((t) => row(t))}</ul>}
          {orphans.length > 0 && (
            <>
              <h4 className="rec-gone">Recordings of deleted songs</h4>
              <ul className="rec-list">{orphans.map((t) => row(t, true))}</ul>
            </>
          )}
          <hr />
          <VideoToggle />
          <p className="muted small">
            {HEADPHONES} Takes stay on this device and are never uploaded. All takes: {formatBytes(total)}
            {quota ? ` of ${formatBytes(quota)} available` : ''}.
          </p>
          {warn && <p className="rec-warn">{warn}</p>}
        </div>
      </div>
    </div>
  )
}
