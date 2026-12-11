// The browser's takes store: IndexedDB through idb-keyval, in a database of its own.
import { createStore, del, get, getMany, keys, promisifyRequest, set } from 'idb-keyval'
import { memoryKV, TakeStore, type KV } from './storage'

function idbKV(): KV {
  const store = createStore('jazzbook-takes', 'takes')
  return {
    get: (k) => get(k, store),
    set: (k, v) => set(k, v, store),
    patchMeta: (k, patch) => store('readwrite', async (s) => {
      const current = await promisifyRequest(s.get(k))
      if (current) s.put({ ...current, ...patch }, k)
      await promisifyRequest(s.transaction)
    }),
    del: (k) => del(k, store),
    keys: async () => (await keys(store)).map(String),
    getMany: (ks) => getMany(ks, store),
  }
}

export const takes = new TakeStore(typeof indexedDB === 'undefined' ? memoryKV() : idbKV())

// other tabs: refresh the list when one of them saves, edits or deletes a take
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('jazzbook-takes') : null
channel?.addEventListener('message', () => takes.changed(false))
takes.onLocalChange = () => channel?.postMessage('changed')
