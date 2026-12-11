// "Add songs" for a user playlist: search the whole library, tick songs in and out.
import { useEffect, useMemo, useRef, useState } from 'react'
import { prettyKey } from '../lib/chords'
import type { Song } from '../lib/ireal'
import { togglePlaylistSongs, type Playlist } from '../state/store'
import { composing, moveIndex, useDialogFocus } from './keyboard'
import { rankSongs } from './SongList'

const ROW = 46

type Scope = 'all' | 'favorites' | 'recent' | 'in'

/**
 * What Enter in the search field does. On a touch screen the keyboard's Enter ("done") only puts
 * the keyboard away: it never adds or removes a song unless a row was picked with the arrow keys
 * (an iPad's hardware keyboard). With a mouse and keyboard the highlighted row (the best match) toggles.
 */
export function enterAction(touch: boolean, arrowPicked: boolean): 'toggle' | 'hide-keyboard' {
  return !touch || arrowPicked ? 'toggle' : 'hide-keyboard'
}

interface Props {
  playlist: Playlist
  songs: Song[] // every song not in the trash
  favorites: Record<string, number>
  viewed: Record<string, number>
  onClose: () => void
}

export function SongPicker({ playlist, songs, favorites, viewed, onClose }: Props) {
  const dialog = useDialogFocus('input')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [active, setActive] = useState(0)
  // a phone or tablet: the on-screen keyboard's Enter must not add songs
  const [touch] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches)
  // the highlighted row was moved to with the arrow keys since the last search
  const [arrowPicked, setArrowPicked] = useState(false)
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(500)
  const body = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const inList = useMemo(() => new Set(playlist.songs), [playlist.songs])
  // "In playlist" keeps the songs that were in it when the tab opened, so unticking one doesn't make it jump away
  const [inSnapshot, setInSnapshot] = useState<string[]>([])

  const source = useMemo(() => {
    const byId = new Map(songs.map((s) => [s.id, s]))
    const byTime = (rec: Record<string, number>) =>
      Object.entries(rec)
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => byId.get(id))
        .filter((s): s is Song => !!s)
    if (scope === 'favorites') return byTime(favorites)
    if (scope === 'recent') return byTime(viewed).slice(0, 100)
    if (scope === 'in') return inSnapshot.map((id) => byId.get(id)).filter((s): s is Song => !!s)
    return songs
  }, [scope, songs, favorites, viewed, inSnapshot])

  // recent and playlist order mean something; search results go best match first
  const results = useMemo(() => (query.trim() || scope === 'all' || scope === 'favorites' ? rankSongs(source, query) : source), [source, query, scope])

  // new results start at the top, with the first one highlighted (on touch screens only once an arrow key moves it)
  useEffect(() => {
    setActive(0)
    setArrowPicked(false)
    if (body.current) body.current.scrollTop = 0
    setScroll(0)
  }, [query, scope])
  useEffect(() => {
    const el = body.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // keep the active row in view
  useEffect(() => {
    const el = body.current
    if (!el) return
    const top = active * ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight
  }, [active])

  const toggle = (s: Song) => togglePlaylistSongs(playlist.id, [s.id])

  const onKey = (e: React.KeyboardEvent) => {
    if (composing(e.nativeEvent) || e.altKey || e.defaultPrevented) return
    if (e.metaKey || e.ctrlKey) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        onClose()
      }
      return
    }
    const typing = e.target === input.current
    if (typing && (e.shiftKey || e.key === 'Home' || e.key === 'End')) return
    const next = moveIndex(e.key, touch && !arrowPicked ? -1 : active, results.length, Math.max(1, Math.floor(height / ROW) - 1))
    if (next !== null) {
      e.preventDefault()
      setArrowPicked(true)
      setActive(next)
    } else if (e.key === 'Enter' && typing) {
      e.preventDefault()
      if (e.repeat) return
      if (enterAction(touch, arrowPicked) === 'hide-keyboard') {
        input.current?.blur()
        return
      }
      const s = results[active]
      const el = body.current
      // only the highlighted row you can see: one scrolled out of view comes back into view first
      if (!s || !el) return
      const top = active * ROW
      if (top + ROW <= el.scrollTop || top >= el.scrollTop + el.clientHeight) {
        el.scrollTop = Math.max(0, top - (el.clientHeight - ROW) / 2)
        return
      }
      toggle(s)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (query) setQuery('')
      else onClose()
    }
  }

  const start = Math.max(0, Math.floor(scroll / ROW) - 8)
  const end = Math.min(results.length, Math.ceil((scroll + height) / ROW) + 8)
  const n = playlist.songs.length
  const chips: [Scope, string][] = [
    ['all', 'All songs'],
    ['favorites', 'Favorites'],
    ['recent', 'Recently viewed'],
    ['in', `In playlist (${n})`],
  ]

  return (
    <div className="sheet-backdrop picker-backdrop" onClick={onClose}>
      <div ref={dialog} className="sheet picker" aria-modal="true" role="dialog" aria-label={`Add songs to ${playlist.name}`} onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="sheet-head">
          <div className="picker-title">
            <h3>Add songs</h3>
            <small>
              to “{playlist.name}” · {n} song{n === 1 ? '' : 's'}
            </small>
          </div>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="picker-search search">
          <input
            ref={input}
            type="search"
            placeholder="Search title, composer, style or key"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search songs"
            aria-controls="picker-results"
            aria-activedescendant={results[active] && (!touch || arrowPicked) ? `pick-${results[active].id}` : undefined}
            enterKeyHint="done"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="picker-chips" role="tablist">
          {chips.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={scope === id}
              className={`chip${scope === id ? ' on' : ''}`}
              onClick={() => {
                if (id === 'in') setInSnapshot(playlist.songs)
                setScope(id)
                input.current?.focus()
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="picker-body" ref={body} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
          // phones: touching the list puts the keyboard away so the whole list shows
          onTouchStart={() => document.activeElement === input.current && input.current?.blur()}
          id="picker-results" tabIndex={-1} role="listbox" aria-multiselectable>
          {!results.length && (
            <div className="list-empty">{query ? `Nothing matches “${query}”` : scope === 'favorites' ? 'No favorites yet' : scope === 'recent' ? 'No songs viewed yet' : 'No songs'}</div>
          )}
          <div style={{ height: results.length * ROW, position: 'relative' }}>
            {results.slice(start, end).map((s, k) => {
              const i = start + k
              const on = inList.has(s.id)
              return (
                <div
                  key={s.id}
                  id={`pick-${s.id}`}
                  role="option"
                  aria-posinset={i + 1}
                  aria-setsize={results.length}
                  aria-selected={on}
                  className={`pick-row${on ? ' on' : ''}${i === active && (!touch || arrowPicked) ? ' active' : ''}`}
                  style={{ top: i * ROW }}
                  onMouseMove={() => i !== active && setActive(i)}
                  // keep typing focus in the search field (arrows and Enter keep working after a click)
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setActive(i)
                    toggle(s)
                  }}
                >
                  <span className="pick-check" aria-hidden>
                    {on && (
                      <svg viewBox="0 0 24 24">
                        <path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  <span className="pick-text">
                    <b>{s.title}</b>
                    <small>{[s.composer, s.style].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="pick-key">{prettyKey(s.key)}</span>
                </div>
              )
            })}
          </div>
        </div>
        <div className="picker-foot">
          <span>
            {results.length.toLocaleString()} {query ? 'matches' : 'songs'}
          </span>
          <span className="picker-keys">↑↓ move · Enter toggles · Esc clears or closes</span>
        </div>
      </div>
    </div>
  )
}
