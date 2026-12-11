import { useEffect, useMemo, useRef, useState } from 'react'
import { STYLES } from '../audio/styles'
import { serializeMusic } from '../lib/chart'
import { MAJOR_KEYS, MINOR_KEYS, type Spelling } from '../lib/chords'
import type { Song } from '../lib/ireal'
import { musicToText, textToCells } from '../lib/textchart'
import { composing, useDialogFocus } from './keyboard'
import { ChartView } from './ChartView'

interface Props {
  song: Song
  onSave: (s: Song, original: Song) => Promise<void>
  dirtyRef: { current: boolean | 'saving' }
  onCancel: () => void
  notation: 'symbols' | 'text'
  spelling: Spelling
}

const ROOTS = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const ACC = ['b', '#']
const QUALS = ['maj7', 'm7', '7', 'm7b5', 'dim7', '6', 'm6', 'sus', '7sus', '9', '13', '7b9', '7#9', '7#11', '7alt', 'maj7#11', 'mMaj7', '+', 'm', '69', 'add9', '/']
// what it types, its tooltip, and a label when the typed text is not a good one
const MARKS: [string, string, string?][] = [
  ['|', 'bar'],
  ['||', 'double bar'],
  ['|]', 'final bar'],
  ['{', 'repeat start'],
  ['}', 'repeat end'],
  ['1.', '1st ending'],
  ['2.', '2nd ending'],
  ['%', 'repeat measure'],
  ['/', 'beat that keeps the chord'],
  ['N.C.', 'no chord'],
  ['[A]', 'section A'],
  ['[B]', 'section B'],
  ['[C]', 'section C'],
  ['[Intro]', 'intro'],
  ['3/4', '3/4 time'],
  ['4/4', '4/4 time'],
  ['Q', 'coda'],
  ['S', 'segno'],
  ['"D.C. al Coda"', 'D.C. al Coda', 'D.C. al Coda'],
  ['"D.S. al Coda"', 'D.S. al Coda', 'D.S. al Coda'],
  ['"Fine"', 'Fine', 'Fine'],
  ['⏎', 'new line'],
]

export function Editor({ song: initial, dirtyRef, onSave, onCancel, notation, spelling }: Props) {
  // Keep the draft relative to the version the user opened, across tab and sync updates.
  const dialog = useDialogFocus(matchMedia('(pointer: coarse)').matches ? 'button' : initial.music ? 'textarea' : 'input')
  const [song] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [meta, setMeta] = useState({ title: song.title, composer: song.composer, style: song.style, key: song.key, groove: song.groove, bpm: song.bpm, repeats: song.repeats })
  const initialText = useMemo(() => (song.music ? musicToText(song.music) : '[A] 4/4 Cmaj7 | Am7 | Dm7 | G7 |\n'), [song.music])
  const [text, setText] = useState(initialText)
  const ta = useRef<HTMLTextAreaElement>(null)
  const touched = useRef(false)
  const { cells, errors } = useMemo(() => textToCells(text), [text])
  // Renaming an imported chart must not require rewriting unfamiliar notation.
  const keepMusic = !!song.music && text === initialText
  const invalidMusic = !keepMusic && errors.length > 0
  const preview = useMemo<Song>(() => ({ ...song, ...meta, music: keepMusic ? song.music : serializeMusic(cells) }), [song, meta, cells, keepMusic])
  const dirty = text !== initialText || JSON.stringify(meta) !== JSON.stringify({ title: song.title, composer: song.composer, style: song.style, key: song.key, groove: song.groove, bpm: song.bpm, repeats: song.repeats })

  useEffect(() => {
    dirtyRef.current = dirty
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      dirtyRef.current = false
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty, dirtyRef])

  const cancel = () => {
    if (saving || (dirty && !confirm('Discard your changes?'))) return
    dirtyRef.current = false
    onCancel()
  }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (composing(e) || e.defaultPrevented || e.altKey || document.querySelector('.cl-modalBackdrop')) return
      if (e.key === 'Escape' && !e.repeat && !document.activeElement?.matches('select, input[list]')) {
        e.preventDefault()
        cancel()
      } else if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        if (!e.repeat) save()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const invalidTempo = !!meta.bpm && (!Number.isInteger(meta.bpm) || meta.bpm < 20 || meta.bpm > 400)
  const save = async () => {
    if (saving || invalidTempo || invalidMusic) return
    const next = { ...preview, title: meta.title.trim() || 'Untitled' }
    dirtyRef.current = 'saving'
    setSaving(true)
    try {
      await onSave(next, song)
    } finally {
      if (dirtyRef.current === 'saving') dirtyRef.current = dirty
      setSaving(false)
    }
  }

  const insert = (s: string, chord = false) => {
    const el = ta.current
    if (!el) return
    // before the text box has been touched, keypad input goes to the end
    const fresh = !touched.current
    const a = fresh ? text.length : el.selectionStart
    const b = fresh ? text.length : el.selectionEnd
    touched.current = true
    let ins = s === '⏎' ? '\n' : s
    const before = text.slice(0, a)
    if (chord && ROOTS.includes(s)) ins = (before && !/[\s|{/(]$/.test(before) ? ' ' : '') + s
    else if (!chord && s !== '⏎') ins = (before && !/\s$/.test(before) ? ' ' : '') + s + ' '
    const next = before + ins + text.slice(b)
    setText(next)
    requestAnimationFrame(() => {
      el.focus()
      el.selectionStart = el.selectionEnd = a + ins.length
    })
  }

  return (
    <div className="editor" ref={dialog} role="dialog" aria-modal="true" aria-label="Chart editor">
      <div className="editor-bar">
        <button className="btn" disabled={saving} onClick={cancel}>
          Cancel
        </button>
        <div className="editor-title">{song.music ? 'Edit Chart' : 'New Chart'}</div>
        <button className="btn primary" onClick={save} disabled={saving || invalidTempo || invalidMusic || (!dirty && !!song.music)}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div className="editor-body" inert={saving}>
        <div className="editor-left">
          <div className="meta-grid">
            <label>
              Title
              <input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} placeholder="Song title" />
            </label>
            <label>
              Composer
              <input value={meta.composer} onChange={(e) => setMeta({ ...meta, composer: e.target.value })} placeholder="Composer" />
            </label>
            <label>
              Style
              <input value={meta.style} onChange={(e) => setMeta({ ...meta, style: e.target.value })} list="style-names" placeholder="Medium Swing" />
              <datalist id="style-names">
                {['Medium Swing', 'Medium Up Swing', 'Up Tempo Swing', 'Slow Swing', 'Ballad', 'Bossa Nova', 'Samba', 'Latin', 'Waltz', 'Even 8ths', 'Funk', 'Afro', 'Rock Pop', 'Blues', 'Shuffle'].map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </label>
            <label>
              Key
              <select value={meta.key} onChange={(e) => setMeta({ ...meta, key: e.target.value })}>
                {[...MAJOR_KEYS, ...MINOR_KEYS, ...([...MAJOR_KEYS, ...MINOR_KEYS].includes(song.key) ? [] : [song.key])].map((k) => (
                  <option key={k} value={k}>
                    {k.replace('-', ' minor')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Playback style
              <select value={meta.groove} onChange={(e) => setMeta({ ...meta, groove: e.target.value })}>
                <option value="">From style text</option>
                {STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.group} – {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Tempo
              <input type="number" min={20} max={400} value={meta.bpm || ''} placeholder="auto" onChange={(e) => setMeta({ ...meta, bpm: Number(e.target.value) || 0 })} />
            </label>
          </div>
          <div className="keypad">
            <div className="keypad-row">
              {ROOTS.map((r) => (
                <button key={r} className="kp root" onClick={() => insert(r, true)}>
                  {r}
                </button>
              ))}
              {ACC.map((r) => (
                <button key={r} className="kp acc" onClick={() => insert(r, true)}>
                  {r === 'b' ? '♭' : '♯'}
                </button>
              ))}
            </div>
            <div className="keypad-row wrap">
              {QUALS.map((q) => (
                <button key={q} className="kp" onClick={() => insert(q, true)}>
                  {q}
                </button>
              ))}
            </div>
            <div className="keypad-row wrap">
              {MARKS.map(([m, title, label]) => (
                <button key={m} className={`kp kp-mark${m === '⏎' ? ' kp-enter' : label ? '' : ' mono'}`} title={title} aria-label={m === '⏎' ? 'New line' : undefined} onClick={() => insert(m)}>
                  {label ?? m}
                </button>
              ))}
            </div>
          </div>
          <textarea
            ref={ta}
            className="chart-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => {
              // Keyboard entry starts where the keypad would append a chord.
              if (!touched.current) e.currentTarget.setSelectionRange(text.length, text.length)
              touched.current = true
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            placeholder="[A] Cmaj7 | Am7 | Dm7 | G7 |"
          />
          {invalidTempo && <div className="editor-errors">Enter a whole tempo from 20 to 400 or leave it blank.</div>}
          {invalidMusic && <div className="editor-errors">Not understood: {errors.slice(0, 8).join(', ')}</div>}
          <details className="help">
            <summary>How to write a chart</summary>
            <ul>
              <li>
                Measures are separated by <code>|</code>. Each line becomes one row (4 measures per row fit best).
              </li>
              <li>
                Chords in a bar share its beats: <code>Dm7 G7</code> is 2+2, three chords are 2+1+1 (3/4: <code>C7 F7</code> is 2+1). Use <code>/</code> for a beat that keeps the chord: <code>C / / G7</code> is 3+1.
              </li>
              <li>
                Chords: <code>Cmaj7 C^7 CΔ7</code>, <code>Cm7 C-7</code>, <code>Cm7b5 Cø</code>, <code>Cdim7 Co7</code>, <code>C7b9</code>, <code>C7alt</code>, <code>C/E</code>, alternate chord <code>C7(Gb7)</code>, small chord <code>~C7</code>.
              </li>
              <li>
                Sections <code>[A]</code> <code>[Intro]</code>, repeats <code>{'{'} … {'}'}</code>, endings <code>1.</code> <code>2.</code>, repeat bar <code>%</code>, two-bar repeat <code>%% | . |</code>, final bar <code>|]</code>, double bar <code>||</code>.
              </li>
              <li>
                Time <code>3/4</code>, coda <code>Q</code>, segno <code>S</code>, fermata <code>fermata</code>, text <code>"D.C. al Coda"</code>, repeat count <code>3x</code>, no chord <code>N.C.</code>, a blank line adds space.
              </li>
            </ul>
          </details>
        </div>
        <div className="editor-preview">
          <ChartView song={preview} transpose={0} notation={notation} spelling={spelling} showAlt activeCell={null} activeMeasure={null} styleLabel={preview.style} compact />
        </div>
      </div>
    </div>
  )
}
