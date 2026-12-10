import { describe, expect, test } from 'bun:test'
import { parseMusic } from './chart'
import { chartRows, layoutPrint, PAPERS, type Paper, type PrintSize } from './printLayout'

const lib = (await Bun.file(new URL('../../public/data/library.json', import.meta.url)).json()) as { songs: (string | number)[][] }
const charts = lib.songs.map((r) => ({ title: r[0] as string, head: { title: r[0] as string, composer: r[1] as string }, cells: parseMusic(r[5] as string) }))

describe('print layout over the whole library', () => {
  for (const paper of Object.keys(PAPERS) as Paper[])
    for (const size of ['fit', 'large'] as PrintSize[])
      test(`${paper} ${size}`, () => {
        const large = (PAPERS[paper].w - 80) / 17.5
        let onePage = 0
        for (const { title, head, cells } of charts) {
          const { cell, pages } = layoutPrint(cells, { paper, size }, head)
          const rows = chartRows(cells).length
          // every row on exactly one page, in order, and no empty page
          expect(pages[0][0], title).toBe(0)
          expect(pages[pages.length - 1][1], title).toBe(rows)
          pages.forEach(([a, b], i) => {
            if (rows) expect(b, title).toBeGreaterThan(a)
            if (i) expect(a, title).toBe(pages[i - 1][1])
          })
          expect(cell, title).toBeLessThanOrEqual(large + 1e-9)
          expect(cell, title).toBeGreaterThanOrEqual(large * 0.62 - 1e-9)
          if (size === 'large') expect(cell).toBe(large)
          // fit never takes more pages than large
          if (size === 'fit') expect(pages.length, title).toBeLessThanOrEqual(layoutPrint(cells, { paper, size: 'large' }, head).pages.length)
          if (pages.length === 1) onePage++
        }
        // fit puts nearly every tune on one page
        if (size === 'fit') expect(onePage / charts.length).toBeGreaterThan(0.99)
      })
})

test('a long title or composer takes more room on the page', () => {
  const cells = charts.find((c) => c.title === 'Street Life')!.cells
  const short = layoutPrint(cells, { paper: 'a4', size: 'fit' }, { title: 'Blues', composer: 'Me' })
  const long = layoutPrint(cells, { paper: 'a4', size: 'fit' }, { title: 'A Very Long Title That Wraps Onto A Second Line On Paper', composer: 'Somebody With A Long Name (And Another Long Name)' })
  expect(long.cell).toBeLessThan(short.cell)
})
