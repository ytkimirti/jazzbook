// Takes live in their own IndexedDB database, apart from the song data, so the
// recordings never load with the library. Each take is three keys: its metadata,
// the mixed file you download, and the two-channel stems used for playback here.
import type { TakeMeta } from './takes'

export interface KV {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  patchMeta(key: string, patch: Partial<TakeMeta>): Promise<void>
  del(key: string): Promise<void>
  keys(): Promise<string[]>
  getMany<T>(keys: string[]): Promise<(T | undefined)[]>
}

/** Blobs as stored; older WebKit could only keep ArrayBuffers in IndexedDB. */
type Stored = Blob | { buf: ArrayBuffer; type: string }

const META = 'm:'
const MAIN = 'a:'
const STEMS = 's:'

export class TakeStore {
  private kv: KV
  private listeners = new Set<() => void>()
  private cache: TakeMeta[] | null = null
  /** told about changes made here (to pass on to other tabs) */
  onLocalChange: (() => void) | null = null
  constructor(kv: KV) {
    this.kv = kv
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  /** drops the cached list and tells the listeners; local = false when another tab made the change */
  changed(local = true) {
    this.cache = null
    for (const l of this.listeners) l()
    if (local) this.onLocalChange?.()
  }

  /** every take, newest first */
  async list(): Promise<TakeMeta[]> {
    if (this.cache) return this.cache
    const keys = (await this.kv.keys()).filter((k) => k.startsWith(META))
    const metas = (await this.kv.getMany<TakeMeta>(keys)).filter((m): m is TakeMeta => !!m)
    metas.sort((a, b) => b.createdAt - a.createdAt)
    this.cache = metas
    return metas
  }
  async forSong(songId: string): Promise<TakeMeta[]> {
    return (await this.list()).filter((t) => t.songId === songId)
  }

  async save(meta: TakeMeta, main: Blob, stems: Blob) {
    // files first: a take is listed only once its files are all there. Any failure takes back
    // whatever was written, so no file is left behind that no list shows.
    try {
      try {
        await this.kv.set(MAIN + meta.id, main)
        await this.kv.set(STEMS + meta.id, stems)
      } catch (e) {
        if ((e as { name?: string })?.name === 'QuotaExceededError') throw e
        // retry as plain bytes
        await this.kv.set(MAIN + meta.id, { buf: await main.arrayBuffer(), type: main.type } satisfies Stored)
        await this.kv.set(STEMS + meta.id, { buf: await stems.arrayBuffer(), type: stems.type } satisfies Stored)
      }
      await this.kv.set(META + meta.id, meta)
    } catch (e) {
      // each key on its own: one failed delete doesn't keep the others
      await Promise.allSettled([META, MAIN, STEMS].map((k) => this.kv.del(k + meta.id)))
      throw e
    }
    this.changed()
  }

  async update(id: string, patch: Partial<Pick<TakeMeta, 'offset' | 'balance' | 'mainLag'>>) {
    await this.kv.patchMeta(META + id, patch)
    this.changed()
  }

  async file(id: string, which: 'main' | 'stems'): Promise<Blob | undefined> {
    const v = await this.kv.get<Stored>((which === 'main' ? MAIN : STEMS) + id)
    if (!v) return undefined
    if (v instanceof Blob) return v
    return new Blob([v.buf], { type: v.type })
  }

  async remove(id: string, notify = true) {
    await this.kv.del(META + id)
    await this.kv.del(MAIN + id)
    await this.kv.del(STEMS + id)
    if (notify) this.changed()
  }

  /** every take of a song (the song was deleted for good); returns how many went */
  async removeSong(songId: string): Promise<number> {
    const gone = await this.forSong(songId)
    for (const t of gone) await this.remove(t.id, false)
    if (gone.length) this.changed()
    return gone.length
  }
}

/** an in-memory store, for tests and browsers without IndexedDB (private mode in old Safari) */
export function memoryKV(): KV {
  const m = new Map<string, unknown>()
  return {
    get: async <T,>(k: string) => m.get(k) as T | undefined,
    set: async (k, v) => {
      m.set(k, v)
    },
    patchMeta: async (k, patch) => {
      if (m.has(k)) m.set(k, { ...m.get(k) as TakeMeta, ...patch })
    },
    del: async (k) => {
      m.delete(k)
    },
    keys: async () => [...m.keys()],
    getMany: async <T,>(ks: string[]) => ks.map((k) => m.get(k) as T | undefined),
  }
}
