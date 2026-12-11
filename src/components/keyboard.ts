import { useLayoutEffect, useRef, type RefObject } from 'react'

// Arrows wrap, pages and ranges stop at the edge. -1 means no current match.
export function moveIndex(key: string, index: number, count: number, page = 1, wrap = true) {
  if (!count) return null
  switch (key) {
    case 'Home': return 0
    case 'End': return count - 1
    case 'PageUp': return Math.max(0, index - page)
    case 'PageDown': return Math.min(count - 1, index + page)
    case 'ArrowUp': return index < 0 || (wrap && index === 0) ? count - 1 : Math.max(0, index - 1)
    case 'ArrowDown': return wrap ? (index + 1) % count : Math.min(count - 1, index + 1)
    default: return null
  }
}

// Search owns text editing keys, including Shift+arrow and Home/End.
// Only unmodified result navigation belongs to the library.
export function searchNavigation(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
  return ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Enter'].includes(e.key)
}

export function composing(e: KeyboardEvent) {
  return e.isComposing || e.keyCode === 229
}

const focusable = 'button, a[href], input, textarea, select, [tabindex], summary, [contenteditable=true]'

// Keep Tab in the top sheet and return to the opener when it goes away.
// Use layout cleanup so a replacement sheet can capture the same opener.
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>(initial = 'button', enabled = true) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!enabled || !el) return
    const opener = document.activeElement
    const first = el.querySelector<HTMLElement>(initial)
    first?.focus()
    const tab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || document.querySelector('.cl-modalBackdrop')) return
      if ([...document.querySelectorAll('[aria-modal=true]')].at(-1) !== el) return
      const items = [...el.querySelectorAll<HTMLElement>(focusable)].filter((i) =>
        i.tabIndex >= 0 && !i.matches(':disabled') && !i.closest('[inert]') && i.getClientRects().length)
      const i = items.indexOf(document.activeElement as HTMLElement)
      if (i < 0 && el.contains(document.activeElement) && document.activeElement?.matches('.nav-item')) return
      if (i < 0 || (e.shiftKey ? i === 0 : i === items.length - 1)) {
        e.preventDefault()
        items[e.shiftKey ? items.length - 1 : 0]?.focus()
      }
    }
    window.addEventListener('keydown', tab)
    return () => {
      window.removeEventListener('keydown', tab)
      if (opener instanceof HTMLElement && (el.contains(document.activeElement) || document.activeElement === document.body)) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [initial, enabled])
  return ref
}

export function useMenuKeys(ref: RefObject<HTMLDivElement | null>, close: () => void) {
  const dismiss = useRef(close)
  dismiss.current = close
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const opener = document.activeElement
    const items = () => [...menu.querySelectorAll<HTMLButtonElement>('button:enabled')]
    const buttons = items()
    const checked = buttons.find((b) => b.matches('[role=menuitemradio][aria-checked=true]'))
    const first = checked ?? buttons[0]
    first?.focus()
    const key = (e: KeyboardEvent) => {
      if (composing(e) || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'Escape' || (e.key === 'Tab' && !menu.querySelector('form'))) {
        e.preventDefault()
        e.stopPropagation()
        dismiss.current()
        return
      }
      const all = items()
      const i = all.indexOf(document.activeElement as HTMLButtonElement)
      if (e.key === 'Tab') {
        // The inline playlist form also has an input.
        const fields = [...menu.querySelectorAll<HTMLElement>('button:enabled, input')]
        const n = fields.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        fields[(n + (e.shiftKey ? -1 : 1) + fields.length) % fields.length]?.focus()
        return
      }
      if (document.activeElement?.matches('input')) return
      const next = moveIndex(e.key, i, all.length)
      if (next === null) return
      e.preventDefault()
      e.stopPropagation()
      all[next].focus()
    }
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      if (opener instanceof HTMLElement && (menu.contains(document.activeElement) || document.activeElement === document.body)) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [ref])
}
