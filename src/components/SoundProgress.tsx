import { useEffect, useState } from 'react'
import { player } from '../audio/engine'

declare const __SAMPLE_COUNT__: number

// Workbox writes one entry per recording during install. Count completed files
// in the precache, including those kept from an earlier version of Jazzbook.
async function savedSounds() {
  const name = (await caches.keys()).find(key => key.startsWith('workbox-precache-'))
  if (!name) return 0
  const files = new Set<string>()
  for (const request of await (await caches.open(name)).keys()) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/samples/') && path.endsWith('.mp3')) files.add(path)
  }
  return files.size
}

export function SoundProgress() {
  const [saved, setSaved] = useState<number | null>(null)
  const [loaded, setLoaded] = useState<number | null>(null)
  useEffect(() => player.subscribe((_, __, loading) => setLoaded(loading ? player.loaded : null)), [])
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    let stopped = false
    let registration: ServiceWorkerRegistration | undefined
    let timer: number | undefined
    let checking = false
    const update = async () => {
      if (stopped || checking) return
      window.clearTimeout(timer)
      if (!registration?.installing) {
        setSaved(null)
        return
      }
      try {
        checking = true
        const count = await savedSounds()
        if (stopped) return
        setSaved(count < __SAMPLE_COUNT__ ? count : null)
        timer = window.setTimeout(update, 350)
      } catch {
        // Storage may be disabled even when service workers are available.
        setSaved(null)
      } finally {
        checking = false
      }
    }
    function register() {
      navigator.serviceWorker.register('/sw.js').then(reg => {
        if (stopped) return
        registration = reg
        reg.addEventListener('updatefound', update)
        void update()
      }).catch(() => { /* Online playback still works without the offline cache. */ })
    }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.removeEventListener('load', register)
      registration?.removeEventListener('updatefound', update)
    }
  }, [])

  if (loaded === null && saved === null) return null
  const label = loaded !== null ? 'Loading song sounds' : 'Saving sounds offline'
  const value = loaded ?? (saved ?? 0) / __SAMPLE_COUNT__
  return (
    <div className="sound-progress">
      <span>{label}</span>
      <span>{Math.floor(value * 100)}%</span>
      <progress aria-label={label} value={value} max={1} />
    </div>
  )
}
