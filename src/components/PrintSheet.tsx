// Print / PDF: paper and size, a preview of the pages, then the browser's print or a PDF file.
import { useState } from 'react'
import { chartPdf } from '../lib/chartPdf'
import { PAPERS, type Paper, type PrintOptions, type PrintSize } from '../lib/printLayout'
import { saveFile, sharesFiles } from '../lib/saveFile'
import { PrintPages, PrintPreview, usePrintLayout, type PrintChart } from './PrintPages'

const SIZES: { id: PrintSize; name: string; hint: string }[] = [
  { id: 'fit', name: 'Fit to page', hint: 'Fits the whole chart on one page when it can.' },
  { id: 'large', name: 'Large', hint: 'Biggest chords; a long chart goes on to a second page.' },
]

export function PrintSheet({ chart, opts, onOpts, onToast }: { chart: PrintChart; opts: PrintOptions; onOpts: (o: PrintOptions) => void; onToast: (text: string) => void }) {
  const layout = usePrintLayout(chart, opts)
  const [busy, setBusy] = useState(false)
  // Home Screen apps on iPhone and iPad can't print or download: the PDF goes to the share sheet
  const shareOnly = sharesFiles('application/pdf')
  const n = layout.pages.length
  const makePdf = async () => {
    setBusy(true)
    try {
      const file = await chartPdf(<PrintPages chart={chart} opts={opts} layout={layout} />, opts.paper, chart.song.title)
      await saveFile(file, { label: 'PDF ready', title: chart.song.title })
    } catch {
      onToast('Could not make the PDF')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="print-sheet">
      <div className="print-opts">
        <span>Paper</span>
        <div className="seg-group">
          {(Object.keys(PAPERS) as Paper[]).map((p) => (
            <button key={p} className={opts.paper === p ? 'on' : ''} aria-pressed={opts.paper === p} onClick={() => onOpts({ ...opts, paper: p })}>
              {PAPERS[p].name}
            </button>
          ))}
        </div>
        <span>Size</span>
        <div className="seg-group">
          {SIZES.map((z) => (
            <button key={z.id} className={opts.size === z.id ? 'on' : ''} aria-pressed={opts.size === z.id} onClick={() => onOpts({ ...opts, size: z.id })}>
              {z.name}
            </button>
          ))}
        </div>
      </div>
      <p className="muted">
        {SIZES.find((z) => z.id === opts.size)!.hint} This chart: {n === 1 ? '1 page' : `${n} pages`}. Chord names and instrument follow Settings.
      </p>
      <div className="print-actions">
        {!shareOnly && (
          <button className="btn primary" onClick={() => window.print()}>
            Print…
          </button>
        )}
        <button className={`btn${shareOnly ? ' primary' : ''}`} disabled={busy} onClick={() => void makePdf()}>
          {busy ? 'Making the PDF…' : shareOnly ? 'Share PDF' : 'Download PDF'}
        </button>
      </div>
      <PrintPreview chart={chart} opts={opts} layout={layout} />
    </div>
  )
}
