import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { prettyKey } from '../lib/chords'
import type { Song } from '../lib/ireal'
import type { AppPrefs } from '../state/store'

/** drag type for songs dragged out of the list (onto a sidebar playlist) */
export const SONGS_MIME = 'application/x-jazzbook-songs'

export interface SelectMods {
  toggle: boolean // Cmd/Ctrl click
  range: boolean // Shift click
}

interface Props {
  list: Song[]
  total: number
  sort: AppPrefs['sort'] | null // null = keep list order (playlists)
  onSort?: (k: AppPrefs['sort']['key']) => void
  selected: string | null
  /** songs picked with Cmd/Ctrl or Shift click */
  multi?: Set<string>
  onSelect: (id: string, mods: SelectMods) => void
  onContext: (song: Song, x: number, y: number) => void
  /** the row whose menu is open */
  menuFor?: string
  query: string
  empty?: ReactNode
  /** shown when a search finds nothing */
  searchEmpty?: ReactNode
  /** a user playlist: rows get a drag handle and a remove button */
  editable?: {
    onMove: (fromId: string, toId: string) => void
    onRemove: (id: string) => void
  }
  /** desktop: rows can be dragged onto a playlist; returns the ids that go along */
  dragIds?: (id: string) => string[]
  /** footer: the song count unless given */
  foot?: ReactNode
}

function norm(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

export function filterSongs(songs: Song[], query: string): Song[] {
  const q = norm(query.trim())
  if (!q) return songs
  const words = q.split(/\s+/)
  return songs.filter((s) => {
    const hay = norm(`${s.title} ${s.composer} ${s.style} ${s.key}`)
    return words.every((w) => hay.includes(w))
  })
}

export function sortSongs(songs: Song[], sort: AppPrefs['sort']): Song[] {
  const k = sort.key
  const val = (s: Song) => norm(k === 'title' ? s.title.replace(/^(the|a|an) /i, '') : (s[k] ?? ''))
  return [...songs].sort((a, b) => {
    const c = val(a).localeCompare(val(b))
    return (c || norm(a.title).localeCompare(norm(b.title))) * sort.dir
  })
}

/** search results with titles that start with the words first, then the rest by title */
export function rankSongs(songs: Song[], query: string): Song[] {
  const q = norm(query.trim())
  const f = filterSongs(songs, query)
  const title = (s: Song) => norm(s.title.replace(/^(the|a|an) /i, ''))
  const rank = (s: Song) => {
    if (!q) return 0
    const t = norm(s.title)
    return t.startsWith(q) || title(s).startsWith(q) ? 0 : t.includes(q) ? 1 : 2
  }
  return f
    .map((s) => [rank(s), title(s), s] as const)
    .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]))
    .map((x) => x[2])
}

// phones: two-line rows; other touch screens: one roomy line; a mouse: compact table rows (match index.css)
const PHONE = '(max-width: 599px)'
const TOUCH = '(pointer: coarse)'
const rowHeight = () => (matchMedia(PHONE).matches ? 52 : matchMedia(TOUCH).matches ? 44 : 25)

function useRowHeight() {
  const [row, setRow] = useState(rowHeight)
  useEffect(() => {
    const mqs = [matchMedia(PHONE), matchMedia(TOUCH)]
    const h = () => setRow(rowHeight())
    mqs.forEach((m) => m.addEventListener('change', h))
    return () => mqs.forEach((m) => m.removeEventListener('change', h))
  }, [])
  return row
}

export function SongList({ list, total, sort, onSort, selected, multi, onSelect, onContext, menuFor, query, empty, searchEmpty, editable, dragIds, foot }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const ROW = useRowHeight()
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(600)
  // mouse drag inside the list (reorder) and handle drag (mouse or touch)
  const [drag, setDrag] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const [lift, setLift] = useState<{ from: number; to: number; y: number; offset: number } | null>(null)
  const reorder = editable && !query

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The keyboard cursor must be mounted even on a jump beyond the rendered rows.
  const active = list.findIndex((s) => s.id === selected)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const top = Math.max(0, active) * ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight
    setScroll(el.scrollTop)
  }, [active, selected, query, ROW])

  const start = Math.max(0, Math.floor(scroll / ROW) - 10)
  const end = Math.min(list.length, Math.ceil((scroll + height) / ROW) + 10)
  // the row being dragged stays mounted even when scrolled out of view
  const shown = list.slice(start, end).map((s, k) => [s, start + k] as const)
  if (lift && (lift.from < start || lift.from >= end)) shown.push([list[lift.from], lift.from])

  if (active >= 0 && (active < start || active >= end) && active !== lift?.from) shown.push([list[active], active])

  const topOf = (i: number) => {
    if (!lift) return i * ROW
    if (i === lift.from) return lift.y
    if (lift.from < i && i <= lift.to) return (i - 1) * ROW
    if (lift.to <= i && i < lift.from) return (i + 1) * ROW
    return i * ROW
  }

  const header = (k: AppPrefs['sort']['key'], label: string) => (
    <button className={`col col-${k}${sort?.key === k ? ' sorted' : ''}`} onClick={() => onSort?.(k)} disabled={!sort}>
      {label}
      {sort?.key === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </button>
  )

  // where the dragged row sits for a pointer at `clientY`, with the list scrolled as it is now
  const place = (l: NonNullable<typeof lift>, clientY: number) => {
    const el = ref.current
    if (!el) return l
    const y = Math.max(0, Math.min((list.length - 1) * ROW, clientY - el.getBoundingClientRect().top + el.scrollTop - l.offset))
    return { ...l, y, to: Math.round(y / ROW) }
  }
  const pointerY = useRef<number | null>(null)
  const liftMove = (clientY: number) => {
    if (!lift) return
    pointerY.current = clientY
    setLift(place(lift, clientY))
  }
  // while a row is lifted and the finger rests near an edge, keep scrolling (faster nearer the edge)
  const lifting = lift !== null
  const placeRef = useRef(place)
  placeRef.current = place
  useEffect(() => {
    if (!lifting) return
    let raf = 0
    const tick = () => {
      const el = ref.current
      const cy = pointerY.current
      if (el && cy !== null) {
        const r = el.getBoundingClientRect()
        const depth = cy < r.top + ROW ? (r.top + ROW - cy) / ROW : cy > r.bottom - ROW ? -(cy - (r.bottom - ROW)) / ROW : 0
        if (depth) {
          const before = el.scrollTop
          el.scrollTop -= Math.sign(depth) * (2 + Math.min(1, Math.abs(depth)) * (ROW / 3))
          if (el.scrollTop !== before) setLift((l) => (l ? placeRef.current(l, cy) : l))
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      pointerY.current = null
    }
  }, [lifting, ROW])

  return (
    <div className={`songlist${reorder ? ' editable' : editable ? ' removable' : ''}${lift ? ' lifting' : ''}${list.length ? '' : ' empty'}`}>
      <div className="list-head">
        {reorder && <span className="col-handle" />}
        {header('title', 'Title')}
        {header('composer', 'Composer')}
        {header('style', 'Style')}
        {header('key', 'Key')}
        {editable && <span className="row-remove" />}
        <span className="row-more" />
      </div>
      <div className="list-body" ref={ref} id="song-results" tabIndex={list.length ? 0 : -1}
        data-row-height={ROW} aria-activedescendant={active >= 0 ? `song-${selected}` : undefined}
        onFocus={(e) => {
          if (e.target === e.currentTarget && e.target.matches(':focus-visible') && active >= 0) document.getElementById(`song-${selected}`)?.scrollIntoView({ block: 'nearest' })
        }} onScroll={(e) => setScroll(e.currentTarget.scrollTop)} role="listbox" aria-label="Songs" aria-multiselectable={!!multi}>
        {!list.length && (query.trim() && total && searchEmpty ? searchEmpty : typeof empty === 'string' || !empty ? <div className="list-empty">{empty ?? 'No songs'}</div> : empty)}
        <div style={{ height: list.length * ROW, position: 'relative' }}>
          {shown.map(([s, i]) => {
            const on = multi?.size ? multi.has(s.id) : selected === s.id
            return (
              <div
                key={s.id}
                role="option"
                id={`song-${s.id}`}
                aria-posinset={i + 1}
                aria-setsize={list.length}
                aria-selected={on}
                className={`list-row${on ? ' selected' : ''}${selected === s.id && multi?.size ? ' current' : ''}${i % 2 ? ' odd' : ''}${drag === i ? ' dragging' : ''}${dropAt === i && drag !== i ? (drag !== null && drag < i ? ' drop-after' : ' drop-before') : ''}${lift?.from === i ? ' lifted' : ''}${menuFor === s.id ? ' menu-open' : ''}`}
                style={{ top: topOf(i) }}
                onClick={(e) => {
                  ref.current?.focus({ preventScroll: true })
                  onSelect(s.id, { toggle: e.metaKey || e.ctrlKey, range: e.shiftKey })
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  onContext(s, e.clientX, e.clientY)
                }}
                draggable={!!dragIds}
                onDragStart={(e) => {
                  const ids = dragIds?.(s.id) ?? [s.id]
                  e.dataTransfer.setData(SONGS_MIME, JSON.stringify(ids))
                  e.dataTransfer.setData('text/plain', ids.length > 1 ? `${ids.length} songs` : s.title)
                  e.dataTransfer.effectAllowed = 'copyMove'
                  setDrag(i)
                }}
                onDragOver={(e) => {
                  if (!reorder || drag === null) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dropAt !== i) setDropAt(i)
                }}
                onDrop={(e) => {
                  if (reorder && drag !== null && drag !== i) {
                    e.preventDefault()
                    editable.onMove(list[drag].id, s.id)
                  }
                  setDrag(null)
                  setDropAt(null)
                }}
                onDragEnd={() => {
                  setDrag(null)
                  setDropAt(null)
                }}
              >
                {reorder && (
                  <span
                    className="col-handle"
                    aria-label={`Move ${s.title}`}
                    title="Drag to reorder"
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return
                      e.preventDefault()
                      e.stopPropagation()
                      const el = ref.current!
                      const offset = e.clientY - el.getBoundingClientRect().top + el.scrollTop - i * ROW
                      e.currentTarget.setPointerCapture(e.pointerId)
                      setLift({ from: i, to: i, y: i * ROW, offset })
                    }}
                    onPointerMove={(e) => liftMove(e.clientY)}
                    onPointerUp={() => {
                      if (lift && lift.to !== lift.from) editable.onMove(list[lift.from].id, list[lift.to].id)
                      setLift(null)
                    }}
                    onPointerCancel={() => setLift(null)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden>
                      <circle cx="9" cy="6" r="1.5" />
                      <circle cx="15" cy="6" r="1.5" />
                      <circle cx="9" cy="12" r="1.5" />
                      <circle cx="15" cy="12" r="1.5" />
                      <circle cx="9" cy="18" r="1.5" />
                      <circle cx="15" cy="18" r="1.5" />
                    </svg>
                  </span>
                )}
                <span className="col col-title">{s.title}</span>
                <span className="col col-composer">{s.composer}</span>
                <span className="col col-style">{s.style}</span>
                <span className="col col-key">{prettyKey(s.key)}</span>
                {editable && (
                  <button
                    className="row-remove"
                    tabIndex={-1}
                    aria-label={`Remove ${s.title} from this playlist`}
                    title="Remove from playlist"
                    onClick={(e) => {
                      e.stopPropagation()
                      editable.onRemove(s.id)
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden>
                      <path d="M7 7l10 10M17 7 7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                  </button>
                )}
                <button
                  className="row-more"
                  tabIndex={-1}
                  aria-label="More"
                  onClick={(e) => {
                    e.stopPropagation()
                    const r = e.currentTarget.getBoundingClientRect()
                    onContext(s, r.left, r.bottom)
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                </button>
              </div>
            )
          })}
        </div>
      </div>
      <div className={`list-foot${foot || query.trim() ? '' : ' plain'}`}>{foot ?? (query.trim() ? `${list.length.toLocaleString()} of ${total.toLocaleString()} songs` : `${list.length.toLocaleString()} song${list.length === 1 ? '' : 's'}`)}</div>
    </div>
  )
}
