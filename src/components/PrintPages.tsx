// A chart laid out on printed pages. The same pages feed the preview, the browser's print and the PDF.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { parseMusic } from '../lib/chart'
import { layoutPrint, PAGE_MARGIN, PAPERS, type PrintLayout, type PrintOptions } from '../lib/printLayout'
import { ChartView, type ChartViewProps } from './ChartView'

export type PrintChart = Omit<ChartViewProps, 'rowRange'>

export function usePrintLayout(chart: PrintChart, opts: PrintOptions): PrintLayout {
  const cells = useMemo(() => parseMusic(chart.song.music), [chart.song.music])
  const { title, composer } = chart.song
  return useMemo(() => layoutPrint(cells, opts, { title, composer }), [cells, opts.paper, opts.size, title, composer])
}

/** Every page of the chart at paper size. `gap` spaces pages apart on screen; printing leaves it 0. */
export function PrintPages({ chart, opts, layout, gap = 0, shave = 0 }: { chart: PrintChart; opts: PrintOptions; layout: PrintLayout; gap?: number; shave?: number }) {
  const paper = PAPERS[opts.paper]
  const n = layout.pages.length
  return (
    <div className="print-pages" style={{ gap }}>
      {layout.pages.map((range, i) => (
        <div
          className="print-page"
          // a new page for each layout: ChartView squeezes its chords once, for the size it mounts at
          key={`${opts.paper}:${layout.cell}:${range[0]}-${range[1]}`}
          // shave: a hair under the paper so rounding never spills a blank page when printing
          style={{ width: paper.w, height: paper.h - shave, padding: `${PAGE_MARGIN.top}px ${PAGE_MARGIN.x}px 0`, '--page-cell': `${layout.cell}px`, '--page-w': `${paper.w - 2 * PAGE_MARGIN.x}px` } as CSSProperties}
        >
          <ChartView {...chart} rowRange={range} />
          {n > 1 && (
            <div className="print-foot">
              <span>{chart.song.title}</span>
              <span>
                {i + 1} / {n}
              </span>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

/** What the browser prints while a chart is open: its pages, with no browser margins (so no URL and date lines). */
export function PrintRoot({ chart, opts }: { chart: PrintChart; opts: PrintOptions }) {
  const layout = usePrintLayout(chart, opts)
  return createPortal(
    <div className="print-root" aria-hidden="true">
      <style>{`@page { size: ${PAPERS[opts.paper].css}; margin: 0; }`}</style>
      <PrintPages chart={chart} opts={opts} layout={layout} shave={2} />
    </div>,
    document.body,
  )
}

/** The pages scaled down to the width they're shown at. */
export function PrintPreview({ chart, opts, layout }: { chart: PrintChart; opts: PrintOptions; layout: PrintLayout }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => setWidth(box.current?.clientWidth ?? 0), [])
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const paper = PAPERS[opts.paper]
  const gap = 24
  const n = layout.pages.length
  const s = width / paper.w
  return (
    <div className="print-preview" ref={box} style={{ height: (n * paper.h + (n - 1) * gap) * s }} role="img" aria-label={`Preview: ${n === 1 ? '1 page' : `${n} pages`}`}>
      {width > 0 && (
        <div style={{ transform: `scale(${s})`, transformOrigin: '0 0', width: paper.w }} aria-hidden="true">
          <PrintPages chart={chart} opts={opts} layout={layout} gap={gap} />
        </div>
      )}
    </div>
  )
}
