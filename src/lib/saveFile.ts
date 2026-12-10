// Home Screen web apps on iPhone and iPad can't download or print: a download does nothing (or
// strands the app on a page with no way back) and window.print() is ignored. There, files go to
// the share sheet instead, which has Save to Files, AirDrop and Print.

/** an app added to the Home Screen of an iPhone or iPad (the property exists only there) */
export function iosHomeScreen(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function canShare(file: File): boolean {
  try {
    return !!navigator.canShare?.({ files: [file] })
  } catch {
    return false
  }
}

/** can this device hand a file of this type to the share sheet in place of downloading it */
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

const errName = (e: unknown) => (e as { name?: string })?.name

let closeAsk: (() => void) | null = null

/**
 * The share sheet opens only from a tap, and the tap that asked has expired while the file was
 * made, so a small bar offers one more: "<label>  Share". Resolves true once the file is shared.
 */
function askToShare(file: File, label: string): Promise<boolean> {
  closeAsk?.()
  return new Promise((resolve) => {
    const bar = document.createElement('div')
    bar.className = 'toast share-ask'
    bar.setAttribute('role', 'status')
    const text = document.createElement('span')
    text.textContent = label
    const share = document.createElement('button')
    share.textContent = 'Share'
    const cancel = document.createElement('button')
    cancel.className = 'share-ask-close'
    cancel.textContent = '✕'
    cancel.setAttribute('aria-label', 'Dismiss')
    bar.append(text, share, cancel)
    let timer = 0
    const close = (shared: boolean | null) => {
      clearTimeout(timer)
      bar.remove()
      if (closeAsk === dismiss) closeAsk = null
      if (shared !== null) resolve(shared)
    }
    const dismiss = () => close(false)
    timer = window.setTimeout(dismiss, 60_000)
    closeAsk = dismiss
    cancel.onclick = dismiss
    share.onclick = () => {
      close(null)
      navigator.share({ files: [file] }).then(
        () => resolve(true),
        () => resolve(false),
      )
    }
    document.body.append(bar)
    share.focus({ preventScroll: true })
  })
}

/**
 * Saves a file: a download, or in an iPhone or iPad Home Screen app the share sheet.
 * Resolves true once the file is handed over, false when the share was cancelled.
 */
export async function saveFile(file: File, label = 'File ready'): Promise<boolean> {
  if (!iosHomeScreen() || !canShare(file)) {
    downloadBlob(file, file.name)
    return true
  }
  try {
    await navigator.share({ files: [file] })
    return true
  } catch (e) {
    if (errName(e) === 'NotAllowedError') return askToShare(file, label)
    return false
  }
}
