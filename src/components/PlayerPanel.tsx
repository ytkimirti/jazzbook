import { useEffect, useState, type CSSProperties } from 'react'
import { CLICK_SOUNDS, type ClickSound } from '../audio/drums'
import { effectiveTempo, INSTRUMENTS, player, practiceTempoRamp, RANDOM_KEY, renderMidi, renderWav, resolveStyle, type PlaySettings, type Visual } from '../audio/engine'
import { STYLES, styleFor, type Track } from '../audio/styles'
import { MAJOR_KEYS, MINOR_KEYS, instrumentShift, keyRoot, prettyKey, transposeKey } from '../lib/chords'
import type { Song } from '../lib/ireal'
import { saveFile } from '../lib/saveFile'
import { useStore } from '../state/store'
import { RecordControls } from './Record'

function TempoInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const v = Math.round(Number(draft))
    if (draft !== null && v >= 20 && v <= 400) onCommit(v)
    setDraft(null)
  }
  return (
    <input
      type="number"
      inputMode="numeric"
      value={draft ?? value}
      min={20}
      max={400}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
      aria-label="Tempo"
    />
  )
}

/** Slider whose filled part is drawn in the accent color, like a native macOS slider. */
function Range({ value, min = 0, max = 1, step = 0.01, onChange, label }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; label: string }) {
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
      style={{ '--p': `${Math.max(0, Math.min(100, p))}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  )
}

/** Small up/down arrows next to a number, like a macOS stepper. */
function UpDown({ onUp, onDown, up, down }: { onUp: () => void; onDown: () => void; up: string; down: string }) {
  return (
    <span className="updown">
      <button onClick={onUp} aria-label={up}>
        <svg viewBox="0 0 12 8">
          <path d="M2 6.5 6 2.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button onClick={onDown} aria-label={down}>
        <svg viewBox="0 0 12 8">
          <path d="M2 1.5 6 5.5l4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </span>
  )
}

export function usePlayerState() {
  const [s, setS] = useState<{ v: Visual | null; playing: boolean; loading: boolean }>({ v: null, playing: false, loading: false })
  useEffect(() => player.subscribe((v, playing, loading) => setS({ v, playing, loading })), [])
  return s
}

const TRACKS: { id: Track; name: string }[] = [
  { id: 'chords', name: 'Chords' },
  { id: 'pad', name: 'Pad' },
  { id: 'bass', name: 'Bass' },
  { id: 'drums', name: 'Drums' },
]

const PRACTICE_TEMPO = [
  { v: 'off', n: 'Off' },
  { v: 'up', n: 'Speed up' },
  { v: 'down', n: 'Slow down' },
  { v: 'updown', n: 'Up and back down' },
] as const

/** a practice tempo ramp in words, like "120, 140, 160, 140, 120" or "120 to 200 and back" */
function tempoRamp(base: number, s: PlaySettings): string {
  const { tempos: ts, more } = practiceTempoRamp(base, s)
  const top = Math.max(...ts)
  const last = ts[ts.length - 1]
  if (ts.length > 5) return `${ts[0]} to ${top}${last === ts[0] ? ' and back' : last < top ? ` and back to ${last}` : ''}`
  return ts.join(', ') + (more ? '…' : '')
}

const PRACTICE_TRANSPOSE = [
  { v: 0, n: 'Off' },
  { v: 1, n: 'Up ½ step' },
  { v: -1, n: 'Down ½ step' },
  { v: 2, n: 'Up whole step' },
  { v: -2, n: 'Down whole step' },
  { v: 3, n: 'Up minor 3rd' },
  { v: 4, n: 'Up major 3rd' },
  { v: 5, n: 'Up 4th (cycle)' },
  { v: -5, n: 'Down 4th (up 5th)' },
  { v: 6, n: 'Tritone' },
  { v: RANDOM_KEY, n: 'Random key' },
]

function download(blob: Blob, name: string, label: string) {
  void saveFile(new File([blob], name, { type: blob.type }), { label })
}

export interface PlayerProps {
  song: Song
  settings: PlaySettings
  onChange: (s: Partial<PlaySettings>, rebuild: boolean) => void
  onPlay: () => void
  onStop: () => void
  playing: boolean
  loading: boolean
  visual: Visual | null
  full?: boolean
}

/** one labeled row of the player: the label on the left, the control filling the rest */
function Row({ label, sub, children, title, stack }: { label: React.ReactNode; sub?: string; children: React.ReactNode; title?: string; stack?: boolean }) {
  return (
    <div className={`prow${stack ? ' stack' : ''}`} title={title}>
      <span className="prow-label">
        {label}
        {sub && <small>{sub}</small>}
      </span>
      {children}
    </div>
  )
}

function Group({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="pgroup">
      <h4>
        {title}
        {action}
      </h4>
      {children}
    </section>
  )
}

function Check({ checked, onChange, children, title, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; title?: string; disabled?: boolean }) {
  return (
    <label className="check" title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

export function Transport({ song, settings, onChange, onPlay, onStop, playing, loading, visual }: PlayerProps) {
  const tempo = effectiveTempo(song, settings)
  // the key in the reader's written pitch, like the chart (the band plays concert pitch)
  const written = instrumentShift(useStore((s) => s.prefs.instrument))
  const shift = playing && visual ? visual.transpose - settings.transpose : 0
  const key = transposeKey(song.key || 'C', settings.transpose + shift + written)
  const minor = keyRoot(song.key || 'C').minor
  const keys = minor ? MINOR_KEYS : MAJOR_KEYS
  const shownTempo = visual && playing ? Math.round(visual.tempo) : tempo
  const setTempo = (v: number) => {
    if (v !== shownTempo) onChange({ tempo: v }, true)
  }
  return (
    <div className="transport">
      <div className="transport-buttons">
        <div className="chorus-info">{playing && visual ? (visual.intro ? 'Intro' : visual.order < 0 ? `Count-in ${visual.beat + 1}` : visual.loop ? `Loop ${visual.chorus + 1}` : `Chorus ${visual.chorus + 1}${settings.repeats ? `/${settings.repeats}` : ''}${visual.trade ? ' · Drums' : ''}`) : ''}</div>
        <button className={`tp-play${playing ? ' on' : ''}`} onClick={playing ? onStop : onPlay} aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'}>
          {loading ? (
            <span className="spinner" />
          ) : playing ? (
            <svg viewBox="0 0 24 24">
              <rect x="6" y="6" width="12" height="12" rx="1.5" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24">
              <path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.9-6.8a.8.8 0 0 0 0-1.4L9.2 4.5a.8.8 0 0 0-1.2.7z" />
            </svg>
          )}
        </button>
        <RecordControls song={song} settings={settings} onPlay={onPlay} />
      </div>
      <div className="steppers">
        <div className="stepper">
          <b className="stepper-num" title={settings.repeats ? undefined : 'Until stopped'}>{settings.repeats || '∞'}</b>
          {/* past 99 (or one more than you need) it plays until stopped */}
          <UpDown
            up="More repeats"
            down="Fewer repeats"
            onUp={() => onChange({ repeats: settings.repeats && settings.repeats < 99 ? settings.repeats + 1 : 0 }, true)}
            onDown={() => onChange({ repeats: settings.repeats ? Math.max(1, settings.repeats - 1) : 99 }, true)}
          />
          <small>Repeats</small>
        </div>
        <div className="stepper">
          <span className="stepper-num">
            <TempoInput value={shownTempo} onCommit={setTempo} />
          </span>
          <UpDown up="Faster" down="Slower" onUp={() => setTempo(Math.min(400, shownTempo + 5))} onDown={() => setTempo(Math.max(20, shownTempo - 5))} />
          <small>Tempo</small>
        </div>
        <label className="stepper key">
          <select
            className="stepper-num"
            value={keys.find((k) => keyRoot(k).pc === keyRoot(key).pc) ?? ''}
            onChange={(e) => {
              const target = e.target.value
              let d = (((keyRoot(target).pc - written - shift - keyRoot(song.key || 'C').pc) % 12) + 12) % 12
              if (d > 6) d -= 12
              onChange({ transpose: d }, true)
            }}
            aria-label="Key"
          >
            {keys.map((k) => (
              <option key={k} value={k}>
                {prettyKey(k)}
              </option>
            ))}
          </select>
          <small>Key</small>
        </label>
      </div>
    </div>
  )
}

export function PlayerPanel(props: PlayerProps) {
  const { song, settings, onChange } = props
  const style = resolveStyle(song, settings)
  const songStyle = styleFor(song.groove, song.style)
  const [exporting, setExporting] = useState('')
  const groups = [...new Set(STYLES.map((s) => s.group))]
  const instFor = (t: Track) => {
    const v = settings.instruments[t]
    if (v) return v
    if (t === 'chords') return style.chords
    if (t === 'bass') return style.bass
    if (t === 'pad') return style.pad || 'off'
    return 'kit'
  }
  return (
    <div className="player">
      <Transport {...props} />
      <Group title="Band">
        <Row label="Style" sub={settings.style ? undefined : 'song default'} stack>
          <select
            className="popup"
            aria-label="Style"
            value={settings.style || ''}
            onChange={(e) => onChange({ style: e.target.value, instruments: { chords: '', pad: '', bass: '', drums: settings.instruments.drums === 'off' ? 'off' : '' } }, true)}
          >
            <optgroup label="Song default">
              <option value="">
                {songStyle.group} · {songStyle.name}
              </option>
            </optgroup>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {STYLES.filter((s) => s.group === g).map((s) => (
                  <option key={s.id} value={s.id}>
                    {g} · {s.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Row>
        <Row label="Bar length">
          <div className="seg-group">
            {([0.5, 1, 2] as const).map((b) => (
              <button key={b} className={settings.barLength === b ? 'on' : ''} onClick={() => onChange({ barLength: b }, true)}>
                {b === 0.5 ? 'Half' : b === 1 ? 'Normal' : 'Double'}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Comping" stack title="How often the piano plays in the swing styles. Long notes: each chord once, held until the next one">
          <div className="seg-group fit">
            {(['sparse', 'normal', 'busy', 'long'] as const).map((c) => (
              <button key={c} className={settings.comping === c ? 'on' : ''} onClick={() => onChange({ comping: c }, true)}>
                {c === 'long' ? 'Long notes' : c[0].toUpperCase() + c.slice(1)}
              </button>
            ))}
          </div>
        </Row>
      </Group>
      <Group
        title="Mix"
        action={
          <button
            className="link"
            aria-label="Reset band and mix"
            title="Back to the song's style and the default instruments and levels"
            onClick={() =>
              onChange(
                {
                  instruments: { chords: '', pad: '', bass: '', drums: '' },
                  volumes: { chords: 0.75, pad: 0.6, bass: 0.85, drums: 0.7 },
                  reverb: 0.2,
                  style: '',
                  barLength: 1,
                },
                true,
              )
            }
          >
            Reset
          </button>
        }
      >
        <Row label="Volume">
          <Range label="Volume" value={settings.master} onChange={(v) => onChange({ master: v }, false)} />
        </Row>
        {TRACKS.map((t) => (
          <div className={`prow mixer-row${instFor(t.id) === 'off' ? ' off' : ''}`} key={t.id}>
            <select className="popup" value={instFor(t.id)} onChange={(e) => onChange({ instruments: { ...settings.instruments, [t.id]: e.target.value } }, true)} aria-label={t.name}>
              {t.id === 'drums' ? (
                <option value="kit">Drums</option>
              ) : (
                Object.entries(INSTRUMENTS)
                  .filter(([, d]) => d.tracks.includes(t.id))
                  .map(([id, d]) => (
                    <option key={id} value={id}>
                      {d.name}
                    </option>
                  ))
              )}
              <option value="off">{t.name}: Off</option>
            </select>
            <Range label={`${t.name} volume`} value={settings.volumes[t.id]} onChange={(v) => onChange({ volumes: { ...settings.volumes, [t.id]: v } }, false)} />
          </div>
        ))}
        <Row label="Reverb">
          <Range label="Reverb" max={0.8} value={settings.reverb} onChange={(v) => onChange({ reverb: v }, false)} />
        </Row>
      </Group>
      <Group title="Playback">
        <Row label="Metronome">
          <select
            className="popup"
            aria-label="Metronome"
            value={!settings.metronome ? 'off' : settings.clickBackbeat ? '24' : 'all'}
            onChange={(e) => onChange({ metronome: e.target.value !== 'off', clickBackbeat: e.target.value === '24' }, true)}
          >
            <option value="off">Off</option>
            <option value="all">Every beat</option>
            <option value="24">On 2 and 4</option>
          </select>
        </Row>
        <div className="checks">
          <Check checked={settings.rich} onChange={(v) => onChange({ rich: v }, true)}>
            Embellished chords
          </Check>
          <Check checked={settings.repeats === 0} onChange={(v) => onChange({ repeats: v ? 0 : 3 }, true)}>
            Play until stopped
          </Check>
        </div>
      </Group>
      <Group title="Arrangement">
        <div className="checks">
          <Check checked={settings.arrange} onChange={(v) => onChange({ arrange: v }, true)} title="A lighter first chorus, solos that build, the last head and a final chord">
            Band arrangement
          </Check>
          <Check checked={settings.intro} onChange={(v) => onChange({ intro: v }, false)} title="The band plays the last four bars in before the head">
            Intro
          </Check>
          <Check checked={settings.trade4} disabled={!settings.arrange} onChange={(v) => onChange({ trade4: v }, true)} title="Four bars you, four bars drums, in every solo chorus between the first and last head (3 or more choruses)">
            Trade fours with drums
          </Check>
          <Check checked={settings.twoFeel} disabled={!settings.arrange} onChange={(v) => onChange({ twoFeel: v }, true)} title="In swing, the bass plays half notes through the head and walks from the solos">
            Head in two
          </Check>
        </div>
      </Group>
      <Group title="Practice">
        <Row label="Tempo" sub={settings.practiceTempo > 0 ? tempoRamp(effectiveTempo(song, settings), settings) : undefined}>
          <select
            className="popup"
            aria-label="Tempo each chorus"
            value={settings.practiceTempo > 0 ? settings.practiceTempoMode : 'off'}
            onChange={(e) => {
              const v = e.target.value as PlaySettings['practiceTempoMode'] | 'off'
              onChange(v === 'off' ? { practiceTempo: 0 } : { practiceTempoMode: v, practiceTempo: settings.practiceTempo || settings.practiceTempoStep || 5 }, true)
            }}
          >
            {PRACTICE_TEMPO.map((p) => (
              <option key={p.v} value={p.v}>
                {p.n}
              </option>
            ))}
          </select>
        </Row>
        {settings.practiceTempo > 0 && (
          <Row label="Step" sub={`${settings.practiceTempo} bpm a chorus`}>
            <Range label="Tempo step each chorus" min={1} max={20} step={1} value={settings.practiceTempo} onChange={(v) => onChange({ practiceTempo: v, practiceTempoStep: v }, true)} />
          </Row>
        )}
        {settings.practiceTempo > 0 && settings.practiceTempoMode === 'updown' && (
          <Row label="Choruses up">
            <select className="popup" aria-label="Choruses up" value={settings.practiceTempoUp} onChange={(e) => onChange({ practiceTempoUp: Number(e.target.value) }, true)}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Row>
        )}
        <Row label="Change key" sub={settings.practiceTranspose ? 'Each chorus' : undefined}>
          <select className="popup" value={settings.practiceTranspose} onChange={(e) => onChange({ practiceTranspose: Number(e.target.value) }, true)} aria-label="Change key each chorus">
            {PRACTICE_TRANSPOSE.map((p) => (
              <option key={p.v} value={p.v}>
                {p.n}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <Group title="Count-in and click">
        <Row label="Length">
          <select className="popup" value={settings.countIn} onChange={(e) => onChange({ countIn: e.target.value as PlaySettings['countIn'] }, false)} aria-label="Count-in length">
            <option value="off">Off</option>
            <option value="1">1 bar</option>
            <option value="2">2 bars</option>
          </select>
        </Row>
        <Row label="Count-in volume">
          <Range label="Count-in volume" value={settings.countInVolume} onChange={(v) => onChange({ countInVolume: v }, false)} />
        </Row>
        <Row label="Beat 1">
          <select className="popup" aria-label="Beat 1 sound" value={settings.click1} onChange={(e) => onChange({ click1: e.target.value as ClickSound }, false)}>
            {CLICK_SOUNDS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Other beats">
          <select className="popup" aria-label="Other beats sound" value={settings.click2} onChange={(e) => onChange({ click2: e.target.value as ClickSound }, false)}>
            {CLICK_SOUNDS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <Group title="Export">
        <div className="two">
          <button
            className="btn"
            disabled={!!exporting}
            onClick={async () => {
              setExporting('Rendering…')
              try {
                download(await renderWav(song, settings), `${song.title}.wav`, 'Audio ready')
              } catch {
                alert('Audio export failed. Try fewer repeats, or check your connection for the sounds.')
              } finally {
                setExporting('')
              }
            }}
          >
            {exporting || 'Audio (WAV)'}
          </button>
          <button className="btn" onClick={() => download(renderMidi(song, settings), `${song.title}.mid`, 'MIDI ready')}>
            MIDI
          </button>
        </div>
      </Group>
    </div>
  )
}
