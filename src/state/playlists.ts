// Pure playlist operations on the saved user data. The store wraps each one in setUser.
import { clampName, LIMITS } from '../sync/schema'
import type { Playlist, UserData } from './store'

type Fn = (p: Playlist) => Playlist

function edit(u: UserData, id: string, fn: Fn): UserData {
  return { ...u, playlists: u.playlists.map((p) => (p.id === id ? fn(p) : p)) }
}

/** the longest playlist name, everywhere a name is set */
export const NAME_MAX = LIMITS.nameChars

/**
 * `name` (trimmed, at most NAME_MAX characters), or `name 2`, `name 3`… when one of `playlists`
 * (the user's and the built-in ones) already has it, ignoring case
 */
export function uniqueName(name: string, playlists: Playlist[]): string {
  const base = clampName(name.trim()).trim() || 'Untitled Playlist'
  const taken = new Set(playlists.map((p) => p.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`
    const next = clampName(base, NAME_MAX - suffix.length).trimEnd() + suffix
    if (!taken.has(next.toLowerCase())) return next
  }
}

/** a new playlist; its name is made unique against the user's lists and `builtins` */
export function create(u: UserData, id: string, name: string, songs: string[] = [], builtins: Playlist[] = []): UserData {
  return { ...u, playlists: [...u.playlists, { id, name: uniqueName(name, [...u.playlists, ...builtins]), songs: [...new Set(songs)] }] }
}

/** blank names are ignored; a name another list (or a built-in) has gets a number */
export function rename(u: UserData, id: string, name: string, builtins: Playlist[] = []): UserData {
  if (!name.trim()) return u
  const others = [...u.playlists.filter((p) => p.id !== id), ...builtins]
  return edit(u, id, (p) => ({ ...p, name: uniqueName(name, others) }))
}

export function remove(u: UserData, id: string): UserData {
  return { ...u, playlists: u.playlists.filter((p) => p.id !== id) }
}

/** put a deleted playlist back where it was (undo) */
export function insert(u: UserData, pl: Playlist, index: number): UserData {
  if (u.playlists.some((p) => p.id === pl.id)) return u
  const playlists = [...u.playlists]
  playlists.splice(Math.max(0, Math.min(index, playlists.length)), 0, pl)
  return { ...u, playlists }
}

export function addSongs(u: UserData, id: string, songIds: string[]): UserData {
  return edit(u, id, (p) => ({ ...p, songs: [...p.songs, ...[...new Set(songIds)].filter((s) => !p.songs.includes(s))] }))
}

export function removeSongs(u: UserData, id: string, songIds: string[]): UserData {
  const drop = new Set(songIds)
  return edit(u, id, (p) => ({ ...p, songs: p.songs.filter((s) => !drop.has(s)) }))
}

/** Decide add or remove from the list on screen, before replaying on newer data. */
export function songToggle(playlist: Playlist, songIds: string[]) {
  const action = songIds.every((s) => playlist.songs.includes(s)) ? removeSongs : addSongs
  return (u: UserData) => action(u, playlist.id, songIds)
}

/**
 * Undo a removal: put `removed` back where they were in `before` (each one after the song that
 * came before it), keeping whatever changed in the playlist since.
 */
export function restoreSongs(u: UserData, id: string, before: string[], removed: string[]): UserData {
  const back = new Set(removed)
  return edit(u, id, (p) => {
    const songs = [...p.songs]
    let at = 0
    for (const s of before) {
      const i = songs.indexOf(s)
      if (i >= 0) at = i + 1
      else if (back.has(s)) songs.splice(at++, 0, s)
    }
    return { ...p, songs }
  })
}

/** move `fromSong` to where `toSong` is: after it when moving down, before it when moving up */
export function songMove(playlist: Playlist, fromSong: string, toSong: string) {
  const after = playlist.songs.indexOf(fromSong) < playlist.songs.indexOf(toSong)
  return (u: UserData) => edit(u, playlist.id, (p) => {
    const from = p.songs.indexOf(fromSong)
    if (from < 0 || fromSong === toSong || !p.songs.includes(toSong)) return p
    const songs = [...p.songs]
    songs.splice(from, 1)
    songs.splice(songs.indexOf(toSong) + Number(after), 0, fromSong)
    return { ...p, songs }
  })
}

/**
 * a user copy of any playlist (built-in ones included), right after the source if it is the user's.
 * A built-in's copy is "<name> (my copy)"; names stay unique against the user's lists and `builtins`.
 */
export function duplicate(u: UserData, source: Playlist, id: string, builtins: Playlist[] = []): UserData {
  const name = source.builtin ? `${source.name} (my copy)` : source.name
  const copy: Playlist = { id, name: uniqueName(name, [...u.playlists, ...builtins]), songs: [...source.songs] }
  const at = u.playlists.findIndex((p) => p.id === source.id)
  return insert(u, copy, at < 0 ? u.playlists.length : at + 1)
}
