// Sync engine: tracks what changed locally since the last sync (by comparing
// item hashes with a saved "shadow" of the last known state), pulls remote
// changes, and pushes local ones. Last writer wins per item; deletes are
// tombstones. An edit is stamped with the time it was made (see touch), on the
// server's clock (the device clock corrected by the offset seen in server
// replies). Pure logic: storage, network and clock are injected.
import type { AppPrefs, UserData } from '../state/store'
import { flatten, flattenPrefs, hashValue, intrinsicTime, LISTS, positionsOf, type Change, type Positions } from './items'
import { checkItem, isKey, isValidValue, LIMITS, prefix, type SyncItem } from './schema'

export interface Shadow {
  /** server revision this device has pulled up to */
  rev: number
  /** item key -> [value hash (0 = deleted), last write time] */
  items: Record<string, [number, number]>
  /** keys changed here and not yet accepted by the server */
  dirty: Record<string, 1>
  /** true until the first full sync with this account finished */
  first: boolean
  /** playlist position keys (see items.ts) */
  pos: Positions
  /**
   * Values from the account that this version stores differently (a click
   * sound it doesn't know, a setting it doesn't have): key -> [hash of what
   * this device keeps instead, the account's value]. While the local value
   * stays the same it is not an edit, so the account's value is never overwritten.
   */
  raw: Record<string, [number, unknown]>
  /** items the server refused: key -> [value hash, reason]; retried when the value changes */
  held: Record<string, [number, string]>
  /** server clock minus device clock, in ms */
  skew: number
  /** the account's data epoch this device synced with (see server.ts); unset until the first reply that has one */
  epoch?: string
  /** the account's data was deleted (or deleted and uploaded again) elsewhere: nothing syncs until restart() */
  paused: boolean
  /**
   * Items from the account that can't be applied here yet: a playlist's songs
   * or position that arrived before the playlist itself (the playlist was
   * refused, or is in a later request). key -> value. They are applied when
   * the playlist arrives and are never taken for local deletes.
   */
  pend: Record<string, unknown>
  /** playlist names changed here and not synced yet: key -> time of the version this device had before (see applyRemote) */
  seen: Record<string, number>
  /** when this was last saved: edits found after loading it were made after that, and are stamped with it */
  saved?: number
}

export const newShadow = (): Shadow => ({ rev: 0, items: {}, dirty: {}, first: true, pos: {}, raw: {}, held: {}, skew: 0, paused: false, pend: {}, seen: {} })

/** A saved shadow, or a fresh one if it is missing. */
export const loadShadow = (saved: unknown): Shadow => ({ ...newShadow(), ...(saved as Partial<Shadow> | undefined) })

export interface PullResult {
  rev: number
  items: SyncItem[]
  more: boolean
  /** the account's data epoch ("" or missing: none yet) */
  epoch?: string
  /** server clock */
  now?: number
}
export interface PushResult {
  /** the account's data epoch is not the one the push expected: nothing was written */
  reset?: boolean
  epoch?: string
  rev: number
  /** true when nobody else wrote since `base`, so the caller can move its cursor to `rev` */
  ff: boolean
  /** items the server kept its own (newer) version of */
  rejected: SyncItem[]
  /** items the server refused, with the reason (see checkItem) */
  invalid?: { k: string; error: string }[]
  now?: number
}
export interface Transport {
  pull(since: number): Promise<PullResult>
  /** `epoch`: the data epoch this device synced with ("" = none yet: any) */
  push(base: number, items: SyncItem[], epoch: string): Promise<PushResult>
}

export interface Local {
  get(): { user: UserData; prefs: AppPrefs }
  /** apply remote changes to local data (see applyChanges) */
  apply(changes: Change[], pos: Positions): void
  /** the app's default settings: on a first sync, an account value equal to the default doesn't replace a setting chosen here */
  defaults?(): AppPrefs
}

/** The account's synced data is gone from the server (deleted, or reset). */
export class SyncReset extends Error {
  constructor() {
    super('The synced data for this account was deleted.')
  }
}
/** The engine was stopped (signed out, or another account) while a request was in flight. */
export class SyncCancelled extends Error {
  constructor() {
    super('cancelled')
  }
}

/** The playlist an item belongs to (its songs and its position), or null. */
export function parentOf(k: string): string | null {
  const p = prefix(k)
  if (p === 'po') return k.slice(3)
  if (p === 'pm') return k.slice(3, k.indexOf(':', 3))
  return null
}

export class SyncEngine {
  shadow: Shadow
  private local: Local
  private transport: Transport
  private now: () => number
  private cancelled = false
  private defaults: Map<string, number> | null = null
  /** time of the first change to the data not recorded by diff() yet */
  private touched: number | undefined

  constructor(shadow: Shadow, local: Local, transport: Transport, now: () => number = Date.now) {
    this.shadow = shadow
    this.local = local
    this.transport = transport
    this.now = now
    this.touched = shadow.saved
  }

  /** The data just changed: diff() stamps what changed with this time, however late it runs. */
  touch() {
    this.touched ??= this.time()
  }

  /** Stops this engine: results of requests still in flight are dropped. */
  cancel() {
    this.cancelled = true
  }
  private check() {
    if (this.cancelled) throw new SyncCancelled()
  }

  /** Current time on the server's clock. */
  time(): number {
    return Math.round(this.now() + this.shadow.skew)
  }

  /** Local changes not on the server yet. */
  pending(): number {
    return Object.keys(this.shadow.dirty).length
  }
  /** Items the server refuses (kept on this device and retried when they change). */
  problems(): string[] {
    return Object.entries(this.shadow.held).map(([k, [, why]]) => `${k}: ${why}`)
  }

  private isDefault(k: string, v: unknown): boolean {
    if (!this.local.defaults || prefix(k) !== 'pr') return false
    if (!this.defaults) {
      this.defaults = new Map()
      for (const [dk, dv] of flattenPrefs(this.local.defaults())) this.defaults.set(dk, hashValue(dv))
    }
    const h = this.defaults.get(k)
    return h !== undefined && h === hashValue(v)
  }

  /** Learns the server clock from a reply that left at `sent` (device clock). */
  private learnClock(serverNow: unknown, sent: number) {
    if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) return
    const skew = Math.round(serverNow - (sent + this.now()) / 2)
    const delta = skew - this.shadow.skew
    if (Math.abs(delta) < 1000) return
    if (Math.abs(delta) > 60_000) {
      // the device clock jumped: edits stamped with it move with it
      for (const k in this.shadow.dirty) {
        const it = this.shadow.items[k]
        if (it && it[1] > 1) it[1] = Math.max(2, it[1] + delta)
      }
    }
    this.shadow.skew = skew
  }

  /** Records local changes since the last call; returns true if anything changed. */
  diff(): boolean {
    const { user, prefs } = this.local.get()
    const sh = this.shadow
    sh.pos = positionsOf(user, sh.pos)
    const flat = flatten(user, prefs, sh.pos)
    let changed = false
    const at = this.touched ?? this.time()
    this.touched = undefined
    const stamp = (prev: [number, number] | undefined) => Math.max(at, (prev?.[1] ?? 0) + 1)
    for (const [k, v] of flat) {
      if (k in sh.pend) delete sh.pend[k] // here now (the playlist came back)
      const h = hashValue(v)
      const prev = sh.items[k]
      if (prev && prev[0] === h) continue
      const raw = sh.raw[k]
      if (raw) {
        if (raw[0] === h) continue // still the account's value, as this version stores it
        delete sh.raw[k]
      }
      if (sh.held[k] && sh.held[k][0] !== h) delete sh.held[k]
      let t: number
      if (!prev && sh.first) {
        if (this.isDefault(k, v)) {
          sh.items[k] = [h, 0] // an untouched default: anything the account has wins, nothing to upload
          continue
        }
        t = intrinsicTime(k, v, user)
      } else t = stamp(prev)
      if (prefix(k) === 'p' && !sh.dirty[k]) sh.seen[k] = prev?.[1] ?? 0
      sh.items[k] = [h, t]
      sh.dirty[k] = 1
      changed = true
    }
    for (const k in sh.items) {
      const prev = sh.items[k]
      if (prev[0] === 0 || flat.has(k)) continue
      if (sh.raw[k]?.[0] === 0) continue // a setting this version doesn't keep
      if (k in sh.pend) continue // waiting for its playlist: not deleted here
      delete sh.held[k] // deleted here: a tombstone is never refused, and frees what waited on it
      sh.items[k] = [0, stamp(prev)]
      sh.dirty[k] = 1
      changed = true
    }
    return changed
  }

  /** Merges remote items into the shadow and local data. */
  applyRemote(items: SyncItem[]) {
    this.diff() // local edits made while the request was in flight count as newer
    const sh = this.shadow
    const changes: Change[] = []
    const { user, prefs } = this.local.get()
    let flat: Map<string, unknown> | null = null
    for (const r of items) {
      // skip anything this version can't read, so it is never mistaken for a local delete
      if (!isKey(r.k) || !isValidValue(r.k, r.v) || !Number.isFinite(r.t)) continue
      const h = hashValue(r.v)
      const prev = sh.items[r.k]
      // a playlist deleted on one device and renamed on another: the delete wins, whatever the times
      const del = !!prev && !!sh.dirty[r.k] && prefix(r.k) === 'p' && (r.v === null) !== (prev[0] === 0)
      if (del && prev[0] === 0) {
        prev[1] = Math.max(prev[1], r.t + 1) // deleted here: stays deleted, and goes out newer than their rename
        continue
      }
      // (their delete wins only if this device renamed without having seen it: not its own delete, undone since)
      if (del ? r.t > (sh.seen[r.k] ?? 0) : !prev || r.t > prev[1] || (r.t === prev[1] && h !== prev[0])) {
        flat ??= flatten(user, prefs, sh.pos)
        const mine = flat.get(r.k)
        if (sh.first && sh.dirty[r.k] && mine !== undefined && (r.v === null || (this.isDefault(r.k, r.v) && !this.isDefault(r.k, mine)))) {
          // first sign-in: what this device has (a song edit, a favorite, a setting) beats the account's delete, revert or untouched default
          sh.items[r.k] = [prev[0], Math.max(this.time(), r.t + 1)]
          sh.dirty[r.k] = 1
          continue
        }
        // remote is newer (or wins a same-time tie): take it
        sh.items[r.k] = [h, r.t]
        delete sh.dirty[r.k]
        delete sh.raw[r.k]
        delete sh.held[r.k]
        this.setPos(r.k, r.v)
        if (hashValue(mine ?? null) !== h || r.k in sh.pend) changes.push({ k: r.k, v: r.v })
      } else if (r.t === prev[1]) {
        delete sh.dirty[r.k] // server already has exactly this
      } else {
        sh.dirty[r.k] = 1 // ours is newer: make sure it gets pushed
      }
    }
    const ready = this.holdOrphans(changes, user.playlists.map((p) => p.id))
    if (!ready.length) return
    this.local.apply(ready, sh.pos)
    // settings this version stores differently (or not at all) are remembered as they came
    const settings = ready.filter((c) => prefix(c.k) === 'pr')
    if (settings.length) {
      const now = flattenPrefs(this.local.get().prefs)
      for (const c of settings) {
        const h = hashValue(now.get(c.k) ?? null)
        if (h !== hashValue(c.v)) sh.raw[c.k] = [h, c.v]
      }
    }
  }

  /** Records a playlist position item in the shadow's position keys. */
  private setPos(k: string, v: unknown) {
    const p = prefix(k)
    if (p !== 'pm' && p !== 'po') return
    const [list, id] = p === 'pm' ? k.slice(3).split(':') : [LISTS, k.slice(3)]
    const m = (this.shadow.pos[list] = { ...this.shadow.pos[list] })
    if (v === null) delete m[id]
    else m[id] = v as string
  }

  /**
   * Keeps back the changes that belong to a playlist this device doesn't have
   * (see Shadow.pend), and adds the kept ones whose playlist is here now.
   * `lists`: the playlists on this device before `changes`.
   */
  private holdOrphans(changes: Change[], lists: string[]): Change[] {
    const sh = this.shadow
    const have = new Set(lists)
    for (const c of changes) {
      if (prefix(c.k) !== 'p') continue
      if (c.v === null) have.delete(c.k.slice(2))
      else have.add(c.k.slice(2))
    }
    const out: Change[] = []
    const seen = new Set<string>()
    for (const c of changes) {
      const list = parentOf(c.k)
      if (list !== null && !have.has(list)) {
        if (c.v === null) delete sh.pend[c.k]
        else sh.pend[c.k] = c.v
        continue
      }
      delete sh.pend[c.k]
      out.push(c)
      seen.add(c.k)
    }
    for (const k in sh.pend) {
      if (!have.has(parentOf(k) ?? '') || seen.has(k)) continue
      const v = sh.pend[k]
      delete sh.pend[k]
      this.setPos(k, v)
      out.push({ k, v })
    }
    return out
  }

  /** Stops syncing until the user decides what to do (see restart). */
  private pause(): never {
    this.shadow.paused = true
    throw new SyncReset()
  }

  async pull() {
    const sh = this.shadow
    if (sh.paused) throw new SyncReset()
    const all: SyncItem[] = []
    let since = sh.rev
    for (;;) {
      const sent = this.now()
      const res = await this.transport.pull(since)
      this.check()
      this.learnClock(res.now, sent)
      const epoch = res.epoch || undefined
      // another data epoch (or none): the account's data was deleted, and maybe uploaded again, elsewhere.
      // Without one yet (synced before epochs existed): the revision going backwards says the same.
      if ((sh.epoch !== undefined && epoch !== sh.epoch) || res.rev < since) this.pause()
      sh.epoch ??= epoch
      all.push(...res.items)
      since = res.rev
      if (!res.more) break
    }
    // all pages at once, so a playlist and its songs always arrive together
    this.applyRemote(all)
    this.shadow.rev = since
  }

  /** After a SyncReset, the user agreed: upload everything on this device to the account (merged with whatever it has now). */
  restart() {
    // Include edits made while the reset prompt was open, before the next deferred diff.
    this.diff()
    const sh = this.shadow
    sh.rev = 0
    sh.epoch = undefined
    sh.paused = false
    // items waiting for a playlist were the old data's: they never were on this device
    for (const k in sh.pend) delete sh.items[k]
    sh.pend = {}
    // A deletion from the previous data lifetime must never delete a recovered
    // item when this device merges into the new one.
    sh.dirty = {}
    sh.seen = {}
    for (const k in sh.items) {
      if (!sh.items[k][0]) {
        delete sh.items[k]
        delete sh.raw[k]
        delete sh.held[k]
      } else if (sh.items[k][1] > 0) sh.dirty[k] = 1
    }
  }

  async push() {
    let restamps = 0
    for (;;) {
      const sh = this.shadow
      if (sh.paused) throw new SyncReset()
      const { user, prefs } = this.local.get()
      const flat = flatten(user, prefs, sh.pos)
      const now = this.time()
      const ready: SyncItem[] = []
      for (const k of Object.keys(sh.dirty)) {
        if (k in sh.pend) {
          delete sh.dirty[k] // the account's own value, not on this device yet: nothing to send
          continue
        }
        if (sh.held[k]) continue
        const it = (sh.items[k] ??= [hashValue(flat.get(k) ?? null), now])
        // stamped by a clock that was far ahead: the server would refuse it, so use its time now
        if (it[1] > now + LIMITS.futureMs / 2) it[1] = now
        const item = { k, t: it[1], v: flat.get(k) ?? null }
        const err = checkItem(item, now)
        if (err) {
          sh.held[k] = [hashValue(item.v), err] // too large or malformed: stays here, reported, retried when it changes
          continue
        }
        ready.push(item)
      }
      // a playlist the server refuses holds back its songs and position (they wait here, still unsynced);
      // playlists go first, so a push split over several requests never sends songs before their playlist
      const waits = (k: string) => {
        const list = parentOf(k)
        return list !== null && !!sh.held[`p:${list}`]
      }
      const todo = ready.filter((it) => !waits(it.k)).sort((a, b) => Number(prefix(a.k) !== 'p') - Number(prefix(b.k) !== 'p'))
      if (!todo.length) return
      const batch: SyncItem[] = []
      let bytes = 0
      for (const item of todo) {
        const size = JSON.stringify(item.v).length + item.k.length + 40
        if (batch.length && (batch.length >= LIMITS.itemsPerPush || bytes + size > LIMITS.requestBytes * 0.9)) break
        batch.push(item)
        bytes += size
      }
      const base = sh.rev
      const sent = this.now()
      const res = await this.transport.push(base, batch, sh.epoch ?? '')
      this.check()
      this.learnClock(res.now, sent)
      if (res.reset) this.pause() // the data was deleted (or replaced) since this device last pulled: nothing was written
      sh.epoch ??= res.epoch || undefined
      const invalid = new Map((res.invalid ?? []).map((x) => [x.k, x.error]))
      let future = false
      for (const it of batch) {
        const why = invalid.get(it.k)
        const cur = sh.items[it.k]
        if (why === 'future' && restamps < 3) {
          // the server's clock disagrees: restamp with it and send again
          if (cur?.[1] === it.t) cur[1] = this.time()
          future = true
        } else if (why) {
          sh.held[it.k] = [hashValue(it.v), why] // kept here and reported; retried when it changes
        } else if (cur?.[1] === it.t) {
          delete sh.dirty[it.k] // (left dirty if it changed again while the request was in flight)
          delete sh.seen[it.k]
        }
      }
      if (future) restamps++
      if (res.rejected.length) this.applyRemote(res.rejected)
      if (res.ff && sh.rev === base) sh.rev = res.rev
    }
  }

  /** One full round: record local changes, pull, push. */
  async sync() {
    const sh = this.shadow
    if (sh.paused) throw new SyncReset()
    for (const k in sh.held) if (sh.held[k][1] === 'future') delete sh.held[k]
    this.diff()
    await this.pull()
    this.diff() // applying remote data can change derived items (playlist positions)
    await this.push()
    sh.first = false
  }
}
