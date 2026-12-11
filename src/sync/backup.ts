// Backup file: all user data (songs, edits, playlists, favorites, settings) as
// one versioned JSON file. Restoring validates it and either merges it into the
// data on this device or replaces that data.
import type { AppPrefs, Playlist, SongPrefs, UserData } from '../state/store'
import type { Song } from '../lib/ireal'
import { clampName, isSong } from './schema'

export const BACKUP_VERSION = 2

export interface Backup {
  user: UserData
  prefs: Partial<AppPrefs>
  exportedAt?: string
}

export function makeBackup(user: UserData, prefs: AppPrefs, now = new Date()): string {
  return JSON.stringify({ app: 'jazzbook', kind: 'backup', v: BACKUP_VERSION, exportedAt: now.toISOString(), user, prefs })
}

export function backupFileName(now = new Date()) {
  return `jazzbook-backup-${now.toISOString().slice(0, 10)}.json`
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

function stamps(x: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (isObj(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  return out
}

/** Reads a backup file (this format or the older "changes" v1 one). Throws a readable Error if it isn't one. */
export function parseBackup(text: string): Backup {
  let d: unknown
  try {
    d = JSON.parse(text)
  } catch {
    throw new Error('That file is not a Jazzbook backup.')
  }
  if (!isObj(d) || !(d.app === 'jazzbook' || d.app === 'changes') || !isObj(d.user)) throw new Error('That file is not a Jazzbook backup.')
  if (typeof d.v !== 'number' || d.v > BACKUP_VERSION) throw new Error('This backup was made by a newer version of Jazzbook. Reload the app and try again.')
  const u = d.user
  const songs: Record<string, Song> = {}
  if (isObj(u.songs)) for (const [id, s] of Object.entries(u.songs)) if (isSong(s, true) && s.id === id) {
    // Local backups include charts too large for sync. Old files can omit metadata.
    const raw = s as unknown as Song
    songs[id] = { transpose: 0, bpm: 0, repeats: 0, groove: '', ...s, title: raw.title, music: raw.music,
      composer: raw.composer ?? '', style: raw.style ?? '', key: raw.key ?? 'C' }
  }
  const playlists: Playlist[] = []
  if (Array.isArray(u.playlists))
    for (const p of u.playlists)
      if (isObj(p) && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.songs) && !p.builtin)
        playlists.push({ id: p.id, name: clampName(p.name.trim()) || 'Untitled Playlist', songs: p.songs.filter((s): s is string => typeof s === 'string') })
  const songPrefs: Record<string, SongPrefs> = {}
  if (isObj(u.songPrefs)) for (const [id, sp] of Object.entries(u.songPrefs)) if (isObj(sp)) songPrefs[id] = sp as SongPrefs
  const user: UserData = {
    songs,
    trash: stamps(u.trash),
    playlists,
    viewed: stamps(u.viewed),
    edited: stamps(u.edited),
    imported: stamps(u.imported),
    songPrefs,
    favorites: stamps(u.favorites),
    deleted: stamps(u.deleted),
  }
  return { user, prefs: isObj(d.prefs) ? (d.prefs as Partial<AppPrefs>) : {}, exportedAt: typeof d.exportedAt === 'string' ? d.exportedAt : undefined }
}

export function backupSummary(b: Backup) {
  return {
    songs: Object.keys(b.user.songs).length,
    playlists: b.user.playlists.length,
    favorites: Object.keys(b.user.favorites).length,
  }
}

const maxMerge = (a: Record<string, number>, b: Record<string, number>) => {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v)
  return out
}

/**
 * Merges a backup into local data without losing anything on either side:
 * songs keep whichever copy was edited last, playlists with the same id gain
 * the songs they're missing, favorites and history are combined.
 */
export function mergeBackup(local: UserData, b: UserData): UserData {
  const songs = { ...local.songs }
  const editedAt = (u: UserData, id: string) => Math.max(u.edited[id] ?? 0, u.imported[id] ?? 0)
  for (const [id, s] of Object.entries(b.songs)) if (!songs[id] || editedAt(b, id) > editedAt(local, id)) songs[id] = s
  const playlists = local.playlists.map((p) => {
    const other = b.playlists.find((x) => x.id === p.id)
    return other ? { ...p, songs: [...p.songs, ...other.songs.filter((s) => !p.songs.includes(s))] } : p
  })
  for (const p of b.playlists) if (!playlists.some((x) => x.id === p.id)) playlists.push(p)
  const songPrefs = { ...b.songPrefs, ...local.songPrefs }
  // A merge must never hide an active local chart. Only newly added songs
  // inherit the backup's trash status. Permanent removals belong to Replace.
  const trash = { ...local.trash }
  for (const [id, at] of Object.entries(b.trash)) {
    if (!local.songs[id] && b.songs[id] && !id.startsWith('b')) trash[id] = at
  }
  return {
    ...local,
    songs,
    playlists,
    songPrefs,
    trash,
    viewed: maxMerge(local.viewed, b.viewed),
    edited: maxMerge(local.edited, b.edited),
    imported: maxMerge(local.imported, b.imported),
    favorites: maxMerge(local.favorites, b.favorites),
  }
}

/** Replaces local data with the backup's (fields this format doesn't know about are kept). */
export function replaceWithBackup(local: UserData, b: UserData): UserData {
  return { ...local, ...b }
}

/**
 * Settings to restore from a backup (pass the result through mergePrefs). They
 * keep the backup's own settings version, so an old backup gets the same
 * upgrades as old saved settings (old default clicks become the new ones).
 */
export function restorePrefs(current: AppPrefs, saved: Partial<AppPrefs>): Partial<AppPrefs> {
  return { ...current, ...saved, version: 'play' in saved ? (saved.version ?? 1) : current.version }
}
