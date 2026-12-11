import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import type { Song } from '../lib/ireal'
import { mergePrefs, type AppPrefs, type UserData } from '../state/store'
import { backupSummary, makeBackup, mergeBackup, parseBackup, replaceWithBackup, restorePrefs } from './backup'
import { RedisStore } from '../../api/_store'
import { memoryKV, TakeStore } from '../record/storage'
import { deletedSongTakes, type TakeMeta } from '../record/takes'
import { SyncCancelled, SyncReset, type Shadow, type Transport } from './engine'
import { applyChanges, assignPositions, between, flatten, sortByPos, type Positions } from './items'
import { clampName, FORMAT, FORMAT_HEADER, LIMITS, USER_HEADER, type SyncItem } from './schema'
import { handle, MemoryStore, namespace, originAllowed, type Deps, type ServerEnv } from './server'
import { dataSummary, deleteAccount, finishOutcome, hasData, isSignInReturn, parseFlag, resumeOutcome, retryDelay, startAction, SyncSession, type Owner } from './session'

// ---- fakes ----

const T0 = 1_750_000_000_000
/** Real time, shared by the server and every device (each device clock may be off). */
class World {
  t = T0
}

class HttpError extends Error {
  status: number
  constructor(status: number, m: string) {
    super(m)
    this.status = status
  }
}

const ORIGIN = 'http://localhost:4653'

/** The real request handler (src/sync/server.ts) over the in-memory store. Tokens are just user ids. */
class Server {
  world: World
  store: MemoryStore
  env: ServerEnv = { VERCEL_ENV: 'development' }
  constructor(world: World, store = new MemoryStore()) {
    this.world = world
    this.store = store
  }
  deps(): Deps {
    return { env: this.env, verify: async (t) => ({ sub: t, azp: ORIGIN }), limit: async () => true, store: this.store, now: () => this.world.t }
  }
  /** items the server refuses with this reason (a rule the client doesn't know), on top of the real checks */
  refuse?: (k: string) => string | undefined
  async request(token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const refuse = this.refuse
    if (method === 'POST' && refuse && body) {
      const b = body as { items: SyncItem[] }
      const refused = b.items.filter((it) => refuse(it.k)).map((it) => ({ k: it.k, error: refuse(it.k)! }))
      this.refuse = undefined
      try {
        const res = await this.request(token, method, path, { ...b, items: b.items.filter((it) => !refuse(it.k)) }, headers)
        if (!res.ok) return res
        const j = (await res.json()) as { invalid?: unknown[] }
        return Response.json({ ...j, invalid: [...(j.invalid ?? []), ...refused] })
      } finally {
        this.refuse = refuse
      }
    }
    return handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, [FORMAT_HEADER]: String(FORMAT), 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      this.deps(),
    )
  }
  async call<T>(token: string, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const res = await this.request(token, method, path, body, headers)
    const j = await res.json()
    if (!res.ok) throw new HttpError(res.status, (j as { error: string }).error)
    return j as T
  }
  /** what the account has stored: key -> value */
  data(uid: string): Record<string, unknown> {
    const u = this.store.users.get(uid)
    const out: Record<string, unknown> = {}
    for (const [k, raw] of u?.items ?? []) out[k] = JSON.parse(raw.slice(raw.indexOf('|') + 1))
    return out
  }
  time(uid: string, k: string) {
    const raw = this.store.users.get(uid)?.items.get(k)
    return raw ? Number(raw.slice(0, raw.indexOf('|'))) : undefined
  }
  /** writes items as another client would (bypassing any device) */
  put(uid: string, items: SyncItem[]) {
    return this.call(uid, 'POST', '/api/sync', { base: 0, items })
  }
}

const PREFS: AppPrefs = mergePrefs(undefined)
const emptyUser = (): UserData => ({ songs: {}, trash: {}, playlists: [], viewed: {}, edited: {}, imported: {}, songPrefs: {}, favorites: {}, deleted: {} })
const song = (id: string, title: string): Song => ({ id, title, composer: 'Me', style: 'Swing', key: 'C', transpose: 0, music: 'C^7|D-7|G7|C^7Z', groove: '', bpm: 0, repeats: 0 })

/**
 * One browser: its data (in memory and "saved"), localStorage owner, saved
 * sync bookkeeping, and the account Clerk says is signed in. Uses the real
 * SyncSession and engine.
 */
class Device {
  world: World
  server: Server
  user = emptyUser()
  prefs: AppPrefs = PREFS
  offset = 0 // device clock error
  online = true
  clerkUser: string | null = null
  ownerRec: Owner | null = null
  shadows = new Map<string, Shadow>()
  saved = { user: this.user, prefs: this.prefs }
  log: string[] = []
  /** saving the data fails (storage full, or broken) */
  failFlush = false
  /** runs while a request is on the wire (before its reply is used) */
  gate?: () => Promise<void> | void
  session: SyncSession

  constructor(world: World, server: Server, user?: UserData) {
    this.world = world
    this.server = server
    if (user) this.user = this.saved.user = user
    this.session = this.makeSession()
  }

  makeSession() {
    return new SyncSession({
      owner: {
        get: () => this.ownerRec,
        set: (o) => {
          this.log.push(`owner ${o?.id ?? 'nobody'}`)
          this.ownerRec = o
        },
      },
      shadows: {
        get: async (uid) => structuredClone(this.shadows.get(uid)),
        set: async (uid, s) => {
          this.log.push('shadow')
          this.shadows.set(uid, structuredClone(s))
        },
        del: async (uid) => void this.shadows.delete(uid),
      },
      data: {
        get: () => ({ user: this.user, prefs: this.prefs }),
        apply: (changes, pos) => {
          const user = changes.filter((c) => !c.k.startsWith('pr:'))
          const prefs = changes.filter((c) => c.k.startsWith('pr:'))
          if (user.length) this.user = applyChanges(this.user, this.prefs, user, pos).user
          if (prefs.length) this.prefs = mergePrefs(applyChanges(this.user, this.prefs, prefs).prefs)
        },
        set: ({ user, prefs }) => {
          this.user = user
          this.prefs = prefs
        },
        flush: async () => {
          if (this.failFlush) throw new Error('storage full')
          this.log.push('data')
          this.saved = { user: this.user, prefs: this.prefs }
        },
        defaults: () => PREFS,
      },
      transport: (uid, live) => this.transport(uid, live),
      now: () => this.world.t + this.offset,
    })
  }

  transport(uid: string, live: () => boolean): Transport {
    const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      if (!this.online) throw new TypeError('Failed to fetch')
      if (!live() || this.clerkUser !== uid) throw new SyncCancelled()
      const token = this.clerkUser
      const res = await this.server.call<T>(token, method, path, body, { [USER_HEADER]: uid })
      await this.gate?.()
      if (!live()) throw new SyncCancelled()
      return res
    }
    return {
      pull: (since) => call('GET', `/api/sync?since=${since}`),
      push: (base, items, epoch) => call('POST', '/api/sync', { base, epoch, items }),
    }
  }

  get engine() {
    return this.session.engine!
  }
  /** Clerk signed in as `uid`; returns what the session decided. The engine runs for whoever owns the data (like client.ts). */
  async signIn(uid: string) {
    this.clerkUser = uid
    const r = await this.session.signIn(uid, `${uid}@example.com`)
    await this.session.start()
    return r
  }
  async confirmSwitch() {
    await this.session.confirmSwitch()
    await this.session.start()
  }
  async signOut(mode: 'keep' | 'remove' | 'detach' | 'local' = 'keep') {
    await this.session.signOut(mode)
    this.clerkUser = null
    await this.session.start()
  }
  edit(fn: (u: UserData) => UserData, dt = 1000) {
    this.world.t += dt
    this.user = fn(this.user)
    this.session.engine?.diff()
  }
  /** an edit as the app makes it: the engine hears of it at once and records it a while later (see client.ts) */
  editLater(fn: (u: UserData) => UserData, dt = 1000) {
    this.world.t += dt
    this.user = fn(this.user)
    this.session.engine?.touch()
  }
  setPrefs(fn: (p: AppPrefs) => AppPrefs, dt = 1000) {
    this.world.t += dt
    this.prefs = fn(this.prefs)
    this.session.engine?.diff()
  }
  sync() {
    this.world.t += 10
    return this.engine.sync()
  }
  /** the page is closed and opened again: only what was saved survives. It starts from what it saved, without asking Clerk. */
  async reload() {
    this.user = this.saved.user
    this.prefs = this.saved.prefs
    this.session = this.makeSession()
    if (this.clerkUser) await this.session.signIn(this.clerkUser)
    await this.session.start()
  }
}

/** A device already signed in to `uid`. */
async function signedIn(world: World, server: Server, uid: string, user?: UserData) {
  const d = new Device(world, server, user)
  await d.signIn(uid)
  return d
}

const fav = (id: string, t: number) => (u: UserData) => ({ ...u, favorites: { ...u.favorites, [id]: t } })
const unfav = (id: string) => (u: UserData) => {
  const favorites = { ...u.favorites }
  delete favorites[id]
  return { ...u, favorites }
}
const addPlaylist = (id: string, name: string, songs: string[] = []) => (u: UserData) => ({ ...u, playlists: [...u.playlists, { id, name, songs }] })
const editList = (id: string, fn: (songs: string[]) => string[]) => (u: UserData) => ({ ...u, playlists: u.playlists.map((p) => (p.id === id ? { ...p, songs: fn(p.songs) } : p)) })
const renameList = (id: string, name: string) => (u: UserData) => ({ ...u, playlists: u.playlists.map((p) => (p.id === id ? { ...p, name } : p)) })
const songsOf = (d: Device, id: string) => d.user.playlists.find((p) => p.id === id)?.songs
/** the bookkeeping saved for `uid` on a device (under any of its owner records) */
const shadowsOf = (d: Device, uid: string) => [...d.shadows].filter(([k]) => k === uid || k.startsWith(`${uid}:`)).map(([, s]) => s)
const sameData = (a: Device, b: Device) => expect(Object.fromEntries(flatten(a.user, a.prefs))).toEqual(Object.fromEntries(flatten(b.user, b.prefs)))

function setup() {
  const world = new World()
  const server = new Server(world)
  return { world, server }
}

// ---- tests ----

describe('sync', () => {
  test('a favorite and a playlist made on one device show up on another, and deleting them there removes them here', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit(fav('b1', 5))
    a.edit(addPlaylist('u1', 'Gig', ['b1']))
    await a.sync()
    await b.sync()
    expect(b.user.favorites).toEqual({ b1: 5 })
    expect(b.user.playlists).toEqual([{ id: 'u1', name: 'Gig', songs: ['b1'] }])

    b.edit(unfav('b1'))
    b.edit((u) => ({ ...u, playlists: [] }))
    await b.sync()
    await a.sync()
    expect(a.user.favorites).toEqual({})
    expect(a.user.playlists).toEqual([])
    sameData(a, b)
  })

  test('conflicting edits to the same song: the later edit wins on both devices', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit((u) => ({ ...u, songs: { u9: song('u9', 'Draft') } }))
    await a.sync()
    await b.sync()
    a.online = b.online = false
    a.edit((u) => ({ ...u, songs: { u9: song('u9', 'From A') } }), 1000)
    b.edit((u) => ({ ...u, songs: { u9: song('u9', 'From B') } }), 5000) // later
    a.online = b.online = true
    await b.sync()
    await a.sync()
    await b.sync()
    expect(a.user.songs.u9.title).toBe('From B')
    expect(b.user.songs.u9.title).toBe('From B')

    // and the other way round: the earlier edit pushed last still loses
    b.edit((u) => ({ ...u, songs: { u9: song('u9', 'B older') } }), 1000)
    a.edit((u) => ({ ...u, songs: { u9: song('u9', 'A again') } }), 4000)
    await a.sync()
    await b.sync()
    expect(b.user.songs.u9.title).toBe('A again')
    sameData(a, b)
  })

  test('edits to different items of the same account merge', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit(fav('b1', 1))
    b.edit(fav('b2', 2))
    b.edit((u) => ({ ...u, viewed: { b3: 7 } }))
    await a.sync()
    await b.sync()
    await a.sync()
    expect(a.user.favorites).toEqual({ b1: 1, b2: 2 })
    expect(a.user.viewed).toEqual({ b3: 7 })
    sameData(a, b)
  })

  test('first sign-in merges the data already on the device into the account, never wiping it', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    a.edit(fav('b1', 100))
    a.edit(addPlaylist('pa', 'Account list', ['b1']))
    a.setPrefs((p) => ({ ...p, notation: 'text' }))
    await a.sync()

    // a phone used without an account, then signed in
    const before = emptyUser()
    before.favorites = { b2: 50 }
    before.songs = { u5: song('u5', 'Phone tune') }
    before.edited = { u5: 60 }
    before.playlists = [{ id: 'pb', name: 'Phone list', songs: ['u5'] }]
    before.songPrefs = { b2: { tempo: 180 } }
    world.t += 100_000
    const b = await signedIn(world, server, 'A', before)
    await b.sync()
    expect(b.user.favorites).toEqual({ b1: 100, b2: 50 })
    expect(b.user.songs.u5.title).toBe('Phone tune')
    expect(b.user.playlists.map((p) => p.id).sort()).toEqual(['pa', 'pb'])
    expect(b.user.songPrefs.b2).toEqual({ tempo: 180 })
    expect(b.prefs.notation).toBe('text') // the account's settings win over untouched defaults

    await a.sync()
    expect(a.user.favorites).toEqual({ b1: 100, b2: 50 })
    expect(a.user.songs.u5.title).toBe('Phone tune')
    await b.sync()
    sameData(a, b)
    expect(a.user.playlists.map((p) => p.id)).toEqual(b.user.playlists.map((p) => p.id))
  })

  test('re-syncing is idempotent: no writes when nothing changed, and signing in again duplicates nothing', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    a.edit(fav('b1', 1))
    a.edit((u) => ({ ...u, songs: { u1: song('u1', 'One') }, edited: { u1: 2 } }))
    a.edit(addPlaylist('p1', 'L', ['u1']))
    await a.sync()
    const rev = server.store.users.get('A')!.rev
    await a.sync()
    await a.sync()
    expect(server.store.users.get('A')!.rev).toBe(rev)

    // same device, bookkeeping lost: merges back to the same data
    const data = Object.fromEntries(flatten(a.user, a.prefs))
    a.shadows.clear()
    a.session = a.makeSession()
    await a.signIn('A')
    await a.sync()
    expect(Object.fromEntries(flatten(a.user, a.prefs))).toEqual(data)
    expect(a.user.playlists).toHaveLength(1)
    await a.sync()
    const rev2 = server.store.users.get('A')!.rev
    await a.sync()
    expect(server.store.users.get('A')!.rev).toBe(rev2)
  })

  test('offline changes are kept and pushed once back online', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.online = false
    a.edit(fav('b7', 7))
    await expect(a.sync()).rejects.toThrow('Failed to fetch')
    expect(Object.keys(a.engine.shadow.dirty)).toContain('f:b7')
    a.online = true
    await a.sync()
    await b.sync()
    expect(b.user.favorites).toEqual({ b7: 7 })
  })

  test('playlists created on two devices at once both survive, in the same order everywhere', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    await a.sync()
    await b.sync()
    a.edit(addPlaylist('x', 'X'))
    b.edit(addPlaylist('y', 'Y'))
    await a.sync()
    await b.sync()
    await a.sync()
    expect(a.user.playlists.map((p) => p.id).sort()).toEqual(['x', 'y'])
    expect(a.user.playlists.map((p) => p.id)).toEqual(b.user.playlists.map((p) => p.id))
    // and a reorder syncs
    b.edit((u) => ({ ...u, playlists: [...u.playlists].reverse() }))
    await b.sync()
    await a.sync()
    expect(a.user.playlists.map((p) => p.id)).toEqual(b.user.playlists.map((p) => p.id))
  })

  test('a song moved to trash and deleted for good is gone on the other device', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit((u) => ({ ...u, songs: { u1: song('u1', 'Temp') }, edited: { u1: 1 } }))
    await a.sync()
    await b.sync()
    a.edit((u) => ({ ...u, trash: { u1: 5 } }))
    await a.sync()
    await b.sync()
    expect(b.user.trash).toEqual({ u1: 5 })
    a.edit((u) => ({ ...u, trash: {}, songs: {}, edited: {} }))
    await a.sync()
    await b.sync()
    expect(b.user.songs).toEqual({})
    expect(b.user.trash).toEqual({})
  })

  test('an edit made while a sync is in flight is not overwritten by older remote data', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit((u) => ({ ...u, songPrefs: { b1: { tempo: 100 } } }))
    await a.sync()
    await b.sync()
    a.edit((u) => ({ ...u, songPrefs: { b1: { tempo: 150 } } }))
    await a.sync()
    world.t += 1000
    b.gate = () => {
      b.gate = undefined
      world.t += 50
      b.user = { ...b.user, songPrefs: { b1: { tempo: 220 } } } // the user moves the tempo slider mid-request
    }
    await b.sync()
    await a.sync()
    expect(b.user.songPrefs.b1).toEqual({ tempo: 220 })
    expect(a.user.songPrefs.b1).toEqual({ tempo: 220 })
  })

  test('items this version cannot read are ignored, not deleted', async () => {
    const { world, server } = setup()
    server.store.users.set('A', { rev: 1, bytes: 0, items: new Map([['x:new', '5|{"title":3}']]), log: new Map([['x:new', 1]]) })
    const a = await signedIn(world, server, 'A')
    await a.sync()
    expect(a.user.songs).toEqual({})
    expect(server.store.users.get('A')!.items.get('x:new')).toBe('5|{"title":3}')
  })

  test('pulls page through large accounts', async () => {
    const world = new World()
    class SmallPages extends MemoryStore {
      override pull(uid: string, since: number, _limit: number, maxBytes: number) {
        return super.pull(uid, since, 3, maxBytes)
      }
    }
    const server = new Server(world, new SmallPages())
    const a = await signedIn(world, server, 'A')
    const favorites: Record<string, number> = {}
    for (let i = 0; i < 20; i++) favorites[`b${i}`] = i + 1
    a.edit((u) => ({ ...u, favorites, playlists: [{ id: 'p1', name: 'Big', songs: Object.keys(favorites) }] }))
    await a.sync()
    const b = await signedIn(world, server, 'A')
    await b.sync()
    expect(b.user.favorites).toEqual(favorites)
    expect(songsOf(b, 'p1')).toEqual(Object.keys(favorites))
  })
})

// ---- review findings ----

describe('1: accounts never mix', () => {
  test('data made without an account goes to the first account; signing in as another one waits, never merges, then replaces', async () => {
    const { world, server } = setup()
    const d = new Device(world, server, { ...emptyUser(), songs: { u9: song('u9', 'Private song') }, imported: { u9: 5 }, favorites: { b1: 1 } })
    expect(await d.signIn('A')).toBe('sync')
    await d.sync()
    expect(d.ownerRec?.id).toBe('A')
    expect(server.data('A')['s:u9']).toBeDefined()

    // B already has data from another device
    const other = await signedIn(world, server, 'B')
    other.edit(fav('bX', 7))
    other.edit(addPlaylist('pb', 'B list', ['bX']))
    await other.sync()

    await d.signOut('keep')
    expect(d.user.songs.u9.title).toBe('Private song') // kept
    expect(d.ownerRec?.id).toBe('A') // still A's
    d.edit(fav('b2', 2)) // edited while signed out: still A's data

    expect(await d.signIn('B')).toBe('switch')
    expect(d.session.waiting?.id).toBe('A')
    await expect(d.sync()).rejects.toBeInstanceOf(SyncCancelled) // nothing syncs while waiting
    expect(d.user.songs.u9).toBeDefined() // and nothing changed yet
    expect(server.data('B')['s:u9']).toBeUndefined()

    await d.confirmSwitch()
    await d.sync()
    expect(d.ownerRec?.id).toBe('B')
    expect(d.user.songs).toEqual({})
    expect(d.user.favorites).toEqual({ bX: 7 })
    expect(songsOf(d, 'pb')).toEqual(['bX'])
    const bData = server.data('B')
    expect(bData['s:u9']).toBeUndefined()
    expect(bData['f:b1']).toBeUndefined()

    // back to A: A gets nothing of B's, and A's data comes back
    await d.signOut('keep')
    expect(await d.signIn('A')).toBe('switch')
    await d.confirmSwitch()
    await d.sync()
    expect(server.data('A')['f:bX']).toBeUndefined()
    expect(server.data('A')['p:pb']).toBeUndefined()
    expect(d.user.songs.u9.title).toBe('Private song')
    expect(d.user.favorites).toEqual({ b1: 1 })
  })

  test('cancelling the switch keeps the data and its owner', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
    await d.sync()
    await d.signOut('keep')
    expect(await d.signIn('B')).toBe('switch')
    await d.signOut('keep') // Cancel
    expect(d.ownerRec?.id).toBe('A')
    expect(d.user.favorites).toEqual({ b1: 1 })
    expect(server.data('B')).toEqual({})
  })

  test('signing out with "remove" clears the device; the next account starts from its own data', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
    await d.sync()
    await d.session.save()
    expect(shadowsOf(d, 'A')).toHaveLength(1)
    await d.signOut('remove')
    expect(d.user.favorites).toEqual({})
    expect(d.ownerRec).toBeNull()
    expect(shadowsOf(d, 'A')).toEqual([])
    expect(server.data('A')['f:b1']).toBe(1) // the account keeps its copy
    expect(await d.signIn('B')).toBe('sync') // nothing here: no question
    await d.sync()
    expect(server.data('B')['f:b1']).toBeUndefined()
    // and signing in as A again later brings A's data back without deleting anything
    await d.signOut('remove')
    await d.signIn('A')
    await d.sync()
    expect(d.user.favorites).toEqual({ b1: 1 })
    expect(server.data('A')['f:b1']).toBe(1)
  })

  test("an in-flight sync of the previous account is dropped: its reply never lands in the next account's data", async () => {
    const { world, server } = setup()
    const a2 = await signedIn(world, server, 'A')
    a2.edit(fav('aOnly', 1))
    await a2.sync()

    const d = await signedIn(world, server, 'A')
    let open!: () => void
    const wait = new Promise<void>((r) => (open = r))
    d.gate = () => wait // A's pull reply is on the wire
    const inflight = d.sync()
    d.gate = undefined
    await d.signOut('remove')
    expect(await d.signIn('B')).toBe('sync')
    open()
    await expect(inflight).rejects.toBeInstanceOf(SyncCancelled)
    await d.sync()
    expect(d.user.favorites).toEqual({})
    expect(server.data('B')['f:aOnly']).toBeUndefined()
  })

  test("a request goes out only with the matching account's session (server double-checks)", async () => {
    const { server } = setup()
    const res = await server.request('B', 'GET', '/api/sync?since=0', undefined, { [USER_HEADER]: 'A' })
    expect(res.status).toBe(409)
  })
})

describe('2: first sign-in on a second, customized device', () => {
  test("the account's untouched defaults don't reset settings chosen here; the account's own choices still win", async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    a.setPrefs((p) => ({ ...p, spelling: 'flats' })) // a real choice in the account
    await a.sync()
    a.setPrefs((p) => ({ ...p, notation: 'symbols' })) // (default, but written by the account)
    await server.put('A', [{ k: 'pr:notation', t: world.t, v: 'symbols' }])

    const b = new Device(world, server, { ...emptyUser(), songPrefs: { b1: { tempo: 200 } } })
    b.prefs = { ...PREFS, notation: 'text', play: { ...PREFS.play, master: 0.3 } }
    world.t += 50_000
    await b.signIn('A')
    await b.sync()
    expect(b.prefs.notation).toBe('text')
    expect(b.prefs.play.master).toBe(0.3)
    expect(b.prefs.spelling).toBe('flats')
    expect(b.user.songPrefs.b1).toEqual({ tempo: 200 })
    await a.sync()
    expect(a.prefs.notation).toBe('text')
    expect(a.prefs.play.master).toBe(0.3)
  })

  test("a playlist on both devices with the same id merges both devices' songs, keeping their order", async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'u1', name: 'Gig', songs: ['b1', 'b5'] }] })
    await a.sync()
    const b = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'u1', name: 'Gig', songs: ['b1', 'b2', 'b3', 'b5'] }] })
    await b.sync()
    expect(songsOf(b, 'u1')).toEqual(['b1', 'b2', 'b3', 'b5'])
    await a.sync()
    expect(songsOf(a, 'u1')).toEqual(['b1', 'b2', 'b3', 'b5'])
  })
})

describe('3: independent edits to one playlist or one setting merge', () => {
  test('songs added to the same playlist on two offline devices are both kept', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit(addPlaylist('u1', 'Gig', ['b1']))
    await a.sync()
    await b.sync()
    a.online = b.online = false
    a.edit(editList('u1', (s) => [...s, 'bA']))
    b.edit(editList('u1', (s) => ['bB', ...s]))
    a.online = b.online = true
    await a.sync()
    await b.sync()
    await a.sync()
    expect(songsOf(a, 'u1')).toEqual(['bB', 'b1', 'bA'])
    expect(songsOf(b, 'u1')).toEqual(['bB', 'b1', 'bA'])
  })

  test('a reorder, a removal, a rename and an add on different devices all survive', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit(addPlaylist('u1', 'Gig', ['s1', 's2', 's3', 's4']))
    await a.sync()
    await b.sync()
    a.edit(editList('u1', () => ['s4', 's1', 's2', 's3'])) // move s4 to the top
    a.edit(renameList('u1', 'Friday gig'))
    b.edit(editList('u1', (s) => [...s.filter((x) => x !== 's2'), 's5'])) // remove s2, add s5
    await a.sync()
    await b.sync()
    await a.sync()
    expect(songsOf(a, 'u1')).toEqual(['s4', 's1', 's3', 's5'])
    expect(songsOf(b, 'u1')).toEqual(['s4', 's1', 's3', 's5'])
    expect(b.user.playlists[0].name).toBe('Friday gig')
    // only the moved song was rewritten
    expect(Object.keys(server.data('A')).filter((k) => k.startsWith('pm:'))).toHaveLength(5)
  })

  test('two settings changed on two devices are both kept (tempo here, volume there)', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    await a.sync()
    await b.sync()
    a.setPrefs((p) => ({ ...p, play: { ...p.play, tempo: 180 } }))
    b.setPrefs((p) => ({ ...p, play: { ...p.play, volumes: { ...p.play.volumes, bass: 0.4 } } }))
    await a.sync()
    await b.sync()
    await a.sync()
    expect(a.prefs.play.tempo).toBe(180)
    expect(a.prefs.play.volumes.bass).toBe(0.4)
    expect(b.prefs.play.tempo).toBe(180)
    expect(b.prefs.play.volumes.bass).toBe(0.4)
    expect(server.data('A')['pr:play.tempo']).toBe(180)
  })

  test('per-song settings merge per field', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit((u) => ({ ...u, songPrefs: { b1: { tempo: 120 } } }))
    await a.sync()
    await b.sync()
    a.edit((u) => ({ ...u, songPrefs: { b1: { ...u.songPrefs.b1, tempo: 140 } } }))
    b.edit((u) => ({ ...u, songPrefs: { b1: { ...u.songPrefs.b1, style: 'Bossa' } } }))
    await a.sync()
    await b.sync()
    await a.sync()
    expect(a.user.songPrefs.b1).toEqual({ tempo: 140, style: 'Bossa' })
    expect(b.user.songPrefs.b1).toEqual({ tempo: 140, style: 'Bossa' })
  })

  test('position keys: between() always fits, and moves keep the other keys', () => {
    let first: string | null = null
    let last = ''
    for (let i = 0; i < 300; i++) {
      const front = between('', first)
      if (first !== null) expect(front < first).toBe(true)
      first = front
      const back = between(last, null)
      expect(back > last).toBe(true)
      last = back
    }
    const prev = assignPositions(['a', 'b', 'c', 'd', 'e'])
    const next = assignPositions(['a', 'd', 'b', 'c', 'e'], prev)
    expect(Object.keys(next).filter((k) => next[k] !== prev[k])).toEqual(['d'])
    expect(sortByPos(['e', 'c', 'b', 'd', 'a'], next)).toEqual(['a', 'd', 'b', 'c', 'e'])
    // same positions picked on two devices: order by id, and there's still room to insert between
    const tie = { x: 'V', y: 'V' }
    const withNew = assignPositions(['x', 'n', 'y'], tie)
    expect(sortByPos(['y', 'n', 'x'], withNew)).toEqual(['x', 'n', 'y'])
  })
})

describe('4: offline start keeps the device signed in', () => {
  test('only a definite answer from the sign-in service signs the device out', () => {
    expect(resumeOutcome({ loaded: false, hasUser: false, online: false })).toBe('offline')
    expect(resumeOutcome({ loaded: false, hasUser: false, online: true })).toBe('offline') // script blocked or failed
    expect(resumeOutcome({ loaded: true, status: 'degraded', hasUser: false, online: true })).toBe('offline')
    expect(resumeOutcome({ loaded: true, status: 'ready', hasUser: false, online: false })).toBe('offline')
    expect(resumeOutcome({ loaded: true, status: 'ready', hasUser: false, online: true })).toBe('signed-out')
    expect(resumeOutcome({ loaded: true, status: 'ready', hasUser: true, online: true })).toBe('signed-in')
  })

  test('reconnect attempts back off from 5 s to 5 min', () => {
    expect([0, 1, 2, 3, 10].map(retryDelay)).toEqual([5000, 10_000, 20_000, 40_000, 300_000])
  })

  test('edits made while offline are synced after reconnecting, even after a reload', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A')
    await d.sync()
    d.online = false
    d.edit(fav('b3', 3))
    await expect(d.sync()).rejects.toThrow()
    await d.session.save()
    await d.reload() // opened again while offline
    d.online = true
    await d.sync()
    expect(server.data('A')['f:b3']).toBe(3)
  })
})

describe('5: device clock far ahead', () => {
  test('times come from the server clock; the next correct edit still wins and nothing is dropped', async () => {
    const { world, server } = setup()
    const fast = await signedIn(world, server, 'A')
    fast.offset = 2 * 86_400_000
    const ok = await signedIn(world, server, 'A')
    await fast.sync()
    fast.edit(fav('b1', 1))
    fast.edit(addPlaylist('u1', 'x'))
    await fast.sync()
    expect(server.data('A')['p:u1']).toEqual({ name: 'x' })
    expect(server.time('A', 'p:u1')!).toBeLessThanOrEqual(world.t + 1000)
    expect(fast.engine.pending()).toBe(0)

    await ok.sync()
    ok.edit(renameList('u1', 'renamed'))
    await ok.sync()
    await fast.sync()
    expect(fast.user.playlists[0].name).toBe('renamed')
  })

  test('edits stamped before the device learned its clock was off are corrected, not refused', async () => {
    const { world, server } = setup()
    const d = new Device(world, server, { ...emptyUser(), favorites: { b1: T0 + 3 * 86_400_000 } })
    d.offset = 3 * 86_400_000
    await d.signIn('A')
    d.edit(addPlaylist('u1', 'made offline'))
    await d.sync()
    expect(server.data('A')['p:u1']).toEqual({ name: 'made offline' })
    expect(server.data('A')['f:b1']).toBeDefined()
    expect(d.engine.pending()).toBe(0)
  })

  test('the server refuses only the bad items of a push; the client keeps them and reports them', async () => {
    const { world, server } = setup()
    const res = await server.call<{ invalid: { k: string; error: string }[]; rejected: unknown[] }>('A', 'POST', '/api/sync', {
      base: 0,
      items: [
        { k: 'f:b1', t: world.t, v: 1 },
        { k: 'f:b2', t: world.t + 3 * 86_400_000, v: 2 },
        { k: 'nope', t: world.t, v: 1 },
      ],
    })
    expect(res.invalid).toEqual([
      { k: 'f:b2', error: 'future' },
      { k: 'nope', error: 'bad key' },
    ])
    expect(server.data('A')).toEqual({ 'f:b1': 1 })

    const d = await signedIn(world, server, 'A')
    d.edit((u) => ({ ...u, songs: { u1: { ...song('u1', 'Huge'), music: 'x'.repeat(LIMITS.itemBytes) } } })) // more than a song may hold
    d.edit(fav('b3', 3))
    await d.sync()
    expect(server.data('A')['f:b3']).toBe(3)
    expect(server.data('A')['s:u1']).toBeUndefined()
    expect(d.engine.problems()).toEqual(['s:u1: bad value'])
    expect(d.engine.shadow.dirty['s:u1']).toBe(1) // not dropped
    d.edit((u) => ({ ...u, songs: { u1: song('u1', 'Smaller') } }))
    await d.sync()
    expect(server.data('A')['s:u1']).toMatchObject({ title: 'Smaller' })
    expect(d.engine.problems()).toEqual([])
  })
})

describe('6: an older version never undoes a newer one', () => {
  test('settings this version normalizes or does not know are kept as they are in the account', async () => {
    const { world, server } = setup()
    const old = await signedIn(world, server, 'A')
    await old.sync()
    world.t += 1000
    await server.put('A', [
      { k: 'pr:play.click1', t: world.t, v: 'cowbell2' },
      { k: 'pr:play.newThing', t: world.t, v: 3 },
      { k: 'pr:newPref', t: world.t, v: 'x' },
      { k: 'pr:play.countIn', t: world.t, v: 'auto' },
    ])
    await old.sync()
    expect(old.prefs.play.click1).toBe(PREFS.play.click1) // used as the default here
    expect(old.engine.pending()).toBe(0)
    old.setPrefs((p) => ({ ...p, play: { ...p.play, tempo: 160 } }))
    await old.sync()
    await old.sync()
    const data = server.data('A')
    expect(data['pr:play.click1']).toBe('cowbell2')
    expect(data['pr:play.newThing']).toBe(3)
    expect(data['pr:newPref']).toBe('x')
    expect(data['pr:play.countIn']).toBe('auto')
    expect(data['pr:play.tempo']).toBe(160)
    // a real change here is still pushed
    old.setPrefs((p) => ({ ...p, play: { ...p.play, click1: 'rim' } }))
    await old.sync()
    expect(server.data('A')['pr:play.click1']).toBe('rim')
  })
})

describe('7: restoring an old backup', () => {
  test('a v1 backup restored with Replace gets the click-sound upgrade, like old saved settings', () => {
    const v1 = JSON.stringify({ app: 'changes', v: 1, user: emptyUser(), prefs: { ...PREFS, version: undefined, play: { ...PREFS.play, click1: 'cowbell', click2: 'rim' } } })
    const b = parseBackup(v1)
    const restored = mergePrefs(restorePrefs(PREFS, b.prefs))
    expect(restored.play.click1).toBe(PREFS.play.click1)
    expect(restored.play.click2).toBe(PREFS.play.click2)
    expect(restored).toEqual(mergePrefs(b.prefs))
    // a newer backup keeps a deliberate cowbell + rim
    const v2 = parseBackup(makeBackup(emptyUser(), { ...PREFS, play: { ...PREFS.play, click1: 'cowbell', click2: 'rim' } }))
    expect(mergePrefs(restorePrefs(PREFS, v2.prefs)).play.click1).toBe('cowbell')
  })
})

describe('8: bookkeeping is saved after the data it describes', () => {
  test('save flushes the data first, so a reload never pushes stale data over newer remote edits', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'p1', name: 'Old', songs: [] }] })
    const b = await signedIn(world, server, 'A')
    await a.sync()
    await b.sync()
    b.edit(renameList('p1', 'New'))
    await b.sync()
    await a.sync() // applies "New" in memory
    a.log = []
    await a.session.save()
    expect(a.log).toEqual(['data', 'shadow'])
    await a.reload() // killed right after: data and bookkeeping agree
    await a.sync()
    expect(server.data('A')['p:p1']).toEqual({ name: 'New' })
    expect(a.user.playlists[0].name).toBe('New')
  })

  test('flushPersist writes pending changes at once instead of after the delay', async () => {
    const { indexedDB, IDBObjectStore } = await import('fake-indexeddb')
    const { get, set } = await import('idb-keyval')
    const g = globalThis as unknown as Record<string, unknown>
    g.indexedDB = indexedDB
    g.window ??= globalThis
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response(JSON.stringify({ songs: [], playlists: [] }))) as unknown as typeof fetch
    try {
      const store = await import('../state/store')
      await store.init()
      store.setUser((u) => ({ ...u, favorites: { b1: 1 } }))
      expect(await get('user')).toBeUndefined()
      await store.flushPersist()
      expect((await get('user')).favorites).toEqual({ b1: 1 })
      // Another tab's intervening save must survive both the debounce and a new local edit.
      await set('user', { ...emptyUser(), favorites: { b2: 2 } })
      await new Promise((r) => setTimeout(r, 350))
      expect((await get('user')).favorites).toEqual({ b2: 2 })
      const ids = store.importSongs([song('s', 'Solo')], 'Set')
      await store.flushPersist()
      expect(ids).toHaveLength(1)
      expect(store.getState().user.playlists[0].songs).toEqual(ids)
      const original = store.songById(ids[0])!
      const latest = { ...original, music: '[F   Z' }
      await store.saveSong(latest, original)
      await store.saveSong({ ...original, title: 'New' }, original)
      expect(store.songById(ids[0])).toMatchObject({ title: 'New', music: latest.music })
      const clash = { ...original, music: '[D   Z' }
      await expect(store.saveSong(clash, original)).rejects.toBeInstanceOf(store.SongConflict)
      await store.saveSong(clash, original, latest)
      expect(store.songById(ids[0])).toMatchObject({ title: 'New', music: clash.music })
      store.toggleFavorite('b1')
      const concurrent = await get('user')
      await set('user', { ...concurrent, favorites: { ...concurrent.favorites, b1: 1 } })
      await store.flushPersist()
      expect((await get('user')).favorites).toMatchObject({ b1: expect.any(Number), b2: 2 })
      // Fail the second put of Replace. Neither memory nor disk may change, even after Merge.
      const before = store.getState()
      const put = IDBObjectStore.prototype.put
      try {
        IDBObjectStore.prototype.put = function (value, key) {
          if (key === 'prefs') throw new DOMException('storage full', 'QuotaExceededError')
          return put.call(this, value, key)
        }
        await expect(store.saveData((u) => replaceWithBackup(u, emptyUser()), (p) => ({ ...p, theme: 'light' }))).rejects.toThrow('storage full')
      } finally {
        IDBObjectStore.prototype.put = put
      }
      expect(store.getState()).toBe(before)
      expect(await get('user')).toEqual(before.user)
      await store.saveData((u) => mergeBackup(u, emptyUser()))
      expect((await get('user')).songs[ids[0]]).toEqual(before.user.songs[ids[0]])
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('9: API access', () => {
  const prod: ServerEnv = { VERCEL_ENV: 'production', VERCEL_URL: 'changes-abc123xyz-ytkimirtis-projects.vercel.app' }
  const preview: ServerEnv = { VERCEL_ENV: 'preview', VERCEL_URL: 'changes-k2j3h4g5f-ytkimirtis-projects.vercel.app', VERCEL_BRANCH_URL: 'changes-git-fixsync-ytkimirtis-projects.vercel.app' }

  test('origins: the app, this project’s own preview hosts, and localhost outside production', () => {
    expect(originAllowed('https://jazzbook.app', prod)).toBe(true)
    expect(originAllowed('https://www.jazzbook.app', prod)).toBe(true)
    expect(originAllowed('https://changes-k2j3h4g5f-ytkimirtis-projects.vercel.app', preview)).toBe(true)
    expect(originAllowed('https://changes-git-fixsync-ytkimirtis-projects.vercel.app', preview)).toBe(true)
    expect(originAllowed('http://localhost:4653', preview)).toBe(true)
    expect(originAllowed('http://localhost:4653', prod)).toBe(false)
    expect(originAllowed('https://changes-evil.vercel.app', preview)).toBe(false)
    expect(originAllowed('https://playchanges.vercel.app', preview)).toBe(false)
    expect(originAllowed('https://changes-other1234-ytkimirtis-projects.vercel.app', preview)).toBe(false) // look-alike, not this deployment
    expect(originAllowed('https://jazzbook.app.evil.com', prod)).toBe(false)
    expect(originAllowed('http://jazzbook.app', prod)).toBe(false)
  })

  test('a token without an allowed azp, a bad Origin, a bad token and an old client are refused', async () => {
    const { world } = setup()
    const s = new Server(world)
    const req = (headers: Record<string, string>, verify: Deps['verify']) =>
      handle(new Request('http://localhost/api/sync?since=0', { headers: { authorization: 'Bearer t', [FORMAT_HEADER]: String(FORMAT), ...headers } }), { ...s.deps(), verify })
    expect((await req({}, async () => ({ sub: 'A' }))).status).toBe(403) // no azp
    expect((await req({}, async () => ({ sub: 'A', azp: 'https://evil.com' }))).status).toBe(403)
    expect((await req({ origin: 'https://evil.com' }, async () => ({ sub: 'A', azp: ORIGIN }))).status).toBe(403)
    expect(
      (
        await req({}, async () => {
          throw new Error('expired')
        })
      ).status,
    ).toBe(401)
    expect((await req({ [FORMAT_HEADER]: '1' }, async () => ({ sub: 'A', azp: ORIGIN }))).status).toBe(426)
    expect((await req({}, async () => ({ sub: 'A', azp: ORIGIN }))).status).toBe(200)
  })

  test('storage or rate-limit failures are 503, not 401', async () => {
    const { world } = setup()
    const s = new Server(world)
    const broken = new MemoryStore()
    broken.pull = async () => {
      throw new Error('redis down')
    }
    const get = (deps: Partial<Deps>) => handle(new Request('http://localhost/api/sync?since=0', { headers: { authorization: 'Bearer A', [FORMAT_HEADER]: String(FORMAT) } }), { ...s.deps(), ...deps })
    expect((await get({ store: broken })).status).toBe(503)
    expect(
      (
        await get({
          limit: async () => {
            throw new Error('redis down')
          },
        })
      ).status,
    ).toBe(503)
    expect((await get({ limit: async () => false })).status).toBe(429)
  })
})

describe('10: environments are kept apart', () => {
  test('production data under jb:, everything else under jbdev:', () => {
    expect(namespace({ VERCEL_ENV: 'production' })).toBe('jb')
    expect(namespace({ VERCEL_ENV: 'preview' })).toBe('jbdev')
    expect(namespace({ VERCEL_ENV: 'development' })).toBe('jbdev')
    expect(namespace({})).toBe('jbdev')
  })
})

describe('11: deleting synced data', () => {
  test("DELETE removes only that account's data; other devices pause instead of uploading it again", async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
    const other = await signedIn(world, server, 'A')
    const someoneElse = await signedIn(world, server, 'B', { ...emptyUser(), favorites: { b2: 2 } })
    await d.sync()
    await other.sync()
    await someoneElse.sync()

    await server.call('A', 'DELETE', '/api/sync')
    const sid = d.ownerRec?.sid
    await d.signOut('detach')
    expect(server.data('A')).toEqual({})
    expect(server.data('B')).toEqual({ 'f:b2': 2 })
    expect(d.user.favorites).toEqual({ b1: 1 }) // the device keeps its copy
    expect(d.ownerRec).toEqual({ id: 'A', label: 'A@example.com', sid: expect.any(String) }) // still A's (see R4 below), with new bookkeeping
    expect(d.ownerRec?.sid).not.toBe(sid)

    await expect(other.sync()).rejects.toBeInstanceOf(SyncReset)
    expect(server.data('A')).toEqual({})
    // the user chooses to upload that device's data again
    other.engine.restart()
    await other.sync()
    expect(server.data('A')).toEqual({ 'f:b1': 1 })
  })
})

describe('12: sign-in that never finished', () => {
  test('the "pending" flag expires, and an old flag without a time counts as expired', () => {
    const now = T0
    expect(parseFlag(`pending:${now - 60_000}`, now)).toBe('pending')
    expect(parseFlag(`pending:${now - 16 * 60_000}`, now)).toBeNull()
    expect(parseFlag('pending', now)).toBeNull()
    expect(parseFlag('user_123', now)).toEqual({ uid: 'user_123' })
    expect(parseFlag(null, now)).toBeNull()
  })
})

// ---- second review: findings ----

/** tombstones (null values) the account has for keys starting with `prefix` */
const tombstones = (server: Server, uid: string, prefix: string) =>
  Object.entries(server.data(uid))
    .filter(([k, v]) => k.startsWith(prefix) && v === null)
    .map(([k]) => k)

describe('R1: playlist songs that arrive without their playlist', () => {
  test('songs and a position written without their playlist wait on the other device, are never deleted, and land when the playlist arrives', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit(addPlaylist('u1', 'Gig', ['s1', 's2']))
    await a.sync()
    await b.sync()
    // another client's push reached the server only in part: the songs and position, not the playlist
    world.t += 1000
    await server.put('A', [
      { k: 'pm:L2:s1', t: world.t, v: 'V' },
      { k: 'pm:L2:s2', t: world.t, v: 'H' }, // s2 first
      { k: 'po:L2', t: world.t, v: 'z' }, // after u1
    ])
    await b.sync()
    await b.sync()
    expect(tombstones(server, 'A', 'pm:')).toEqual([])
    expect(tombstones(server, 'A', 'po:')).toEqual([])
    expect(b.user.playlists.map((p) => p.id)).toEqual(['u1']) // nothing to show yet
    expect(b.engine.pending()).toBe(0)
    // the edit that used to tombstone them: any local change makes the device diff and push again
    b.edit(fav('b1', 1))
    await b.sync()
    expect(tombstones(server, 'A', 'pm:')).toEqual([])
    // a reload keeps them waiting too
    await b.reload()
    await b.sync()
    expect(tombstones(server, 'A', 'pm:')).toEqual([])
    // the playlist arrives later
    world.t += 1000
    await server.put('A', [{ k: 'p:L2', t: world.t, v: { name: 'Late' } }])
    await b.sync()
    expect(b.user.playlists.find((p) => p.id === 'L2')).toEqual({ id: 'L2', name: 'Late', songs: ['s2', 's1'] })
    expect(b.user.playlists.map((p) => p.id)).toEqual(['u1', 'L2'])
    await a.sync()
    sameData(a, b)
    expect(tombstones(server, 'A', 'p')).toEqual([])
  })

  test('a playlist the server refuses: its songs sent in the same request wait on other devices, later ones wait on this one', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    await b.sync()
    server.refuse = (k) => (k === 'p:L' ? 'bad value' : undefined) // a rule this client doesn't know
    a.edit(addPlaylist('L', 'Refused', ['s1', 's2']))
    await a.sync()
    expect(server.data('A')['p:L']).toBeUndefined()
    expect(a.engine.problems()).toEqual(['p:L: bad value'])
    expect(server.data('A')['pm:L:s1']).toBeString() // went out with it, before the refusal was known
    // other device: the songs wait, nothing is deleted
    await b.sync()
    await b.sync()
    expect(tombstones(server, 'A', 'pm:')).toEqual([])
    expect(b.user.playlists).toEqual([])
    // more songs added on the first device stay there while the playlist is refused
    a.edit(editList('L', (s) => [...s, 's3']))
    await a.sync()
    expect(server.data('A')['pm:L:s3']).toBeUndefined()
    expect(a.engine.shadow.dirty['pm:L:s3']).toBe(1) // not dropped: unsynced
    expect(a.user.playlists[0].songs).toEqual(['s1', 's2', 's3'])
    // the server accepts it again (a rename here): everything goes out, and the other device gets all of it
    server.refuse = undefined
    a.edit(renameList('L', 'Accepted'))
    await a.sync()
    expect(a.engine.pending()).toBe(0)
    await b.sync()
    expect(b.user.playlists).toEqual([{ id: 'L', name: 'Accepted', songs: ['s1', 's2', 's3'] }])
    expect(tombstones(server, 'A', 'pm:')).toEqual([])
  })

  test('a playlist this device knows the server would refuse holds back its songs and position in the same push', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    a.edit((u) => ({ ...u, playlists: [{ id: 'L', name: 42 as unknown as string, songs: ['s1'] }] })) // a broken name from old storage
    await a.sync()
    expect(server.data('A')).toEqual({})
    expect(a.engine.problems()).toEqual(['p:L: bad value'])
    expect(a.engine.pending()).toBe(3) // p, po and the song: unsynced, not lost
    a.edit(renameList('L', 'Fixed'))
    await a.sync()
    expect(Object.keys(server.data('A')).sort()).toEqual(['p:L', 'pm:L:s1', 'po:L'])
    // deleting a refused playlist frees what waited on it: nothing stays unsynced forever
    a.edit(addPlaylist('M', 7 as unknown as string, ['s2']))
    await a.sync()
    expect(a.engine.pending()).toBe(3)
    a.edit((u) => ({ ...u, playlists: u.playlists.filter((p) => p.id !== 'M') }))
    await a.sync()
    expect(a.engine.pending()).toBe(0)
    expect(a.engine.problems()).toEqual([])
  })

  test('a push split over several requests: a device syncing in between never deletes the songs not sent yet', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    await b.sync()
    const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7']
    a.edit(addPlaylist('L', 'Long', ids))
    a.edit(renameList('L', 'Long list')) // the playlist item changes after its songs: it would go last without ordering
    const per = LIMITS.itemsPerPush
    LIMITS.itemsPerPush = 2
    let requests = 0
    try {
      a.gate = async () => {
        requests++
        a.gate = undefined
        await b.sync() // between the first and the second request
        a.gate = async () => void requests++
      }
      await a.sync()
    } finally {
      LIMITS.itemsPerPush = per
    }
    expect(requests).toBeGreaterThan(3)
    await b.sync()
    expect(songsOf(b, 'L')).toEqual(ids)
    expect(tombstones(server, 'A', 'pm:')).toEqual([])
    // the receiving side alone: songs first, the playlist in a later request
    const c = await signedIn(world, server, 'C')
    world.t += 1000
    await server.put('C', [{ k: 'pm:X:s1', t: world.t, v: 'V' }])
    await c.sync()
    await server.put('C', [{ k: 'p:X', t: world.t, v: { name: 'X' } }])
    await c.sync()
    expect(songsOf(c, 'X')).toEqual(['s1'])
    expect(tombstones(server, 'C', '')).toEqual([])
  })

  test('playlist names too long for the server are cut to its limit: from local data, from a backup, and from sync', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    const long = 'Imported from iReal Pro: '.padEnd(300, 'x')
    a.edit(addPlaylist('L', long, ['s1']))
    await a.sync()
    expect(a.engine.problems()).toEqual([])
    expect(server.data('A')['p:L']).toEqual({ name: long.slice(0, LIMITS.nameChars) })
    await b.sync()
    expect(b.user.playlists).toEqual([{ id: 'L', name: long.slice(0, LIMITS.nameChars), songs: ['s1'] }])
    // the long name stays as it is on the device that has it, and isn't sent again
    await a.sync()
    expect(a.user.playlists[0].name).toBe(long)
    expect(a.engine.pending()).toBe(0)
    // a backup file
    const file = JSON.stringify({ app: 'jazzbook', v: 2, user: { playlists: [{ id: 'p9', name: `  ${long}`, songs: [] }, { id: 'p8', name: '   ', songs: [] }] } })
    expect(parseBackup(file).user.playlists.map((p) => p.name)).toEqual([long.slice(0, LIMITS.nameChars), 'Untitled Playlist'])
    // never cuts a character in half
    const emoji = 'a'.repeat(LIMITS.nameChars - 1) + '🎷'
    expect(clampName(emoji)).toBe('a'.repeat(LIMITS.nameChars - 1))
  })
})

describe('R2: synced data deleted and uploaded again elsewhere', () => {
  async function twoDevices() {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    const b = await signedIn(world, server, 'A')
    a.edit(fav('b1', 1))
    a.edit(addPlaylist('L', 'Old', ['s1', 's2', 's3']))
    await a.sync()
    await b.sync()
    expect(b.user.favorites).toEqual({ b1: 1 })
    return { world, server, a, b }
  }

  test("re-uploaded with fewer writes than the other device's counter: it pauses, and stays paused after a reload", async () => {
    const { world, server, a, b } = await twoDevices()
    const bRev = b.engine.shadow.rev
    await server.call('A', 'DELETE', '/api/sync')
    // a new device uploads a little
    const c = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { c1: 2 } })
    await c.sync()
    expect(server.store.users.get('A')!.rev).toBeLessThan(bRev)
    b.edit(fav('b2', 3))
    await expect(b.sync()).rejects.toBeInstanceOf(SyncReset)
    expect(server.data('A')).toEqual({ 'f:c1': 2 }) // B wrote nothing
    expect(b.user.favorites).toEqual({ b1: 1, b2: 3 }) // and kept everything
    expect(b.engine.shadow.paused).toBe(true)
    await b.session.save()
    await b.reload()
    await expect(b.sync()).rejects.toBeInstanceOf(SyncReset) // still paused, without asking the server
    expect(server.data('A')).toEqual({ 'f:c1': 2 })
    void a
  })

  test("re-uploaded with more writes than the other device's counter: it still pauses (the counter alone can't tell)", async () => {
    const { world, server, b } = await twoDevices()
    const bRev = b.engine.shadow.rev
    await server.call('A', 'DELETE', '/api/sync')
    const many: UserData = { ...emptyUser(), favorites: Object.fromEntries(Array.from({ length: bRev + 5 }, (_, i) => [`n${i}`, i + 1])) }
    const c = await signedIn(world, server, 'A', many)
    await c.sync()
    expect(server.store.users.get('A')!.rev).toBeGreaterThan(bRev)
    const before = server.data('A')
    await expect(b.sync()).rejects.toBeInstanceOf(SyncReset)
    expect(server.data('A')).toEqual(before)
    expect(b.user.favorites).toEqual({ b1: 1 }) // none of the new data mixed in either
    expect(b.user.playlists.map((p) => p.name)).toEqual(['Old'])
    // the user picks "Upload this device's data": merged with what the account has now
    b.engine.restart()
    await b.sync()
    expect(server.data('A')).toMatchObject({ 'f:b1': 1, 'f:n0': 1, 'p:L': { name: 'Old' } })
    expect(Object.keys(b.user.favorites)).toHaveLength(bRev + 6)
    await c.sync()
    sameData(b, c)
  })

  for (const pending of [false, true]) test(`a reset drops ${pending ? 'pending' : 'synced'} deletions before merging recovered songs`, async () => {
    const { world, server } = setup()
    const saved = { ...emptyUser(), songs: { u1: song('u1', 'Recovered') }, edited: { u1: 100 } }
    const a = await signedIn(world, server, 'A', saved)
    await a.sync()
    if (!pending) {
      a.edit((u) => ({ ...u, songs: {} }))
      await a.sync()
    }
    await server.call('A', 'DELETE', '/api/sync')
    const b = await signedIn(world, server, 'A', saved)
    await b.sync()
    await expect(a.sync()).rejects.toBeInstanceOf(SyncReset)
    if (pending) a.editLater((u) => ({ ...u, songs: {} }))
    a.engine.restart()
    await a.sync()
    expect(server.data('A')['s:u1']).toEqual(saved.songs.u1)
  })

  test('a push after the data was deleted (between pull and push) writes nothing and pauses', async () => {
    const { world, server, b } = await twoDevices()
    b.edit(fav('b2', 3))
    b.gate = async () => {
      b.gate = undefined
      await server.call('A', 'DELETE', '/api/sync') // right after B's pull
      const c = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { c1: 2 } })
      await c.sync()
    }
    await expect(b.sync()).rejects.toBeInstanceOf(SyncReset)
    expect(server.data('A')).toEqual({ 'f:c1': 2 })
  })

  test('the server keeps one epoch per data lifetime and refuses pushes for another', async () => {
    const { world, server } = setup()
    const p1 = await server.call<{ epoch: string }>('A', 'POST', '/api/sync', { base: 0, items: [{ k: 'f:b1', t: world.t, v: 1 }] })
    expect(p1.epoch).toMatch(/^[0-9a-f]{32}$/)
    expect((await server.call<{ epoch: string }>('A', 'GET', '/api/sync?since=0')).epoch).toBe(p1.epoch)
    expect((await server.call<{ epoch: string }>('A', 'POST', '/api/sync', { base: 1, epoch: p1.epoch, items: [] })).epoch).toBe(p1.epoch)
    await server.call('A', 'DELETE', '/api/sync')
    expect((await server.call<{ epoch: string }>('A', 'GET', '/api/sync?since=0')).epoch).toBe('')
    expect(await server.call('A', 'POST', '/api/sync', { base: 0, epoch: p1.epoch, items: [{ k: 'f:b2', t: world.t, v: 2 }] })).toMatchObject({ reset: true, epoch: '' })
    expect(server.data('A')).toEqual({})
    const p2 = await server.call<{ epoch: string }>('A', 'POST', '/api/sync', { base: 0, epoch: '', items: [{ k: 'f:b3', t: world.t, v: 3 }] })
    expect(p2.epoch).not.toBe(p1.epoch)
    expect((await server.request('A', 'POST', '/api/sync', { base: 0, epoch: 'no spaces', items: [] })).status).toBe(400)
  })
})

describe('R3: Google sign-in comes back with a page load', () => {
  test('a pending sign-in is finished on start; a stale one is forgotten; nothing loads for people who never signed in', () => {
    const now = T0
    expect(startAction(`pending:${now - 60_000}`, now)).toBe('finish')
    expect(startAction(`pending:${now - 16 * 60_000}`, now)).toBe('forget')
    expect(startAction('user_1', now)).toBe('resume')
    expect(startAction(null, now)).toBe('none')
  })

  test('after loading sign-in: signed in, still going, abandoned or offline', () => {
    const base = { loaded: true, status: 'ready', online: true }
    expect(finishOutcome({ ...base, hasUser: true, returning: false })).toBe('signed-in')
    expect(finishOutcome({ ...base, hasUser: false, returning: true })).toBe('continue')
    expect(finishOutcome({ ...base, hasUser: false, returning: false })).toBe('abandoned')
    expect(finishOutcome({ loaded: false, hasUser: false, online: false, returning: true })).toBe('offline')
    expect(isSignInReturn('https://jazzbook.app/?__clerk_modal_state=abc')).toBe(true)
    expect(isSignInReturn('https://jazzbook.app/#/sso-callback?x=1')).toBe(true)
    expect(isSignInReturn('https://jazzbook.app/?song=b1')).toBe(false)
  })
})

describe('R4: after "Delete my synced data" the data stays that account\'s', () => {
  test('another account asks before replacing it; the same account merges it back', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 }, songs: { u1: song('u1', 'Mine') } })
    await d.sync()
    await d.session.save()
    expect(shadowsOf(d, 'A')[0].epoch).toBeString()
    await server.call('A', 'DELETE', '/api/sync')
    await d.signOut('detach')
    expect(d.ownerRec).toMatchObject({ id: 'A', label: 'A@example.com' })
    expect(shadowsOf(d, 'A')).toEqual([])

    // a save after that doesn't bring the old bookkeeping back: it starts over
    await d.session.save()
    expect(shadowsOf(d, 'A').map((s) => [s.rev, s.epoch, s.first])).toEqual([[0, undefined, true]])

    expect(await d.signIn('B')).toBe('switch')
    expect(server.data('B')).toEqual({})
    await d.signOut('keep') // cancel
    expect(d.user.songs.u1.title).toBe('Mine')

    expect(await d.signIn('A')).toBe('sync')
    expect(d.ownerRec).toEqual({ id: 'A', label: 'A@example.com', sid: expect.any(String) })
    await d.sync()
    expect(server.data('A')).toMatchObject({ 'f:b1': 1, 's:u1': { title: 'Mine' } })
  })
})

describe('R5: switching accounts counts what the old account never got', () => {
  test("changes made while signed out, or after its synced copy was deleted, are counted; a fully synced device has none", async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
    d.edit((u) => ({ ...u, viewed: { b1: world.t } }))
    await d.sync()
    await d.signOut('keep')
    expect(await d.signIn('B')).toBe('switch')
    expect(await d.session.unsynced()).toBe(0)
    await d.signOut('keep')

    d.edit(fav('b2', 2)) // signed out: never synced
    expect(await d.signIn('B')).toBe('switch')
    expect(await d.session.unsynced()).toBe(1)
    await d.signOut('keep')

    await d.signIn('A')
    await d.sync()
    await server.call('A', 'DELETE', '/api/sync')
    await d.signOut('detach')
    expect(await d.signIn('B')).toBe('switch')
    expect(await d.session.unsynced()).toBe(3) // nothing of it is anywhere else: two favorites and the history
  })
})

describe('R6: small things', () => {
  test('viewing history alone is no reason to ask before switching accounts', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), viewed: { b1: 5, b2: 6 }, imported: { b3: 1 }, edited: { b3: 2 } })
    await d.sync()
    await d.signOut('keep')
    expect(hasData(d.user)).toBe(false)
    expect(dataSummary(d.user)).toEqual({ songs: 0, playlists: 0, favorites: 0, other: 0 })
    expect(await d.signIn('B')).toBe('sync') // no prompt
    await d.sync()
    expect(d.user.viewed).toEqual({}) // A's history left with A
    expect(server.data('B')['v:b1']).toBeUndefined()
    expect(dataSummary({ ...emptyUser(), trash: { b1: 1 }, songPrefs: { b2: { tempo: 100 } }, playlists: [{ id: 'p', name: 'P', songs: [] }] })).toEqual({ songs: 0, playlists: 1, favorites: 0, other: 2 })
  })

  test("deleting an account's data removes its keys in this environment, and nobody else's", async () => {
    const keys = new Set(['jb:v2:u:user_1:items', 'jb:v2:u:user_1:log', 'jb:v2:u:user_1:meta', 'jb:v3:u:user_1:items', 'jb:v2:u:user_12:items', 'jbdev:v2:u:user_1:items', 'jb:rl:user_1'])
    const glob = (p: string) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
    const redis = {
      async scan(cursor: string, o: { match: string; count: number }) {
        const all = [...keys].filter((k) => glob(o.match).test(k)).sort()
        const i = Number(cursor)
        return [i + 2 >= all.length ? '0' : String(i + 2), all.slice(i, i + 2)] as [string, string[]]
      },
      async del(...ks: string[]) {
        for (const k of ks) keys.delete(k)
        return ks.length
      },
      async eval() {
        throw new Error('not used')
      },
    }
    await new RedisStore(redis as never, 'jb').remove('user_1')
    expect([...keys].sort()).toEqual(['jb:rl:user_1', 'jb:v2:u:user_12:items', 'jbdev:v2:u:user_1:items'])
    await expect(new RedisStore(redis as never, 'jb').remove('*')).rejects.toThrow('bad user id')
  })
})

// ---- third review: findings ----

/** the page opened again while the sign-in service can't be reached: nobody tells the session who is signed in */
async function offlineStart(d: Device) {
  d.online = false
  d.user = d.saved.user
  d.prefs = d.saved.prefs
  d.session = d.makeSession()
  await d.session.start()
}

describe('T1: "Remove from this device" removes the data regardless of connectivity', () => {
  test('after an offline start, with the sign-in service never answering', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 }, songs: { u1: song('u1', 'Mine') }, viewed: { b1: 5 } })
    d.setPrefs((p) => ({ ...p, notation: 'text', theme: 'light' }))
    await d.sync()
    await d.session.save()
    await offlineStart(d)
    expect(d.session.uid).toBeNull()
    d.editLater(fav('b2', 2))
    await d.signOut('remove')
    expect(d.user).toEqual(emptyUser())
    expect(d.saved.user).toEqual(emptyUser()) // saved, not only on screen
    expect(d.prefs.notation).toBe(PREFS.notation) // synced settings go back to the defaults
    expect(d.prefs.theme).toBe('light') // device settings stay
    expect(d.ownerRec).toBeNull()
    expect(shadowsOf(d, 'A')).toEqual([])
    expect(server.data('A')['f:b1']).toBe(1) // the account keeps its copy
  })

  test('offline while signed in (the session knows the account), and online: the same', async () => {
    for (const online of [false, true]) {
      const { world, server } = setup()
      const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
      await d.sync()
      d.online = online
      await d.signOut('remove')
      expect(d.saved.user).toEqual(emptyUser())
      expect(d.ownerRec).toBeNull()
    }
  })
})

describe("T2: an edit's timestamp is when it was made", () => {
  test('an edit made after an offline start loses to a newer edit made elsewhere before it synced', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A', { ...emptyUser(), songs: { u1: song('u1', 'First') }, edited: { u1: 1 } })
    await a.sync()
    const b = await signedIn(world, server, 'A')
    await b.sync()
    await a.session.save()
    await offlineStart(a)
    a.editLater((u) => ({ ...u, songs: { u1: song('u1', 'Older, from A') } }))
    const madeAt = world.t
    world.t += 3600_000
    b.edit((u) => ({ ...u, songs: { u1: song('u1', 'Newer, from B') } }))
    await b.sync()
    world.t += 3600_000 // A gets its connection back an hour later
    a.online = true
    await a.session.signIn('A') // the sign-in service answers
    await a.sync()
    await b.sync()
    expect(a.user.songs.u1.title).toBe('Newer, from B')
    expect(b.user.songs.u1.title).toBe('Newer, from B')
    expect(server.time('A', 's:u1')).toBeGreaterThan(madeAt)

    // recorded (diffed) long after it was made: still stamped when it was made
    a.editLater(fav('b9', 9))
    const at = world.t
    world.t += 600_000
    await a.sync()
    expect(server.time('A', 'f:b9')).toBe(at)
  })

  test('edits made while signed out are stamped then, not at the next sign-in', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'L', name: 'Gig', songs: [] }] })
    await a.sync()
    const b = await signedIn(world, server, 'A')
    await b.sync()
    await a.signOut('keep')
    a.editLater(renameList('L', 'Old name from A'))
    const madeAt = world.t
    world.t += 3600_000
    b.edit(renameList('L', 'New name from B'))
    await b.sync()
    world.t += 3600_000
    await a.signIn('A')
    await a.sync()
    expect(a.user.playlists[0].name).toBe('New name from B')
    expect(a.engine.shadow.items['p:L'][1]).toBeGreaterThan(madeAt)
  })

  test('an edit the bookkeeping missed (the page was killed first) gets the time of the last save, not of the next start', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    await a.sync()
    await a.session.save()
    const savedAt = world.t
    a.editLater(fav('b1', 1), 500)
    a.saved = { user: a.user, prefs: a.prefs } // the data was saved, the bookkeeping never was
    world.t += 86_400_000
    await a.reload()
    await a.sync()
    expect(server.time('A', 'f:b1')).toBe(savedAt)
  })
})

describe('T3: data is owned by exactly one account or by nobody, and the owner changes only after the data change is saved', () => {
  test('switching: a failed save changes nothing and syncs nothing; a good one saves the data before the owner changes', async () => {
    const { world, server } = setup()
    const other = await signedIn(world, server, 'B', { ...emptyUser(), favorites: { bX: 9 } })
    await other.sync()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
    await d.sync()
    d.edit(fav('b2', 2)) // not synced yet
    await d.signOut('keep')
    expect(await d.signIn('B')).toBe('switch')

    d.failFlush = true
    await expect(d.confirmSwitch()).rejects.toThrow('storage full')
    expect(d.ownerRec?.id).toBe('A')
    expect(d.user.favorites).toEqual({ b1: 1, b2: 2 }) // on screen too
    expect(d.session.waiting?.id).toBe('A') // still asking
    await d.session.start() // (the app starts the engine again: still A's, with its bookkeeping)
    expect(await d.session.unsynced()).toBe(1)
    await expect(d.sync()).rejects.toBeInstanceOf(SyncCancelled)
    expect(server.data('B')).toEqual({ 'f:bX': 9 })
    expect(server.data('A')['f:b2']).toBeUndefined()

    d.failFlush = false
    d.log = []
    await d.confirmSwitch()
    const owners = d.log.filter((l) => l.startsWith('owner'))
    expect(owners).toEqual(['owner A', 'owner B']) // A (stops every tab's engine), then B: never nobody
    expect(d.log.slice(-2)).toEqual(['data', 'owner B']) // the emptied data was saved first
    await d.sync()
    expect(d.user.favorites).toEqual({ bX: 9 })
    expect(server.data('B')['f:b1']).toBeUndefined()
  })

  test('removing: a failed save keeps the data and its owner; a good one saves the emptied data before the owner goes', async () => {
    const { world, server } = setup()
    const d = await signedIn(world, server, 'A', { ...emptyUser(), favorites: { b1: 1 } })
    await d.sync()
    d.failFlush = true
    await expect(d.signOut('remove')).rejects.toThrow('storage full')
    expect(d.ownerRec?.id).toBe('A')
    expect(d.user.favorites).toEqual({ b1: 1 })
    expect(d.session.uid).toBe('A') // still signed in
    d.failFlush = false
    d.log = []
    await d.signOut('remove')
    expect(d.log.filter((l) => l.startsWith('owner'))).toEqual(['owner A', 'owner nobody'])
    expect(d.log.slice(-2)).toEqual(['data', 'owner nobody'])
    expect(d.saved.user).toEqual(emptyUser())
  })

  test("a nobody's device signing in merges and becomes the account's in one step; a stale engine never touches the next owner's data", async () => {
    const { world, server } = setup()
    const d = new Device(world, server, { ...emptyUser(), favorites: { b1: 1 } })
    await d.session.start()
    expect(d.session.engine).toBeNull() // nobody's data: nothing is recorded (the app works as without sync)
    d.log = []
    await d.signIn('A')
    expect(d.log).toEqual(['owner A'])
    const stale = d.engine
    await d.signOut('remove')
    expect(() => stale.diff()).toThrow(SyncCancelled)
  })
})

describe('T4: sync never deletes recordings', () => {
  const take = (id: string, songId: string): TakeMeta => ({ id, songId, songTitle: songId, createdAt: 1, duration: 1, tempo: 120, key: 'C', video: false, mime: 'audio/webm', stemsMime: 'audio/webm', size: 10, latency: 0, offset: 0, balance: 0.5 })

  test('a Replace restore on another device deletes songs here, never their recordings: they are listed under deleted songs', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A', { ...emptyUser(), songs: { u1: song('u1', 'Mine'), u2: song('u2', 'Kept'), b5: song('b5', 'Edited') }, edited: { u1: 1, u2: 1, b5: 2 } })
    await a.sync()
    const b = await signedIn(world, server, 'A')
    await b.sync()
    const takes = new TakeStore(memoryKV())
    for (const [id, songId] of [['t1', 'u1'], ['t2', 'u2'], ['t5', 'b5'], ['t7', 'b7']]) await takes.save(take(id, songId), new Blob(['x']), new Blob(['y']))
    // A restores a backup with Replace: the file has only u2, and b7 deleted for good
    const file = parseBackup(makeBackup({ ...emptyUser(), songs: { u2: song('u2', 'Kept') }, edited: { u2: 1 }, deleted: { b7: 5 } }, PREFS))
    a.edit((u) => replaceWithBackup(u, file.user))
    await a.sync()
    await b.sync()
    expect(Object.keys(b.user.songs)).toEqual(['u2'])
    expect(b.user.deleted).toEqual({ b7: 5 })
    expect((await takes.list()).map((t) => t.id).sort()).toEqual(['t1', 't2', 't5', 't7'])
    const exists = (id: string) => (!!b.user.songs[id] || id.startsWith('b')) && !b.user.deleted[id]
    expect(deletedSongTakes(await takes.list(), exists).map((t) => t.id).sort()).toEqual(['t1', 't7'])
  })
})

describe('first sign-in never lets the account delete or revert what this device has', () => {
  test('an edit and a favorite made here while signed out survive a later revert and unfavorite on the account', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A')
    a.edit((u) => ({ ...u, songs: { b1: song('b1', 'A edit') }, edited: { b1: world.t } }))
    a.edit(fav('b2', world.t))
    a.edit((u) => ({ ...u, songPrefs: { b3: { tempo: 200 } } }))
    await a.sync()
    // B, never signed in, edits b1, favorites b2 and sets a tempo on b3
    world.t += 1000
    const before: UserData = { ...emptyUser(), songs: { b1: song('b1', 'B edit') }, edited: { b1: world.t }, favorites: { b2: world.t }, songPrefs: { b3: { tempo: 90 } } }
    // later, A reverts b1, unfavorites b2 and clears b3's tempo
    world.t += 1000
    a.edit((u) => ({ ...u, songs: {}, edited: {}, favorites: {}, songPrefs: {} }))
    await a.sync()
    const b = await signedIn(world, server, 'A', before)
    await b.sync()
    expect(b.user.songs.b1.title).toBe('B edit')
    expect(b.user.edited.b1).toBe(before.edited.b1)
    expect(b.user.favorites.b2).toBe(before.favorites.b2)
    expect(b.user.songPrefs.b3).toEqual({ tempo: 90 })
    await a.sync()
    sameData(a, b)
    // after the first merge, a delete wins as usual
    a.edit(unfav('b2'))
    await a.sync()
    await b.sync()
    expect(b.user.favorites.b2).toBeUndefined()
  })

  test("the account's own newer value (not a delete) still wins on first sign-in", async () => {
    const { world, server } = setup()
    const before: UserData = { ...emptyUser(), songs: { b1: song('b1', 'B edit') }, edited: { b1: world.t } }
    world.t += 1000
    const a = await signedIn(world, server, 'A', { ...emptyUser(), songs: { b1: song('b1', 'A newer') }, edited: { b1: world.t } })
    await a.sync()
    const b = await signedIn(world, server, 'A', before)
    await b.sync()
    expect(b.user.songs.b1.title).toBe('A newer')
  })
})

describe('deleting the account', () => {
  test('synced data first; the sign-in account only once that worked; then this device keeps its data, owned by nobody', async () => {
    const log: string[] = []
    const steps = (fail: boolean) => ({
      deleteData: async () => {
        log.push('data')
        if (fail) throw new Error('Sync is unavailable right now.')
      },
      deleteUser: async () => void log.push('user'),
      signOut: async () => void log.push('signOut'),
    })
    await expect(deleteAccount(steps(true))).rejects.toThrow('unavailable')
    expect(log).toEqual(['data'])
    log.length = 0
    await deleteAccount(steps(false))
    expect(log).toEqual(['data', 'user', 'signOut'])

    const { world, server } = setup()
    const d = await signedIn(world, server, 'A')
    d.edit(fav('b1', 1))
    await d.sync()
    await server.call('A', 'DELETE', '/api/sync')
    await d.signOut('local')
    expect(d.ownerRec).toBeNull()
    expect(d.user.favorites).toEqual({ b1: 1 })
    expect(d.session.engine).toBeNull()
  })
})

describe('T7, T8: playlists merged from two devices', () => {
  const names = (d: Device) => Object.fromEntries(d.user.playlists.map((p) => [p.id, p.name]))

  test('the same name made on two devices: the later id gets a number, the same on both', async () => {
    const { world, server } = setup()
    const a = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'pA', name: 'Gig', songs: ['b1'] }] })
    await a.sync()
    const b = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'pB', name: 'gig', songs: ['b2'] }] })
    await b.sync()
    await a.sync()
    await b.sync()
    expect(names(a)).toEqual({ pA: 'Gig', pB: 'gig 2' })
    expect(names(b)).toEqual(names(a))
    expect(server.data('A')['p:pB']).toEqual({ name: 'gig 2' })
    expect([a.engine.pending(), b.engine.pending()]).toEqual([0, 0])
    sameData(a, b)
  })

  test('deleted on one device and renamed on another: it stays deleted, whichever syncs first and whatever the times', async () => {
    for (const deleterFirst of [true, false]) {
      const { world, server } = setup()
      const a = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [{ id: 'L', name: 'Gig', songs: ['b1', 'b2'] }] })
      await a.sync()
      const b = await signedIn(world, server, 'A')
      await b.sync()
      a.online = b.online = false
      a.edit((u) => ({ ...u, playlists: [] }), 1000)
      b.edit(renameList('L', 'Friday gig'), 5000) // later than the delete
      a.online = b.online = true
      const [x, y] = deleterFirst ? [a, b] : [b, a]
      await x.sync()
      await y.sync()
      await x.sync()
      await y.sync()
      expect([a.user.playlists, b.user.playlists]).toEqual([[], []])
      expect(server.data('A')['p:L']).toBeNull()
      expect(tombstones(server, 'A', 'pm:').sort()).toEqual(['pm:L:b1', 'pm:L:b2'])
    }
  })

  test('undoing your own delete still brings the playlist back (it was no one else’s delete)', async () => {
    const { world, server } = setup()
    const list = { id: 'L', name: 'Gig', songs: ['b1', 'b2'] }
    const a = await signedIn(world, server, 'A', { ...emptyUser(), playlists: [list] })
    await a.sync()
    const b = await signedIn(world, server, 'A')
    await b.sync()
    a.edit((u) => ({ ...u, playlists: [] }))
    a.gate = async () => {
      a.gate = undefined
      b.edit(fav('b9', 9)) // another device writes between A's pull and push: A pulls its own delete back later
      await b.sync()
    }
    await a.sync()
    a.edit((u) => ({ ...u, playlists: [list] })) // Undo
    await a.sync()
    await b.sync()
    expect(songsOf(a, 'L')).toEqual(['b1', 'b2'])
    expect(songsOf(b, 'L')).toEqual(['b1', 'b2'])
    expect(server.data('A')['p:L']).toEqual({ name: 'Gig' })
  })
})

describe('T5, T9, T10: small things', () => {
  test('Firefox is never asked to keep storage (it would show a permission prompt); other browsers are asked once', async () => {
    const { requestPersistentStorage } = await import('./account')
    const g = globalThis as unknown as Record<string, unknown>
    const realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const realLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const kept = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } })
    const asked: string[] = []
    const browser = (ua: string) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: ua, storage: { persisted: async () => false, persist: async () => asked.push(ua) > 0 } } })
    try {
      browser('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')
      requestPersistentStorage()
      await new Promise((r) => setTimeout(r, 0))
      expect(asked).toEqual([])
      browser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
      requestPersistentStorage()
      requestPersistentStorage()
      await new Promise((r) => setTimeout(r, 0))
      expect(asked).toHaveLength(1)
    } finally {
      if (realNav) Object.defineProperty(globalThis, 'navigator', realNav)
      if (realLs) Object.defineProperty(globalThis, 'localStorage', realLs)
      else delete g.localStorage
    }
  })

  test('"Synced X ago" is per account: another account signing in here starts without one', async () => {
    const { ACCOUNT_FLAG, lastSyncOf, setAccount } = await import('./account')
    const g = globalThis as unknown as Record<string, unknown>
    const realLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const kept = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } })
    try {
      kept.set(ACCOUNT_FLAG, 'A')
      setAccount({ lastSync: 111 })
      kept.set(ACCOUNT_FLAG, 'B')
      expect(lastSyncOf('B')).toBeUndefined()
      setAccount({ lastSync: 222 })
      expect([lastSyncOf('A'), lastSyncOf('B')]).toEqual([111, 222])
    } finally {
      if (realLs) Object.defineProperty(globalThis, 'localStorage', realLs)
      else delete g.localStorage
    }
  })

  test('links to the privacy page use /privacy/, the address the offline cache answers', () => {
    const files = ['src/App.tsx', ...readdirSync('src/components').map((f) => `src/components/${f}`)].filter((f) => f.endsWith('.tsx'))
    const links = files.flatMap((f) => readFileSync(f, 'utf8').match(/href="\/privacy[^"]*"/g) ?? [])
    expect(links.length).toBeGreaterThan(0)
    expect(new Set(links)).toEqual(new Set(['href="/privacy/"']))
    expect(readFileSync('vite.config.ts', 'utf8')).toContain("'**/*.{js,css,html,") // privacy/index.html is precached
  })

  test('the privacy page lists the player settings that sync, and not the loop, which is never saved', () => {
    const page = readFileSync('public/privacy/index.html', 'utf8')
    for (const s of ['bar length', 'embellished chords', 'master volume', 'reverb', 'metronome click', 'count-in length and volume', 'click sounds', 'practice tempo and transposition', 'band arrangement', 'intro', 'trading fours']) expect(page).toContain(s)
    expect(page).not.toMatch(/loop options/)
    expect(page).toContain('The bars you select to loop are not saved at all.')
    expect(page).toContain('also deletes the recordings on that device')
  })
})

describe('items', () => {
  test('flatten and applyChanges round-trip', () => {
    const u = emptyUser()
    u.songs = { u1: song('u1', 'A') }
    u.favorites = { b1: 3 }
    u.trash = { b2: 4 }
    u.playlists = [
      { id: 'p2', name: 'Two', songs: ['b1', 'u1'] },
      { id: 'p1', name: 'One', songs: [] },
    ]
    u.songPrefs = { b1: { tempo: 200, style: 'Bossa' } }
    const flat = flatten(u, PREFS)
    const rebuilt = applyChanges(emptyUser(), { ...PREFS, notation: 'text' }, [...flat].map(([k, v]) => ({ k, v })), {} as Positions)
    expect(rebuilt.user).toEqual(u)
    expect(rebuilt.prefs.notation).toBe('symbols')
    expect(rebuilt.prefs.play).toEqual(PREFS.play)
  })
})

describe('backup', () => {
  const u = emptyUser()
  u.songs = { u1: song('u1', 'Mine'), b5: song('b5', 'Edited built-in') }
  u.edited = { b5: 10 }
  u.favorites = { b1: 1 }
  u.playlists = [{ id: 'p1', name: 'Set', songs: ['u1', 'b1'] }]
  u.songPrefs = { b1: { tempo: 160 } }

  test('round-trips', () => {
    const b = parseBackup(makeBackup(u, PREFS, new Date('2026-12-05T10:00:00Z')))
    expect(b.user).toEqual(u)
    expect(b.prefs).toEqual(PREFS)
    expect(b.exportedAt).toBe('2026-12-05T10:00:00.000Z')
    expect(backupSummary(b)).toEqual({ songs: 2, playlists: 1, favorites: 1 })
  })

  test('reads the older "changes" backup format', () => {
    const b = parseBackup(JSON.stringify({ app: 'changes', v: 1, user: u, prefs: PREFS }))
    expect(b.user.songs.u1.title).toBe('Mine')
  })

  test('rejects files that are not backups and drops malformed entries', () => {
    expect(() => parseBackup('not json')).toThrow('not a Jazzbook backup')
    expect(() => parseBackup('{"app":"other","user":{}}')).toThrow('not a Jazzbook backup')
    expect(() => parseBackup('{"app":"jazzbook","v":99,"user":{}}')).toThrow('newer version')
    const b = parseBackup(JSON.stringify({ app: 'jazzbook', v: 2, user: { songs: { x: { id: 'y', title: 'wrong id', music: '' }, u1: song('u1', 'ok') }, favorites: { a: 'no', b: 2 }, playlists: [{ id: 1 }] } }))
    expect(Object.keys(b.user.songs)).toEqual(['u1'])
    expect(b.user.favorites).toEqual({ b: 2 })
    expect(b.user.playlists).toEqual([])
  })

  test('local backups keep oversized songs and fill omitted metadata', () => {
    const long = { ...song('u1', 'x'.repeat(501)), music: 'C'.repeat(60001), style: 'x'.repeat(201) }
    const file = makeBackup({ ...emptyUser(), songs: { u1: long, u2: { ...song('u2', 'Old'), composer: undefined } } }, PREFS)
    const b = parseBackup(file)
    expect(b.user.songs.u1).toEqual(long)
    expect(b.user.songs.u2.composer).toBe('')
    expect(mergeBackup(b.user, { ...b.user, trash: { u1: 1 } }).trash).toEqual({})
  })

  test('merge keeps both sides; replace takes the file', () => {
    const local = emptyUser()
    local.favorites = { b9: 9 }
    local.songs = { b5: song('b5', 'Newer local edit') }
    local.edited = { b5: 20 }
    local.playlists = [{ id: 'p1', name: 'Set (renamed)', songs: ['b9'] }]
    const merged = mergeBackup(local, u)
    expect(merged.favorites).toEqual({ b1: 1, b9: 9 })
    expect(merged.songs.b5.title).toBe('Newer local edit')
    expect(merged.songs.u1.title).toBe('Mine')
    expect(merged.playlists).toEqual([{ id: 'p1', name: 'Set (renamed)', songs: ['b9', 'u1', 'b1'] }])
    expect(mergeBackup(merged, u)).toEqual(merged) // merging twice changes nothing
    expect(replaceWithBackup(local, u)).toEqual(u)
  })
})
