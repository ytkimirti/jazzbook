import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CELLS_PER_ROW, extraGap, parseMusic, type Cell } from '../lib/chart'
import { chordParts, degreeParts, displayChord, prettyKey, transposeKey, type Chord, type ChordNames, type Spelling } from '../lib/chords'
import type { Song } from '../lib/ireal'
import { memorizeStages } from '../lib/memorize'
import { chordToText } from '../lib/textchart'

export interface ChartViewProps {
  song: Song
  transpose: number
  notation: 'symbols' | 'text'
  showAlt: boolean
  spelling?: Spelling
  /** letters, or scale degrees of the song's key (number notation) */
  names?: ChordNames
  /** Zero-based chorus or loop pass. Null leaves the chart visible. */
  memorizeChorus?: number | null
  memorizeRange?: [number, number] | null
  activeCell: number | null
  activeMeasure: [number, number] | null // cell range
  onCellTap?: (cell: number) => void
  /** cells [start, end) of the selected (looped) measures */
  selection?: [number, number] | null
  /** drag across cells to select measures; `done` is set when the finger or mouse lifts */
  onSelect?: (fromCell: number, toCell: number, done: boolean) => void
  onClearSelection?: () => void
  styleLabel?: string
  compact?: boolean
  /** rows [from, to) only, for one printed page; the title block shows with the first row */
  rowRange?: [number, number]
}

/** Quality spelled out in letters: maj7, m7, m7b5, dim7 */
function textQuality(q: string): string {
  return chordToText({ root: 'C', quality: q })
    .slice(1)
    .replace(/^ø7?/, 'm7b5')
    .replace(/\*([^*]*)\*/g, '$1')
}

/** Music-font style flat or sharp, sized by the font size of its parent. */
function Accidental({ sharp, className = 'acc' }: { sharp?: boolean; className?: string }) {
  return sharp ? (
    <svg className={`${className} sharp`} viewBox="0 0 24 60" role="img" aria-label="sharp">
      <path d="M7 6 H10 V58 H7 Z M15 2 H18 V54 H15 Z M1 22 L23 15 V22 L1 29 Z M1 40 L23 33 V40 L1 47 Z" />
    </svg>
  ) : (
    <svg className={className} viewBox="0 0 26 60" role="img" aria-label="flat">
      <path
        fillRule="evenodd"
        d="M1 0 H6.6 V33.5 C10.5 30 16.5 28.6 20.6 31 C25.6 34 24.4 41.6 18.6 46.4 C13.6 50.6 7.4 54 1 59.5 Z M6.6 39.6 V51.6 C10.8 48 14.8 44.6 16.2 40.8 C17.4 37.4 15 35.4 11.8 36.2 C9.6 36.8 7.6 38 6.6 39.6 Z"
      />
    </svg>
  )
}

/** Quality text with flats and sharps drawn as music signs. */
function Quality({ text }: { text: string }) {
  if (!/[♭♯°ø]/.test(text)) return <span className="qual">{text}</span>
  return (
    <span className="qual">
      {text.split(/([♭♯°ø])/).map((t, i) =>
        t === '♭' || t === '♯' ? (
          <Accidental key={i} sharp={t === '♯'} className="qacc" />
        ) : t === '°' || t === 'ø' ? (
          <span key={i} role="img" className={`dim${t === 'ø' ? ' half' : ''}`} aria-label={t === 'ø' ? 'half diminished' : 'diminished'} />
        ) : (
          t
        ),
      )}
    </span>
  )
}

export const ChordSymbol = memo(function ChordSymbol({ chord, notation, names = 'letters', musicKey = 'C' }: { chord: Chord; notation: 'symbols' | 'text'; names?: ChordNames; musicKey?: string }) {
  const text = (q: string) => textQuality(q).replace(/b/g, '♭').replace(/#/g, '♯')
  if (names !== 'letters') {
    // number notation: the accidental sits before the degree (♭7), so the quality follows on the line
    const p = degreeParts(chord, musicKey, names)
    const qual = notation === 'text' ? text(chord.quality) : p.qual
    return (
      <span className="chord degrees">
        {p.pre && <Accidental sharp={p.pre === '♯'} className="pacc" />}
        {p.root && <span className="root">{p.root}</span>}
        {qual && <Quality text={qual} />}
        {p.bass && (
          <span className="bass">
            <span className="slash">/</span>
            {p.bassPre && <Accidental sharp={p.bassPre === '♯'} className="qacc" />}
            {p.bass}
          </span>
        )}
      </span>
    )
  }
  const p = chordParts(chord)
  const qual = notation === 'text' ? text(chord.quality) : p.qual
  return (
    <span className="chord">
      {p.root && <span className="root">{p.root}</span>}
      {p.acc ? (
        <span className="stack">
          <Accidental sharp={p.acc === '♯'} />
          <Quality text={qual} />
        </span>
      ) : (
        qual && <Quality text={qual} />
      )}
      {p.bass && (
        <span className="bass">
          <span className="slash">/</span>
          {p.bass[0]}
          {p.bass.length > 1 && <Accidental sharp={p.bass[1] === '♯'} className="qacc" />}
        </span>
      )}
    </span>
  )
})

function RepeatSign({ double }: { double?: boolean }) {
  return (
    <svg className="repeat-sign" viewBox={double ? '0 0 60 40' : '0 0 40 40'} aria-label={double ? 'repeat two measures' : 'repeat measure'}>
      <circle cx="9" cy="12" r="4" />
      {double ? (
        <>
          <path d="M8 34 L30 6 L36 6 L14 34 Z" />
          <path d="M22 34 L44 6 L50 6 L28 34 Z" />
          <circle cx="50" cy="29" r="4" />
        </>
      ) : (
        <>
          <path d="M6 34 L30 6 L36 6 L12 34 Z" />
          <circle cx="33" cy="29" r="4" />
        </>
      )}
    </svg>
  )
}

function Coda() {
  return (
    <svg className="mark-svg" viewBox="0 0 40 40" aria-label="coda">
      <ellipse cx="20" cy="20" rx="10" ry="13" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <path d="M20 2 V38 M3 20 H37" stroke="currentColor" strokeWidth="3" />
    </svg>
  )
}
function Segno() {
  return (
    <svg className="mark-svg" viewBox="0 0 40 40" aria-label="segno">
      <path d="M26 10 C24 4 12 4 12 11 C12 18 28 20 28 28 C28 36 15 36 14 30" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <path d="M8 34 L32 6" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="9" cy="20" r="2.6" />
      <circle cx="31" cy="20" r="2.6" />
    </svg>
  )
}
function Fermata() {
  return (
    <svg className="mark-svg fermata" viewBox="0 0 40 24" aria-label="fermata">
      <path d="M4 22 C4 4 36 4 36 22" fill="none" stroke="currentColor" strokeWidth="3" />
      <circle cx="20" cy="18" r="3" />
    </svg>
  )
}

function Bar({ kind, side }: { kind: string; side: 'left' | 'right' }) {
  const cls = {
    '|': 'single',
    '[': 'double-open',
    ']': 'double-close',
    '{': 'repeat-open',
    '}': 'repeat-close',
    Z: 'final',
  }[kind]
  if (!cls) return null
  if (kind === '{' || kind === '}')
    return (
      // bracket with turned ends and two dots, the closing one is mirrored in CSS
      <svg className={`bar ${side} ${cls}`} viewBox="0 0 30 172" aria-hidden>
        <path d="M2.2 20 V152 M2.2 20 L24 1 M2.2 152 L24 171" fill="none" stroke="currentColor" strokeWidth="4.4" strokeLinejoin="round" />
        <circle cx="13" cy="64" r="5.5" />
        <circle cx="13" cy="108" r="5.5" />
      </svg>
    )
  return (
    <span className={`bar ${side} ${cls}`}>
      <i />
      <i />
    </span>
  )
}

// room (in cells) taken by a closing bar line at the end of a chord's space
const BAR_ROOM: Record<string, number> = { '}': 0.34, Z: 0.24, ']': 0.2 }

const SECTION_LABEL: Record<string, string> = { i: 'In', v: 'V' }

export function ChartView({ song, transpose, notation, showAlt, spelling = 'auto', names = 'letters', memorizeChorus = null, memorizeRange, activeCell, activeMeasure, onCellTap, selection, onSelect, onClearSelection, styleLabel, compact, rowRange }: ChartViewProps) {
  const cells = useMemo(() => parseMusic(song.music), [song.music])
  const key = transposeKey(song.key || 'C', transpose)
  const hiding = memorizeChorus !== null && memorizeChorus > 0
  const stages = useMemo(() => hiding ? memorizeStages(cells, showAlt, memorizeRange) : null, [hiding, cells, showAlt, memorizeRange])
  const [peek, setPeek] = useState<{ song: Song; chorus: number | null; cells: ReadonlySet<number> }>(() => ({ song, chorus: memorizeChorus, cells: new Set() }))
  if (peek.song.id !== song.id || peek.song.music !== song.music || peek.chorus !== memorizeChorus) setPeek({ song, chorus: memorizeChorus, cells: new Set() })
  const isHidden = (i: number) => memorizeChorus !== null && memorizeChorus >= (stages?.get(i) ?? Infinity) && !peek.cells.has(i)
  const reveal = (i: number) => setPeek((p) => ({ ...p, cells: new Set([...p.cells, i]) }))
  const rows = useMemo(() => {
    const out: Cell[][] = []
    for (let i = 0; i < cells.length; i += CELLS_PER_ROW) out.push(cells.slice(i, i + CELLS_PER_ROW))
    return out
  }, [cells])

  // ending brackets: span from ending cell to the end of that ending (closing bar or next ending)
  const endingSpan = useMemo(() => {
    const spans = new Map<number, number>()
    cells.forEach((c, i) => {
      if (!c.ending) return
      let j = i
      const rowEnd = Math.floor(i / CELLS_PER_ROW) * CELLS_PER_ROW + CELLS_PER_ROW
      while (j < cells.length && j < rowEnd) {
        if (j > i && cells[j].left) break
        if (cells[j].right) {
          j++
          break
        }
        j++
      }
      spans.set(i, Math.max(1, Math.min(j - i, CELLS_PER_ROW * 2)))
    })
    return spans
  }, [cells])

  // available width (cells) for each chord: following empty cells in the measure
  const spanOf = (i: number) => {
    let n = 1
    for (let j = i + 1; j < cells.length && j % CELLS_PER_ROW !== 0; j++) {
      const c = cells[j]
      if (c.chord || c.sym || c.left || c.alt) break
      n++
      if (c.right) break
    }
    if (cells[i].right) n = 1
    return n
  }
  // room for an alternate chord: up to the next alternate chord, ending bracket or bar line
  const altSpanOf = (i: number) => {
    let n = 1
    if (cells[i].right) return n
    for (let j = i + 1; j < cells.length && j % CELLS_PER_ROW !== 0; j++) {
      const c = cells[j]
      if (c.alt || c.ending || c.left) break
      n++
      if (c.right) break
    }
    return n
  }

  const tr = (c: Chord) => displayChord(c, transpose, key, spelling)

  // squeeze chords that are wider than the room before the next chord or bar line;
  // sizes are all in cell units, so the ratio holds at any zoom and only changes with the content
  const grid = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      // clear, then measure everything, then apply, so layout is computed once
      const root = grid.current
      if (!root) return
      const items: { cell: HTMLElement; el: HTMLElement; span: number; left: () => number }[] = []
      root.querySelectorAll<HTMLElement>('.cell[data-span]').forEach((cell) => {
        const el = cell.querySelector<HTMLElement>(':scope > .chord, :scope > .nc')
        if (el) items.push({ cell, el, span: Number(cell.dataset.span) - 0.32 - Number(cell.dataset.bar ?? 0), left: () => el.offsetLeft })
      })
      root.querySelectorAll<HTMLElement>('.cell[data-altspan]').forEach((cell) => {
        const box = cell.querySelector<HTMLElement>(':scope > .alt')
        const el = box?.querySelector<HTMLElement>(':scope > .chord')
        if (box && el) items.push({ cell, el, span: Number(cell.dataset.altspan) * 0.92, left: () => box.offsetLeft })
      })
      for (const { el } of items) {
        el.style.transform = ''
        el.classList.remove('narrow')
      }
      const room = (n: number) => {
        const { cell, el, span, left } = items[n]
        return (span * cell.offsetWidth - left()) / el.offsetWidth
      }
      let scales = items.map((_, n) => room(n))
      // too wide: first the font's own condensed width, then squeeze what is still over
      const tight = items.flatMap((_, n) => (scales[n] < 1 ? [n] : []))
      for (const n of tight) items[n].el.classList.add('narrow')
      if (tight.length) scales = items.map((_, n) => (tight.includes(n) ? room(n) : scales[n]))
      items.forEach(({ el }, n) => {
        const s = scales[n]
        // below about half width a chord stops being readable, so it may run over a little instead
        if (s < 1) el.style.transform = `scale(${Math.max(0.45, s)}, ${Math.max(0.62, Math.min(1, Math.sqrt(s) * 1.05))})`
      })
    }
    fit()
    let live = true
    document.fonts?.ready.then(() => live && fit())
    return () => {
      live = false
    }
  }, [cells, transpose, key, notation, showAlt, spelling, names])

  // selecting measures: drag with a mouse, or touch and hold then drag on a phone or tablet
  const drag = useRef<{ start: number; last: number; x: number; y: number; selecting: boolean; timer: number; noTap: boolean } | null>(null)
  // a finger that stops a scrolling chart is not a tap on a bar
  const lastScroll = useRef(0)
  useEffect(() => {
    const h = () => {
      lastScroll.current = performance.now()
    }
    document.addEventListener('scroll', h, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', h, { capture: true })
  }, [])
  const cb = useRef({ onSelect, onCellTap, onClearSelection, selection, isHidden, reveal })
  cb.current = { onSelect, onCellTap, onClearSelection, selection, isHidden, reveal }
  const cellAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.cell[data-i]')
    return el && grid.current?.contains(el) ? Number(el.dataset.i) : null
  }
  useEffect(() => {
    const root = grid.current
    if (!root || !onSelect) return
    // while selecting on a touch screen, the finger must not scroll the chart
    const block = (e: TouchEvent) => {
      if (drag.current?.selecting) e.preventDefault()
    }
    const menu = (e: Event) => {
      if (drag.current) e.preventDefault()
    }
    root.addEventListener('touchmove', block, { passive: false })
    root.addEventListener('contextmenu', menu)
    return () => {
      root.removeEventListener('touchmove', block)
      root.removeEventListener('contextmenu', menu)
    }
  }, [!!onSelect])
  useEffect(() => () => clearTimeout(drag.current?.timer), [])

  const onPointerDown = (e: React.PointerEvent) => {
    if (!onSelect && !onCellTap) return
    // one pointer at a time: a second finger (pinch) leaves the first gesture alone
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    const i = cellAt(e.clientX, e.clientY)
    if (i === null) return
    const d = { start: i, last: i, x: e.clientX, y: e.clientY, selecting: false, timer: 0, noTap: performance.now() - lastScroll.current < 150 }
    drag.current = d
    if (e.pointerType !== 'mouse' && onSelect)
      d.timer = window.setTimeout(() => {
        if (drag.current !== d) return
        d.selecting = true
        navigator.vibrate?.(8)
        cb.current.onSelect?.(d.start, d.start, false)
      }, 380)
    const pid = e.pointerId
    const move = (ev: PointerEvent) => {
      if (drag.current !== d || ev.pointerId !== pid) return
      if (!d.selecting) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) return
        clearTimeout(d.timer)
        // a moving finger before the hold is a scroll, a moving mouse is a selection
        if (ev.pointerType !== 'mouse' || !cb.current.onSelect) return finish()
        d.selecting = true
        cb.current.onSelect?.(d.start, d.start, false)
      }
      const c = cellAt(ev.clientX, ev.clientY)
      if (c !== null && c !== d.last) {
        d.last = c
        cb.current.onSelect?.(d.start, c, false)
      }
    }
    const up = (ev: PointerEvent) => {
      if (drag.current !== d || ev.pointerId !== pid) return
      clearTimeout(d.timer)
      if (d.selecting) cb.current.onSelect?.(d.start, d.last, true)
      else if (ev.type === 'pointerup' && !d.noTap) {
        if (cb.current.isHidden(d.start)) cb.current.reveal(d.start)
        else if (cb.current.selection) cb.current.onClearSelection?.()
        else cb.current.onCellTap?.(d.start)
      }
      finish()
    }
    const finish = () => {
      clearTimeout(d.timer)
      if (drag.current === d) drag.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return (
    <div className={`chart${compact ? ' compact' : ''}`} style={{ '--rows': rows.length, '--extra': rows.reduce((a, row, r) => a + extraGap(row, r), 0) } as CSSProperties}>
      {(!rowRange || rowRange[0] === 0) && (
        <header className="chart-head">
          <div className="chart-style">{styleLabel ? `(${styleLabel})` : ''}</div>
          <h1 className="chart-title">{song.title}</h1>
          <div className="chart-composer">{song.composer}</div>
          <div className="chart-key">Key of {prettyKey(key)}</div>
        </header>
      )}
      <div className={`grid${onSelect ? ' selectable' : ''}`} ref={grid} onPointerDown={onPointerDown}>
        {rows.map((row, r) => {
          if (rowRange && (r < rowRange[0] || r >= rowRange[1])) return null
          const extra = extraGap(row, r)
          return (
            <div className="row" key={r} style={extra ? { marginTop: `calc(var(--cell) * ${0.8 + extra})` } : undefined}>
              {row.map((c, k) => {
                const i = r * CELLS_PER_ROW + k
                const active = activeCell === i
                const inMeasure = activeMeasure && i >= activeMeasure[0] && i < activeMeasure[1]
                const sel = selection && i >= selection[0] && i < selection[1]
                const small = c.small
                const hidden = isHidden(i)
                let chordEl = null
                if (c.chord) {
                  const t = tr(c.chord)
                  chordEl = names === 'letters' ? <ChordSymbol chord={t} notation={notation} /> : <ChordSymbol chord={c.chord} notation={notation} names={names} musicKey={song.key || 'C'} />
                }
                const eSpan = c.ending ? endingSpan.get(i) : 0
                return (
                  <div
                    key={k}
                    data-span={c.chord || c.sym === 'n' ? spanOf(i) : undefined}
                    data-altspan={showAlt && c.alt ? altSpanOf(i) : undefined}
                    data-bar={c.chord || c.sym === 'n' ? BAR_ROOM[cells[i + spanOf(i) - 1]?.right ?? ''] : undefined}
                    data-i={i}
                    className={`cell${k === 0 ? ' first' : ''}${active ? ' active' : ''}${inMeasure ? ' in-measure' : ''}${sel ? ' sel' : ''}${small ? ' small' : ''}${hidden ? ' chord-hidden' : ''}`}
                  >
                    {c.left && <Bar kind={c.left} side="left" />}
                    {c.right && <Bar kind={c.right} side="right" />}
                    {c.section && <span className={`section${c.section === 'i' ? ' wide' : ''}`}>{SECTION_LABEL[c.section] ?? c.section}</span>}
                    {c.time && (
                      <span className={`time${c.time === '12' ? ' wide' : ''}`}>
                        <span>{c.time === '12' ? '12' : c.time[0]}</span>
                        <span>{c.time === '12' ? '8' : c.time[1]}</span>
                      </span>
                    )}
                    {c.ending && (
                      <span className="ending" style={{ width: `calc(var(--cell) * ${Math.min(eSpan ?? 1, 2.6)} - var(--cell) * 0.1)` }}>
                        {c.ending === '0' ? '' : `${c.ending}.`}
                      </span>
                    )}
                    {c.segno && (
                      <span className="mark segno">
                        <Segno />
                      </span>
                    )}
                    {c.coda && (
                      <span className="mark coda">
                        <Coda />
                      </span>
                    )}
                    {c.fermata && (
                      <span className="mark fermata-wrap">
                        <Fermata />
                      </span>
                    )}
                    {showAlt && c.alt && (
                      <span className="alt">
                        {names === 'letters' ? <ChordSymbol chord={tr(c.alt)} notation={notation} /> : <ChordSymbol chord={c.alt} notation={notation} names={names} musicKey={song.key || 'C'} />}
                      </span>
                    )}
                    {chordEl}
                    {hidden && (
                      <button
                        type="button"
                        className="chord-peek"
                        aria-label="Reveal chord"
                        onClick={(e) => { if (e.detail === 0) reveal(i) }}
                      >
                        <span aria-hidden>?</span>
                      </button>
                    )}
                    {c.sym === 'x' && (
                      <span className="sym repeat">
                        <RepeatSign />
                      </span>
                    )}
                    {c.sym === 'r' && (
                      <span className="sym repeat2">
                        <RepeatSign double />
                      </span>
                    )}
                    {c.sym === 'n' && <span className="sym nc">N.C.</span>}
                    {c.sym === 'p' && <span className="sym slash">/</span>}
                    {c.end && <span className="staff-text end">END</span>}
                    {c.text && <span className={`staff-text${c.textY !== undefined && c.textY < 50 ? ' top' : ''}`}>{c.text.trim()}</span>}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
