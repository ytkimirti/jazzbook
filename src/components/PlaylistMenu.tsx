// Popover listing the user's playlists with checkmarks, for one song or a selection.
import { useEffect, useState } from 'react'
import { useMenuKeys } from './keyboard'
import { useOnScreen } from './layout'
import { createPlaylist, playlistName, restorePlaylistSongs, togglePlaylistSongs, type Playlist } from '../state/store'

export const SUGGESTED_PLAYLIST = 'Tunes I Know'

interface Props {
  songIds: string[]
  playlists: Playlist[]
  x: number
  y: number
  onClose: () => void
  /** `undo`: shown as an Undo button on the toast */
  onToast: (text: string, undo?: () => void) => void
}

const count = (n: number) => `${n} song${n === 1 ? '' : 's'}`

export function PlaylistMenu({ songIds, playlists, x, y, onClose, onToast }: Props) {
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [ref, pos] = useOnScreen<HTMLDivElement>(x, y, [naming, playlists.length])

  useMenuKeys(ref, onClose)

  // nothing to add (the songs went out of view): close rather than act on an empty set
  const empty = !songIds.length
  useEffect(() => {
    if (empty) onClose()
  }, [empty, onClose])

  const what = songIds.length === 1 ? '' : `${count(songIds.length)} `
  const toggle = (p: Playlist) => {
    if (empty) return onClose()
    const all = songIds.every((s) => p.songs.includes(s))
    const before = p.songs
    togglePlaylistSongs(p.id, songIds)
    // taking songs out can be undone, like every other removal
    if (all) onToast(`Removed ${what}from “${p.name}”`, () => restorePlaylistSongs(p.id, before, songIds))
    else onToast(`Added ${what}to “${p.name}”`)
    onClose()
  }
  const create = (n: string) => {
    const nm = n.trim()
    if (!nm || empty) return
    const id = createPlaylist(nm, songIds)
    onToast(`Added ${what}to new playlist “${playlistName(id) ?? nm}”`)
    onClose()
  }
  if (empty) return null
  const suggest = !playlists.some((p) => p.name.toLowerCase() === SUGGESTED_PLAYLIST.toLowerCase())

  return (
    <>
      <div className="popover-catcher" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div className="menu pl-menu" ref={ref} style={pos} role="menu" aria-label="Add to playlist" onClick={(e) => e.stopPropagation()}>
        <div className="menu-label">{songIds.length === 1 ? 'Add to Playlist' : `Add ${count(songIds.length)} to Playlist`}</div>
        {playlists.map((p) => {
          const n = songIds.filter((s) => p.songs.includes(s)).length
          const state = n === 0 ? 'none' : n === songIds.length ? 'all' : 'some'
          return (
            <button key={p.id} role="menuitemcheckbox" aria-checked={state === 'all' ? true : state === 'some' ? 'mixed' : false} onClick={() => toggle(p)}>
              <span className="menu-check" aria-hidden>
                {state === 'all' ? '✓' : state === 'some' ? '–' : ''}
              </span>
              <span className="menu-text">{p.name}</span>
              {p.songs.length > 0 && <small>{p.songs.length}</small>}
            </button>
          )
        })}
        {playlists.length > 0 && <hr />}
        {suggest && !naming && (
          <button role="menuitem" onClick={() => create(SUGGESTED_PLAYLIST)} title="A playlist to keep track of the tunes you can play">
            <span className="menu-check" aria-hidden>
              +
            </span>
            <span className="menu-text">{SUGGESTED_PLAYLIST}</span>
            <small>suggested</small>
          </button>
        )}
        {naming ? (
          <form
            className="menu-new"
            onSubmit={(e) => {
              e.preventDefault()
              create(name)
            }}
          >
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Playlist name" aria-label="New playlist name" enterKeyHint="done" />
            <button className="btn primary small" type="submit" disabled={!name.trim()}>
              Add
            </button>
          </form>
        ) : (
          <button role="menuitem" onClick={() => setNaming(true)}>
            <span className="menu-check" aria-hidden>
              +
            </span>
            <span className="menu-text">New Playlist…</span>
          </button>
        )}
      </div>
    </>
  )
}
