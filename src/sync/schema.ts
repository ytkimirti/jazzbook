// Sync item format, shared by the browser and the /api/sync function.
// User data is split into small items, each with its own last-write time, so
// two devices editing different things never overwrite each other.
//
//   s:<songId>             song (user songs and edited built-ins)
//   f:<songId>             favorite (value: time it was added)
//   tr:<songId>            in trash (value: time it was trashed)
//   d:<songId>             built-in song deleted for good
//   v:<songId>             last viewed time
//   e:<songId>             last edited time
//   i:<songId>             imported time
//   sp:<songId>:<field>    one per-song player setting (tempo, style...)
//   p:<listId>             playlist name { name }
//   po:<listId>            where the playlist sits in the list of playlists (position key)
//   pm:<listId>:<songId>   song in a playlist; value: its position key in that playlist
//   pr:<path>              one app setting: pr:notation, pr:play.tempo, pr:play.volumes.bass
//
// Position keys are strings that sort in list order ("fractional indexing"),
// so adding or moving one song only rewrites that song's item.
// A null value is a tombstone (the item was deleted).

/** Bump when the item format changes: the server keeps each format apart and refuses other clients. */
export const FORMAT = 2
export const FORMAT_HEADER = 'x-sync-format'
/** Sent by the browser: the account it is syncing, so a request never lands in another account. */
export const USER_HEADER = 'x-sync-user'

export interface SyncItem {
  k: string
  t: number
  v: unknown
}

export const LIMITS = {
  itemBytes: 100_000, // one item as JSON
  requestBytes: 1_000_000, // one push body
  itemsPerPush: 1000,
  itemsPerPull: 1000,
  pullBytes: 2_000_000,
  userBytes: 10_000_000, // everything stored for one account
  userItems: 100_000,
  futureMs: 24 * 3600_000, // reject times this far ahead of the server clock
  nameChars: 80, // a playlist name (the app's limit too)
}

/** A playlist name the server accepts: cut to LIMITS.nameChars (never in the middle of a character). */
export function clampName(name: string, limit = LIMITS.nameChars): string {
  if (typeof name !== 'string' || name.length <= limit) return name
  const s = name.slice(0, limit)
  return /[\uD800-\uDBFF]$/.test(s) ? s.slice(0, -1) : s
}

/** A data epoch: a random id the server stores with an account's data, new each time the data starts over (after a delete). */
export const isEpoch = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)

/** App settings that follow the account (theme, sort and panel state stay per device). */
export const SYNCED_PREFS = ['notation', 'showAlt', 'spelling', 'chordNames', 'diagrams', 'memorize', 'instrument', 'leftHanded', 'guitarVoicings', 'play'] as const

const ID = '(?!__proto__)[A-Za-z0-9_-]{1,64}'
const NAME = '[A-Za-z][A-Za-z0-9_]{0,40}'
const KEY_RE = new RegExp(`^(?:(?:s|f|tr|d|v|e|i|p|po):${ID}|pm:${ID}:${ID}|sp:${ID}:${NAME}|pr:${NAME}(?:\\.${NAME}){0,3})$`)
const POS_RE = /^[0-9A-Za-z]{0,99}[1-9A-Za-z]$/

export function isKey(k: unknown): k is string {
  return typeof k === 'string' && KEY_RE.test(k)
}

export function prefix(k: string): string {
  const i = k.indexOf(':')
  return i < 0 ? k : k.slice(0, i)
}

/** A position key: base-62 digits, never ending in "0" (so there is always room before it). */
export const isPos = (x: unknown): x is string => typeof x === 'string' && POS_RE.test(x)

const isStr = (x: unknown, max: number) => typeof x === 'string' && x.length <= max
const isNum = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/** Shape check for one item value (null = deleted). */
export function isValidValue(k: string, v: unknown): boolean {
  if (v === null) return true
  switch (prefix(k)) {
    case 'f':
    case 'tr':
    case 'd':
    case 'v':
    case 'e':
    case 'i':
      return isNum(v)
    case 's':
      return isSong(v) && v.id === k.slice(2)
    case 'sp':
      return isNum(v) || isStr(v, 100)
    case 'p':
      return isObj(v) && isStr(v.name, LIMITS.nameChars)
    case 'po':
    case 'pm':
      return isPos(v)
    case 'pr':
      // any JSON: newer versions may add settings this one doesn't know
      return v !== undefined
  }
  return false
}

export function isSong(v: unknown, local = false): v is { id: string } & Record<string, unknown> {
  return (
    isObj(v) &&
    isStr(v.id, 64) &&
    isStr(v.title, local ? Infinity : 500) &&
    isStr(v.composer ?? '', local ? Infinity : 500) &&
    isStr(v.style ?? '', local ? Infinity : 200) &&
    isStr(v.key ?? '', local ? Infinity : 20) &&
    isStr(v.music, local ? Infinity : 60_000) &&
    (v.groove === undefined || isStr(v.groove, local ? Infinity : 200)) &&
    (v.bpm === undefined || isNum(v.bpm)) &&
    (v.repeats === undefined || isNum(v.repeats)) &&
    (v.transpose === undefined || isNum(v.transpose))
  )
}

/** Why the server refuses an item ("future" = stamped too far ahead of the server clock). */
export type ItemError = 'not an object' | 'bad key' | 'bad time' | 'future' | 'missing value' | 'bad value' | 'too large'

/** Validates one pushed item; returns the reason it is refused, or null. */
export function checkItem(x: unknown, now: number): ItemError | null {
  if (!isObj(x)) return 'not an object'
  if (!isKey(x.k)) return 'bad key'
  if (!Number.isSafeInteger(x.t) || (x.t as number) < 1) return 'bad time'
  if ((x.t as number) > now + LIMITS.futureMs) return 'future'
  if (!('v' in x)) return 'missing value'
  if (!isValidValue(x.k, x.v)) return 'bad value'
  if (JSON.stringify(x.v).length > LIMITS.itemBytes) return 'too large'
  return null
}
