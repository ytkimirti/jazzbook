// Home Screen web apps on iPhone and iPad can't download or print: a download does nothing (or
// strands the app on a page with no way back) and window.print() is ignored. There, files go to
// the share sheet instead, which has Save to Files, AirDrop and Print.

/** an app added to the Home Screen of an iPhone or iPad (Mac Safari's Dock apps download normally) */
export function iosHomeScreen(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true && navigator.maxTouchPoints > 0
}

function canShare(file: File): boolean {
  try {
    return !!navigator.canShare?.({ files: [file] })
  } catch {
    return false
  }
}

/** does a file of this type go to the share sheet here, in place of a download */
export function sharesFiles(type: string): boolean {
  return iosHomeScreen() && canShare(new File([''], 'x', { type }))
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

type Shared = 'shared' | 'cancelled' | 'busy' | 'failed'

const share = (file: File, title?: string): Promise<Shared> =>
  navigator.share(title ? { files: [file], title } : { files: [file] }).then(
    () => 'shared',
    (e: { name?: string }) => (e?.name === 'AbortError' ? 'cancelled' : e?.name === 'InvalidStateError' ? 'busy' : 'failed'),
  )

/** the bar for files that can be made again; a new one replaces it */
let closeAsk: (() => void) | null = null

/**
 * The share sheet opens only from a tap, and the tap that asked often expires while the file is
 * made, so a small bar offers one more: "<label>  Share  ✕". Resolves true once the file is shared.
 * A kept bar is for the only copy of something: it stays until shared or discarded on purpose.
 */
function askToShare(file: File, label: string, title: string | undefined, keep: boolean): Promise<boolean> {
  if (!keep) closeAsk?.()
  return new Promise((resolve) => {
    const bar = document.createElement('div')
    bar.className = `toast share-ask${keep ? ' keep' : ''}`
    bar.setAttribute('role', 'status')
    const text = document.createElement('span')
    text.textContent = label
    const shareBtn = document.createElement('button')
    shareBtn.textContent = 'Share'
    const cancel = document.createElement('button')
    cancel.className = 'share-ask-close'
    cancel.textContent = '✕'
    cancel.setAttribute('aria-label', keep ? 'Discard' : 'Dismiss')
    bar.append(text, shareBtn, cancel)
    let timer = 0
    const close = (shared: boolean) => {
      clearTimeout(timer)
      bar.remove()
      if (closeAsk === dismiss) closeAsk = null
      resolve(shared)
    }
    const dismiss = () => close(false)
    if (!keep) {
      timer = window.setTimeout(dismiss, 60_000)
      closeAsk = dismiss
    }
    cancel.onclick = () => {
      if (!keep || confirm(`Discard ${file.name}? It isn't saved anywhere else.`)) close(false)
    }
    shareBtn.onclick = async () => {
      shareBtn.disabled = true
      const r = await share(file, title)
      shareBtn.disabled = false
      if (r === 'shared') close(true)
      else if (!keep && r !== 'busy') close(false)
    }
    document.body.append(bar)
  })
}

interface SaveOptions {
  /** shown on the bar asking for one more tap */
  label: string
  title?: string
  /** the only copy (a take that couldn't be stored): never give up on it quietly */
  keep?: boolean
}

/**
 * Saves a file: a download, or in an iPhone or iPad Home Screen app the share sheet.
 * Resolves true once the file is handed over, false when the share was cancelled.
 */
export async function saveFile(file: File, { label, title, keep = false }: SaveOptions): Promise<boolean> {
  if (!iosHomeScreen() || !canShare(file)) {
    downloadBlob(file, file.name)
    return true
  }
  const r = await share(file, title)
  if (r === 'shared') return true
  if (r === 'busy' || (r === 'cancelled' && !keep)) return false
  return askToShare(file, label, title, keep)
}
