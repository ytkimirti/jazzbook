// App state: built-in library + user data persisted in IndexedDB.
import { createStore, getMany, promisifyRequest } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { CLICK_SOUNDS } from '../audio/drums'
import { DEFAULT_SETTINGS, type PlaySettings } from '../audio/engine'
import { TRANSPOSING, type ChordNames, type Instrument, type Spelling } from '../lib/chords'
import type { GuitarVoicings } from '../lib/guitar'
import { newId, type Song } from '../lib/ireal'
import * as pl from './playlists'

export interface Playlist {
  id: string
  name: string
  songs: string[]
  builtin?: boolean
  source?: string // where a built-in list comes from
  sourceLabel?: string
  note?: string // a line under a built-in list's header
  about?: string[] // how a built-in list was made, behind a disclosure
  sources?: { label: string; url: string }[]
}

export interface SongPrefs {
  tempo?: number
  transpose?: number
  style?: string
  repeats?: number
}

export interface AppPrefs {
  theme: 'dark' | 'light' | 'auto'
  notation: 'symbols' | 'text'
  showAlt: boolean
  sort: { key: 'title' | 'composer' | 'style' | 'key'; dir: 1 | -1 }
  play: PlaySettings
  diagrams: 'off' | 'piano' | 'guitar' | 'ukulele' | 'live'
  /** piano, guitar and ukulele diagrams in a window over the chart instead of under it */
  diagramsFloating: boolean
  spelling: Spelling
  /** chords by letter or as degrees of the key */
  chordNames: ChordNames
  memorize: boolean
  /** the reader's transposing instrument: charts show its written part, the band plays concert pitch */
  instrument: Instrument
  /** guitar and ukulele diagrams mirrored for left-handed players */
  leftHanded: boolean
  /** guitar diagrams as closed jazz shapes (shells, drop 2, drop 3) or open-position chords */
  guitarVoicings: GuitarVoicings
  /** settings format: 2 = recorded sticks are the default clicks */
  version?: number
}

export interface UserData {
  songs: Record<string, Song> // user songs and edited built-ins (same id)
  trash: Record<string, number>
  playlists: Playlist[]
  viewed: Record<string, number>
  edited: Record<string, number>
  imported: Record<string, number>
  songPrefs: Record<string, SongPrefs>
  favorites: Record<string, number>
  deleted: Record<string, number> // built-in songs removed for good
}

export interface State {
  ready: boolean
  loadError?: boolean
  saveError?: boolean
  builtin: Song[]
  builtinPlaylists: Playlist[]
  user: UserData
  prefs: AppPrefs
}

const DEFAULT_PREFS: AppPrefs = {
  theme: 'dark',
  notation: 'symbols',
  showAlt: true,
  sort: { key: 'title', dir: 1 },
  play: DEFAULT_SETTINGS,
  diagrams: 'off',
  diagramsFloating: false,
  spelling: 'auto',
  chordNames: 'letters',
  memorize: false,
  instrument: 'C',
  leftHanded: false,
  guitarVoicings: 'jazz',
  version: 2,
}

const EMPTY_USER: UserData = {
  songs: {},
  trash: {},
  playlists: [],
  viewed: {},
  edited: {},
  imported: {},
  songPrefs: {},
  favorites: {},
  deleted: {},
}

let state: State = { ready: false, builtin: [], builtinPlaylists: [], user: EMPTY_USER, prefs: DEFAULT_PREFS }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function getState() {
  return state
}
/** Calls `l` after every state change (any tab's saves included). */
export function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => sel(state),
  )
}

// other tabs/windows: reload from storage when one of them saves
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('changes-sync') : null
const storage = createStore('keyval-store', 'keyval')
async function readData() {
  const [user, prefs] = await getMany(['user', 'prefs'], storage) as [UserData | undefined, AppPrefs | undefined]
  return { user: { ...EMPTY_USER, ...user }, prefs: mergePrefs(prefs) }
}
function refresh(data: Pick<State, 'user' | 'prefs'>) {
  let { user, prefs } = data
  for (const op of pendingUser) user = op(user)
  for (const op of pendingPrefs) prefs = op(prefs)
  state = { ...state, user, prefs }
  invalidate()
  emit()
}
channel?.addEventListener('message', () => {
  if (!state.ready) return
  // Keep reads in order with this tab's commits so an older read can't replace a newer save.
  queue = queue.then(readData).then(refresh).catch(() => {})
})
const pendingUser: ((u: UserData) => UserData)[] = []
const pendingPrefs: ((p: AppPrefs) => AppPrefs)[] = []

let saveTimer: number | undefined
let queue = Promise.resolve()
async function commit(edit?: (u: UserData) => UserData, editPrefs?: (p: AppPrefs) => AppPrefs) {
  const users = pendingUser.slice()
  const preferences = pendingPrefs.slice()
  if (!edit && !users.length && !preferences.length) return
  // IndexedDB serializes read-write transactions across tabs. Replay only this tab's
  // edits on top of the latest committed version, keeping them queued until commit.
  const data = await storage('readwrite', async (store) => {
    const done = promisifyRequest(store.transaction)
    try {
      const [u, p] = await Promise.all([promisifyRequest(store.get('user')), promisifyRequest(store.get('prefs'))])
      let user: UserData = { ...EMPTY_USER, ...u }
      let prefs = mergePrefs(p)
      for (const op of users) user = op(user)
      if (edit) user = edit(user)
      for (const op of preferences) prefs = op(prefs)
      if (editPrefs) prefs = editPrefs(prefs)
      if (edit || users.length) store.put(user, 'user')
      if (editPrefs || preferences.length) store.put(prefs, 'prefs')
      await done
      return { user, prefs }
    } catch (error) {
      if (store.transaction.error === null) {
        try { store.transaction.abort() } catch { /* already aborted */ }
      }
      await done.catch(() => {})
      throw error
    }
  })
  pendingUser.splice(0, users.length)
  pendingPrefs.splice(0, preferences.length)
  state = { ...state, saveError: false }
  refresh(data)
  channel?.postMessage('saved')
}
/** A draft or restore is published only on success. A failure is never replayed on a later save. */
export function saveData(edit: (u: UserData) => UserData, editPrefs?: (p: AppPrefs) => AppPrefs) {
  if (!state.ready) return Promise.reject(new Error('Library is not ready'))
  const result = queue.then(() => commit(edit, editPrefs))
  queue = result.catch(() => {})
  return result
}
function persist() {
  // never write before the stored data has been loaded, or the defaults would overwrite it
  if (!state.ready) return
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(saveInBackground, 300)
}
/** Writes pending changes now instead of after the short delay (sync saves its bookkeeping after this). */
export function flushPersist(): Promise<void> {
  clearTimeout(saveTimer)
  saveTimer = undefined
  const result = queue.then(() => commit())
  queue = result.catch(() => {
    state = { ...state, saveError: true }
    emit()
  })
  return result
}
function saveInBackground() {
  void flushPersist().catch(() => {}) // saveError offers a retry
}
// a closing or hidden page may never run the delayed save
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', saveInBackground)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveInBackground())
}

type SavedPrefs = Partial<Omit<AppPrefs, 'play'>> & {
  play?: Partial<Omit<PlaySettings, 'countIn'>> & { countIn?: PlaySettings['countIn'] | 'auto' }
}

export function mergePrefs(saved: SavedPrefs | undefined): AppPrefs {
  // fontScale (chart text size buttons) and playerOpen (now per window size, in the layout) are gone: drop them
  const prefs = saved ? (({ fontScale: _f, playerOpen: _p, ...rest }) => rest)(saved as SavedPrefs & { fontScale?: number; playerOpen?: boolean }) : undefined
  const countIn = prefs?.play?.countIn
  const play: PlaySettings = { ...DEFAULT_SETTINGS, ...prefs?.play, countIn: countIn === 'off' || countIn === '2' ? countIn : '1' }
  // the old default clicks (synthesized cowbell and rim) become the recorded sticks; a choice made since is kept
  if (prefs && (prefs.version ?? 1) < 2 && play.click1 === 'cowbell' && play.click2 === 'rim') {
    play.click1 = DEFAULT_SETTINGS.click1
    play.click2 = DEFAULT_SETTINGS.click2
  }
  if (typeof play.clickBackbeat !== 'boolean') play.clickBackbeat = DEFAULT_SETTINGS.clickBackbeat
  if (!['sparse', 'normal', 'busy', 'long'].includes(play.comping)) play.comping = DEFAULT_SETTINGS.comping
  // "speed up each chorus" from before the tempo could also slow down: a step set means speed up
  if (!['up', 'down', 'updown'].includes(play.practiceTempoMode)) play.practiceTempoMode = 'up'
  if (!(Number.isInteger(play.practiceTempoUp) && play.practiceTempoUp >= 1)) play.practiceTempoUp = DEFAULT_SETTINGS.practiceTempoUp
  // the step chosen before it was kept while off
  const step = prefs?.play?.practiceTempoStep
  if (!(typeof step === 'number' && Number.isInteger(step) && step >= 1)) play.practiceTempoStep = play.practiceTempo > 0 ? play.practiceTempo : DEFAULT_SETTINGS.practiceTempoStep
  if (!CLICK_SOUNDS.some((c) => c.id === play.click1)) play.click1 = DEFAULT_SETTINGS.click1
  if (!CLICK_SOUNDS.some((c) => c.id === play.click2)) play.click2 = DEFAULT_SETTINGS.click2
  const merged = { ...DEFAULT_PREFS, ...prefs, play, version: DEFAULT_PREFS.version }
  if (!Object.hasOwn(TRANSPOSING, merged.instrument)) merged.instrument = DEFAULT_PREFS.instrument
  if (typeof merged.diagramsFloating !== 'boolean') merged.diagramsFloating = DEFAULT_PREFS.diagramsFloating
  if (typeof merged.leftHanded !== 'boolean') merged.leftHanded = DEFAULT_PREFS.leftHanded
  if (merged.guitarVoicings !== 'jazz' && merged.guitarVoicings !== 'open') merged.guitarVoicings = DEFAULT_PREFS.guitarVoicings
  return merged
}

export function setUser(fn: (u: UserData) => UserData) {
  if (!state.ready) return
  pendingUser.push(fn)
  state = { ...state, user: fn(state.user) }
  invalidate()
  emit()
  persist()
}
export function setPrefs(fn: (p: AppPrefs) => AppPrefs) {
  if (!state.ready) return
  pendingPrefs.push(fn)
  state = { ...state, prefs: fn(state.prefs) }
  emit()
  persist()
}

// ---- derived: all songs ----
let cacheKey: unknown = null
let cacheSongs: Song[] = []
let cacheMap = new Map<string, Song>()
function invalidate() {
  cacheKey = null
}
function compute() {
  if (cacheKey === state.user.songs && cacheSongs.length) return
  const map = new Map<string, Song>()
  for (const s of state.builtin) map.set(s.id, s)
  for (const s of Object.values(state.user.songs)) map.set(s.id, s)
  cacheMap = map
  cacheSongs = [...map.values()]
  cacheKey = state.user.songs
}
export function allSongs(): Song[] {
  compute()
  return cacheSongs
}
export function songById(id: string): Song | undefined {
  compute()
  return cacheMap.get(id)
}
export function useSong(id: string | null): Song | undefined {
  useStore((s) => s.user.songs)
  useStore((s) => s.builtin)
  return id ? songById(id) : undefined
}

export async function init() {
  try {
    await load()
  } catch {
    state = { ...state, loadError: true }
    emit()
  }
}

async function load() {
  state = { ...state, loadError: false }
  emit()
  const res = await fetch('/data/library.json')
  if (!res.ok) throw new Error(`library ${res.status}`)
  const lib = (await res.json()) as {
    songs: [string, string, string, string, number, string, string, number, number, string][]
    playlists: { id?: string; name: string; songs: number[]; source?: string; sourceLabel?: string; note?: string; about?: string[]; sources?: { label: string; url: string }[] }[]
  }
  // read saved data after the download so a save from another tab meanwhile isn't lost
  const { user, prefs } = await readData()
  const builtin: Song[] = lib.songs.map((r) => ({
    id: r[9],
    title: r[0],
    composer: r[1],
    style: r[2],
    key: r[3],
    transpose: r[4],
    music: r[5],
    groove: r[6],
    bpm: r[7],
    repeats: r[8],
  }))
  const builtinPlaylists: Playlist[] = lib.playlists.map((p, i) => ({
    id: p.id ?? `bp${i}`,
    name: p.name,
    songs: p.songs.map((n) => lib.songs[n][9]),
    builtin: true,
    source: p.source,
    sourceLabel: p.sourceLabel,
    note: p.note,
    about: p.about,
    sources: p.sources,
  }))
  state = {
    ready: true,
    builtin,
    builtinPlaylists,
    user,
    prefs,
  }
  invalidate()
  emit()
}

// ---- actions ----

export class SongConflict extends Error {
  current: Song
  constructor(current: Song) {
    super('This chart changed elsewhere.')
    this.current = current
  }
}

export function saveSong(song: Song, original?: Song, expected = original) {
  const now = Date.now()
  const changes = Object.fromEntries(Object.entries(song).filter(([k, v]) => !original || original[k as keyof Song] !== v))
  const edit = (u: UserData) => {
    const current = u.songs[song.id] ?? state.builtin.find((s) => s.id === song.id)
    // Check inside the transaction, even if the other tab's notification hasn't arrived.
    if (expected && current && (Object.keys(changes) as (keyof Song)[]).some((key) =>
      current[key] !== expected[key] && current[key] !== song[key])) throw new SongConflict(current)
    const saved = original && current ? { ...current, ...changes } : song
    return {
      ...u,
      songs: { ...u.songs, [song.id]: saved },
      edited: { ...u.edited, [song.id]: now },
    }
  }
  return saveData(edit)
}

export function importSongs(songs: Omit<Song, 'id'>[], playlistName?: string): string[] {
  const {ids,apply} = prepareImport(songs,playlistName)
  setUser(apply)
  return ids
}

export function prepareImport(songs: Omit<Song, 'id'>[], playlistName?: string) {
  const ids = songs.map(() => newId())
  const playlist = playlistName && songs.length ? { id: newId(), name: playlistName } : null
  const now = Date.now()
  const apply = (u: UserData) => {
    const next = { ...u.songs }
    const imported = { ...u.imported }
    songs.forEach((s, i) => {
      const id = ids[i]
      next[id] = { ...s, id }
      imported[id] = now
    })
    const withSongs = { ...u, songs: next, imported }
    return playlist ? pl.create(withSongs, playlist.id, playlist.name, ids, state.builtinPlaylists) : withSongs
  }
  return {ids,apply}
}

export function trashSong(id: string) {
  const now = Date.now()
  setUser((u) => ({ ...u, trash: { ...u.trash, [id]: now } }))
}
export function restoreSong(id: string) {
  setUser((u) => {
    const trash = { ...u.trash }
    delete trash[id]
    return { ...u, trash }
  })
}
export function deleteForever(id: string) {
  const now = Date.now()
  setUser((u) => {
    const trash = { ...u.trash }
    delete trash[id]
    const songs = { ...u.songs }
    delete songs[id]
    const deleted = id.startsWith('b') ? { ...u.deleted, [id]: now } : u.deleted
    return { ...u, trash, songs, deleted, playlists: u.playlists.map((p) => ({ ...p, songs: p.songs.filter((s) => s !== id) })) }
  })
}
export function revertSong(id: string) {
  setUser((u) => {
    const songs = { ...u.songs }
    delete songs[id]
    const edited = { ...u.edited }
    delete edited[id]
    return { ...u, songs, edited }
  })
}

export function markViewed(id: string) {
  const now = Date.now()
  if (!songById(id)) return
  setUser((u) => ({ ...u, viewed: { ...u.viewed, [id]: now } }))
}

export function toggleFavorite(id: string) {
  const remove = !!state.user.favorites[id]
  const now = Date.now()
  setUser((u) => {
    const favorites = { ...u.favorites }
    if (remove) delete favorites[id]
    else favorites[id] = now
    return { ...u, favorites }
  })
}

export function setSongPrefs(id: string, p: SongPrefs) {
  setUser((u) => ({ ...u, songPrefs: { ...u.songPrefs, [id]: { ...u.songPrefs[id], ...p } } }))
}

export function resetSongPrefs(id: string) {
  setUser((u) => {
    const songPrefs = { ...u.songPrefs }
    delete songPrefs[id]
    return { ...u, songPrefs }
  })
}

export function createPlaylist(name: string, songs: string[] = []): string {
  const id = newId()
  setUser((u) => pl.create(u, id, name, songs, state.builtinPlaylists))
  return id
}
export function renamePlaylist(id: string, name: string) {
  setUser((u) => pl.rename(u, id, name, state.builtinPlaylists))
}
export function deletePlaylist(id: string) {
  setUser((u) => pl.remove(u, id))
}
export function restorePlaylist(p: Playlist, index: number) {
  setUser((u) => pl.insert(u, p, index))
}
export function addToPlaylist(id: string, songIds: string[]) {
  setUser((u) => pl.addSongs(u, id, songIds))
}
export function removeFromPlaylist(id: string, songIds: string | string[]) {
  setUser((u) => pl.removeSongs(u, id, typeof songIds === 'string' ? [songIds] : songIds))
}
export function togglePlaylistSongs(id: string, songIds: string[]) {
  const playlist = state.user.playlists.find((p) => p.id === id)
  if (playlist && songIds.length) setUser(pl.songToggle(playlist, songIds))
}
/** undo removing `removed` from a playlist that held `before` */
export function restorePlaylistSongs(id: string, before: string[], removed: string[]) {
  setUser((u) => pl.restoreSongs(u, id, before, removed))
}
export function movePlaylistSong(id: string, fromSong: string, toSong: string) {
  const playlist = state.user.playlists.find((p) => p.id === id)
  if (playlist) setUser(pl.songMove(playlist, fromSong, toSong))
}
/** a user copy of a playlist (built-in or not); returns the new id */
export function duplicatePlaylist(source: Playlist): string {
  const id = newId()
  setUser((u) => pl.duplicate(u, source, id, state.builtinPlaylists))
  return id
}
/** the name a playlist ended up with (after making it unique) */
export function playlistName(id: string): string | undefined {
  return state.user.playlists.find((p) => p.id === id)?.name
}
