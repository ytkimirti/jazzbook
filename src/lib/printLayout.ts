// How a chart sits on printed pages: one cell size for the whole chart, and the rows on each page.
// Page breaks fall only between rows, never inside one.
import { CELLS_PER_ROW, extraGap, type Cell } from './chart'

export type Paper = 'a4' | 'letter'
/** fit: as few pages as it can (usually one), chords no smaller than readable; large: full-width bars */
export type PrintSize = 'fit' | 'large'
export interface PrintOptions {
  paper: Paper
  size: PrintSize
}

/** page sizes in CSS pixels, 96 to the inch */
export const PAPERS: Record<Paper, { w: number; h: number; css: string; name: string }> = {
  a4: { w: 793.7, h: 1122.5, css: 'A4', name: 'A4' },
  letter: { w: 816, h: 1056, css: 'letter', name: 'Letter' },
}
/** white space around the chart on the page, in CSS pixels; the bottom one holds the page number */
export const PAGE_MARGIN = { x: 40, top: 44, bottom: 56 }

// chart geometry in cell units, from index.css: .chart padding, .chart-head, .row height + margin
const PAD_TOP = 0.45
const PAD_BOTTOM = 0.8
const HEAD = 2.05
const ROW = 1.72 + 0.8
const WIDTH = 17.5
/** fit never shrinks chords below this share of the large size */
const MIN_SCALE = 0.62

export interface PrintLayout {
  /** px per cell */
  cell: number
  /** rows [from, to) on each page */
  pages: [number, number][]
}

export function chartRows(cells: Cell[]): Cell[][] {
  const rows: Cell[][] = []
  for (let i = 0; i < cells.length; i += CELLS_PER_ROW) rows.push(cells.slice(i, i + CELLS_PER_ROW))
  return rows
}

/** rows on each page at this cell size: a page takes rows while they fit, and a section never starts on a page's last row */
export function paginate(rows: Cell[][], cell: number, pageH: number): [number, number][] {
  const room = (pageH - PAGE_MARGIN.top - PAGE_MARGIN.bottom) / cell
  const pitch = rows.map((row, r) => ROW + extraGap(row, r))
  const pages: [number, number][] = []
  let start = 0
  let used = PAD_TOP + HEAD
  for (let r = 0; r < rows.length; r++) {
    if (r > start && used + pitch[r] + PAD_BOTTOM > room) {
      let cut = r
      // a section's first row alone at the bottom: it goes over with the rest of its section
      if (cut - 1 > start && rows[cut - 1].some((c) => c.section)) cut--
      pages.push([start, cut])
      start = cut
      used = PAD_TOP
      for (let k = cut; k < r; k++) used += pitch[k]
    }
    used += pitch[r]
  }
  pages.push([start, rows.length])
  return pages
}

export function layoutPrint(cells: Cell[], { paper, size }: PrintOptions): PrintLayout {
  const { w, h } = PAPERS[paper]
  const rows = chartRows(cells)
  const large = (w - 2 * PAGE_MARGIN.x) / WIDTH
  if (size === 'large') return { cell: large, pages: paginate(rows, large, h) }
  // the fewest pages the chart fits on at a readable size, then the biggest chords that keep it there
  const fewest = paginate(rows, large * MIN_SCALE, h).length
  const atLarge = paginate(rows, large, h)
  if (atLarge.length <= fewest) return { cell: large, pages: atLarge }
  let lo = large * MIN_SCALE
  let hi = large
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (paginate(rows, mid, h).length <= fewest) lo = mid
    else hi = mid
  }
  return { cell: lo, pages: paginate(rows, lo, h) }
}

/** US-style countries print on Letter, everyone else on A4 */
export function defaultPaper(): Paper {
  return typeof navigator !== 'undefined' && /-(US|CA|MX|PH|CL|CO|VE)$/i.test(navigator.language) ? 'letter' : 'a4'
}

const KEY = 'jazzbook.print'

export function loadPrintOptions(): PrintOptions {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PrintOptions>
    return { paper: o.paper === 'a4' || o.paper === 'letter' ? o.paper : defaultPaper(), size: o.size === 'large' ? 'large' : 'fit' }
  } catch {
    return { paper: defaultPaper(), size: 'fit' }
  }
}

export function savePrintOptions(o: PrintOptions) {
  try {
    localStorage.setItem(KEY, JSON.stringify(o))
  } catch {
    // private mode: the choice lasts this visit
  }
}
