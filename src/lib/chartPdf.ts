// A PDF of a chart, made on the device. Home Screen web apps on iPhone and iPad ignore
// window.print(), so there the chart goes to the share sheet as a file (Print, Save to Files).
import type { ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

/** canvas pixels per CSS pixel: 288 dpi on paper */
const SCALE = 3
const PT_PER_PX = 0.75
const MARGIN = 36 // half an inch

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** iPhone and iPad Home Screen apps: print does nothing there, but the share sheet takes a PDF */
export function sharesPdf(): boolean {
  try {
    return (navigator as Navigator & { standalone?: boolean }).standalone === true && !!navigator.canShare?.({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] })
  } catch {
    return false
  }
}

async function dataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/** the page's styles with the chord font inlined: an SVG image loads no files of its own */
async function pageCss(): Promise<string> {
  const out: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    const base = sheet.href ?? location.href
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSFontFaceRule)) {
        out.push(rule.cssText)
        continue
      }
      if (!rule.style.getPropertyValue('font-family').includes('Chart Sans')) continue
      let css = rule.cssText.replace(/font-display:\s*\w+/, 'font-display: block')
      for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) css = css.replace(m[0], `url("${await dataUrl(new URL(m[2], base).href)}")`)
      out.push(css)
    }
  }
  return out.join('\n')
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('chart image failed'))
    img.src = src
  })
}

/** US-style countries print on Letter, everyone else on A4 */
function pageSize(): [number, number] {
  return /-(US|CA|MX|PH|CL|CO|VE)$/i.test(navigator.language) ? [612, 792] : [595.28, 841.89]
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)

/** a PDF string for the document title: UTF-16 with a byte order mark, so any title survives */
function pdfText(s: string): string {
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

interface PdfImage {
  width: number
  height: number
  gray: boolean
  filter: 'FlateDecode' | 'DCTDecode'
  data: Uint8Array
}

/** one page with one image, placed at x, y (from the bottom left), w by h points */
export function onePagePdf(img: PdfImage, page: [number, number], at: [number, number, number, number], title: string): Blob {
  const n = (v: number) => (Math.round(v * 100) / 100).toString()
  const content = `q ${n(at[2])} 0 0 ${n(at[3])} ${n(at[0])} ${n(at[1])} cm /Im0 Do Q`
  const objects: (string | [string, Uint8Array])[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(page[0])} ${n(page[1])}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
    [
      `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /${img.filter} /Length ${img.data.length} >>`,
      img.data,
    ],
    [`<< /Length ${content.length} >>`, ascii(content)],
    `<< /Title ${pdfText(title)} /Producer (jazzbook.app) >>`,
  ]
  const parts: Uint8Array[] = [ascii('%PDF-1.4\n%\xB5\xB6\xB7\xB8\n')]
  let size = parts[0].length
  const offsets: number[] = []
  const push = (b: Uint8Array) => {
    parts.push(b)
    size += b.length
  }
  objects.forEach((o, i) => {
    offsets.push(size)
    if (typeof o === 'string') push(ascii(`${i + 1} 0 obj\n${o}\nendobj\n`))
    else {
      push(ascii(`${i + 1} 0 obj\n${o[0]}\nstream\n`))
      push(o[1])
      push(ascii('\nendstream\nendobj\n'))
    }
  })
  const xref = size
  push(
    ascii(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    ),
  )
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}

async function encode(canvas: HTMLCanvasElement): Promise<PdfImage> {
  const { width, height } = canvas
  if (typeof CompressionStream === 'function') {
    // lossless gray: the chart is black on white, and gray keeps the file small
    const px = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const gray = new Uint8Array(width * height)
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8
    const data = new Uint8Array(await new Response(new Blob([gray]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
    return { width, height, gray: true, filter: 'FlateDecode', data }
  }
  const jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('jpeg failed'))), 'image/jpeg', 0.95))
  return { width, height, gray: false, filter: 'DCTDecode', data: new Uint8Array(await jpeg.arrayBuffer()) }
}

/** Renders the chart (a ChartView element) off screen at print size and returns it as a one-page PDF. */
export async function chartPdf(chart: ReactElement, title: string): Promise<File> {
  const host = document.createElement('div')
  host.className = 'pdf-sheet'
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:900px;pointer-events:none'
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(chart))
    await document.fonts?.ready
    await nextFrame()
    await nextFrame()
    const el = host.querySelector<HTMLElement>('.chart')
    if (!el) throw new Error('no chart')
    const rect = el.getBoundingClientRect()
    const w = Math.ceil(rect.width)
    const h = Math.ceil(rect.height)
    const vars = ['--chord-font']
      .map((v) => `${v}:${getComputedStyle(el).getPropertyValue(v)}`)
      .join(';')
      .replace(/"/g, "'")
    const body = new XMLSerializer().serializeToString(el)
    const css = (await pageCss()).replace(/]]>/g, ']] >')
    // enlarged with CSS zoom, not an SVG viewBox: WebKit leaves positioned HTML out of SVG scaling
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w * SCALE}" height="${h * SCALE}">` +
      `<style><![CDATA[${css}]]></style>` +
      `<foreignObject x="0" y="0" width="${w * SCALE}" height="${h * SCALE}">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" class="pdf-sheet" style="${vars};width:${w}px;zoom:${SCALE}">${body}</div>` +
      `</foreignObject></svg>`
    const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
    await img.decode?.().catch(() => {})
    const canvas = document.createElement('canvas')
    canvas.width = w * SCALE
    canvas.height = h * SCALE
    const ctx = canvas.getContext('2d')!
    const draw = () => {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    // Safari can paint an SVG image before its fonts are ready; the second paint has them
    draw()
    await wait(120)
    draw()
    const image = await encode(canvas)
    const page = pageSize()
    const box = [page[0] - 2 * MARGIN, page[1] - 2 * MARGIN]
    const k = Math.min(1, box[0] / (w * PT_PER_PX), box[1] / (h * PT_PER_PX)) * PT_PER_PX
    const dw = w * k
    const dh = h * k
    const pdf = onePagePdf(image, page, [(page[0] - dw) / 2, page[1] - MARGIN - dh, dw, dh], title)
    const name = (title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Chart') + '.pdf'
    return new File([pdf], name, { type: 'application/pdf' })
  } finally {
    root.unmount()
    host.remove()
  }
}
