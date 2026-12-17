// Chord diagrams in a window over the app: drag it by its bar anywhere on screen (over the
// chart, the song list or the player), resize it from the corner. The diagrams grow with it.
// Where it sits is remembered on this device.
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

interface Box {
  x: number
  y: number
  w: number
  h: number
}

const KEY = 'jazzbook.diagramWindow'
const MIN_W = 120
const MIN_H = 150
const MARGIN = 8

function readBox(): Box | null {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Box | null
    return b && [b.x, b.y, b.w, b.h].every(Number.isFinite) ? b : null
  } catch {
    return null
  }
}

/** keeps the window whole on screen, shrinking it if the screen got smaller */
function fit(b: Box, pw: number, ph: number): Box {
  const w = Math.max(MIN_W, Math.min(b.w, pw - 2 * MARGIN))
  const h = Math.max(MIN_H, Math.min(b.h, ph - 2 * MARGIN))
  const x = Math.max(MARGIN, Math.min(b.x, pw - w - MARGIN))
  const y = Math.max(MARGIN, Math.min(b.y, ph - h - MARGIN))
  return { x, y, w, h }
}

export function FloatingDiagrams({ single, onDock, children }: { single: boolean; onDock: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<Box | null>(null)
  const boxRef = useRef(box)
  boxRef.current = box

  // the whole browser window, not just the chart pane
  const pane = () => document.documentElement
  const save = (b: Box) => localStorage.setItem(KEY, JSON.stringify({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) }))

  // first placement: where it was left, or the bottom right corner of the screen
  useLayoutEffect(() => {
    const p = pane()
    if (!p) return
    const pw = p.clientWidth
    const ph = p.clientHeight
    const b = readBox() ?? { w: 200, h: 250, x: pw - 200 - 24, y: ph - 250 - 96 }
    setBox(fit(b, pw, ph))
  }, [])

  // stay on screen when the browser window changes size
  useEffect(() => {
    const p = pane()
    const onResize = () => setBox((b) => (b ? fit(b, p.clientWidth, p.clientHeight) : b))
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [])

  const drag = useCallback((e: ReactPointerEvent<HTMLElement>, mode: 'move' | 'size') => {
    const p = pane()
    const start = boxRef.current
    if (!p || !start || e.button !== 0) return
    if ((e.target as HTMLElement).closest('button') && mode === 'move') return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const sx = e.clientX
    const sy = e.clientY
    let last = start
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx
      const dy = ev.clientY - sy
      const pw = p.clientWidth
      const ph = p.clientHeight
      last =
        mode === 'move'
          ? fit({ ...start, x: start.x + dx, y: start.y + dy }, pw, ph)
          : fit({ ...start, w: Math.min(start.w + dx, pw - start.x - MARGIN), h: Math.min(start.h + dy, ph - start.y - MARGIN) }, pw, ph)
      setBox(last)
    }
    const onUp = () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      save(last)
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
  }, [])

  // arrow keys move the window from its bar and resize it from the corner; Shift for bigger steps
  const nudge = (e: KeyboardEvent, mode: 'move' | 'size') => {
    const p = pane()
    const b = boxRef.current
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!p || !b || !d) return
    e.preventDefault()
    e.stopPropagation()
    const step = e.shiftKey ? 40 : 10
    const next = fit(mode === 'move' ? { ...b, x: b.x + d[0] * step, y: b.y + d[1] * step } : { ...b, w: b.w + d[0] * step, h: b.h + d[1] * step }, p.clientWidth, p.clientHeight)
    setBox(next)
    save(next)
  }

  // at the top of the page, so no pane clips it or paints over it
  return createPortal(
    <div
      ref={ref}
      className={`diagram-float${single ? ' single' : ''}`}
      role="region"
      aria-label="Chord diagrams"
      style={box ? { left: box.x, top: box.y, width: box.w, height: box.h } : { visibility: 'hidden' }}
    >
      <div className="diagram-float-bar" tabIndex={0} title="Drag to move" aria-label="Move chord diagrams (arrow keys)" onPointerDown={(e) => drag(e, 'move')} onKeyDown={(e) => nudge(e, 'move')}>
        <span className="diagram-float-grip" aria-hidden />
        <button className="diagram-float-dock" title="Put the diagrams back under the chart" aria-label="Dock chord diagrams" onClick={onDock}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
            <path d="M4 15h16" stroke="currentColor" strokeWidth="1.7" />
          </svg>
        </button>
      </div>
      <div className="diagram-float-body">{children}</div>
      <div className="diagram-float-resize" tabIndex={0} title="Drag to resize" aria-label="Resize chord diagrams (arrow keys)" onPointerDown={(e) => drag(e, 'size')} onKeyDown={(e) => nudge(e, 'size')} />
    </div>,
    document.body,
  )
}
