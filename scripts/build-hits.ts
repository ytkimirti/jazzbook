// Build the compact accent map offline. Inputs stay outside the app:
// sander-wood/autoharmonizer@2cb5862 dataset (zip -s 0 dataset.zip --out full.zip)
// python3 scripts/score-timing.py full.zip > /tmp/scores.jsonl
// bun scripts/build-hits.ts /tmp/scores.jsonl /path/to/lego/dist/data/melody-sources.json
// Second source: vpavlenko/lego@3d4725f (PSjazzEval and OpenBook imports).
import { buildMeasures, parseMusic, resolvedChords, expandForm } from '../src/lib/chart'
import { pitchClass } from '../src/lib/chords'
import { fnv } from '../src/lib/fnv'
import type { Library } from '../src/lib/library'

type Bar = [beats: number, roots: [number, string | null][], attacks: [number, number, boolean][]]
type Score = { title: string; bars: Bar[] }
const key = (s: string) => s.normalize('NFKD').toLowerCase().replace(/\([^)]*\)|[^a-z0-9 ]/g, '').trim()
  .replace(/^(the|a|an) | (the|a|an)$/g, '').replaceAll(' ', '')
const library: Library = await Bun.file('public/data/library.json').json()
const titles = new Set(library.songs.map(r => key(r[0])))
const scores = new Map<string, Score[]>()
function add(title: string, bars: Bar[]) {
  const k = key(title)
  if (!k || !titles.has(k)) return
  const matches = scores.get(k) ?? []
  matches.push({ title, bars })
  scores.set(k, matches)
}
const [xml, imports] = Bun.argv.slice(2)
if (!xml || !imports) throw Error('Usage: bun scripts/build-hits.ts scores.jsonl melody-sources.json')
for (const line of (await Bun.file(xml).text()).trim().split('\n')) add(...JSON.parse(line) as [string, Bar[]])
interface Source {
  title: string
  bars: number; barBeats: number; pickupBeats: number
  measures?: { start: number; duration: number }[]
  chords: { start: number; symbol: string }[]
  notes: { start: number; duration: number; velocity: number }[]
}
const data: { entries: Record<string, Source> } = await Bun.file(imports).json()
for (const s of Object.values(data.entries)) {
  const measures = s.measures ?? Array.from({ length: s.bars }, (_, i) => ({ start: i * s.barBeats + s.pickupBeats, duration: s.barBeats }))
  add(s.title, measures.map(({ start, duration }) => {
    const here = (n: { start: number }) => n.start >= start && n.start < start + duration
    return [duration, s.chords.filter(here).map(c => [c.start - start, c.symbol.match(/^[A-G][b#]?/)?.[0] ?? null]),
      s.notes.filter(here).map(n => [n.start - start, n.duration, n.velocity >= 115])]
  }))
}

// Compare roots at each half-bar, allowing a single transposition across
// the whole song. A title alone never identifies either the tune or its form.
function harmony(bars: Bar[]) {
  let root: number | null = null
  return bars.map(([beats, changes]) => {
    let i = 0
    const at = (beat: number) => {
      while (i < changes.length && changes[i][0] <= beat + .01) {
        const name = changes[i++][1]
        root = name ? pitchClass(name) : null
      }
      return root
    }
    const halves = [at(0), at(beats / 2)]
    at(Infinity)
    return halves
  })
}

function align(chart: Bar[], form: number[], source: Bar[]) {
  const a = harmony(chart), b = harmony(source)
  // Pick one transposition and one bar offset for the whole form. A later
  // section with similar chords must not supply isolated hits in an earlier one.
  const alignments = new Map<string, Map<number, { bar: number; weight: number }>>()
  const passes = new Map<number, number>()
  for (const m of form) passes.set(m, (passes.get(m) ?? 0) + 1)
  // Require 12 of 16 roots to agree, with both halves matching on each cue.
  const shifts = new Uint8Array(12)
  for (let i = 0; i <= form.length - 8; i++) {
    const window = form.slice(i, i + 8)
    if (new Set(window.flatMap(m => a[m]).filter(x => x !== null)).size < 3) continue
    for (let j = 0; j <= source.length - 8; j++) {
      shifts.fill(0)
      let shift = -1
      for (let k = 0; k < 8; k++) {
        const m = window[k]
        if (chart[m][0] !== source[j + k][0]) continue
        for (let h = 0; h < 2; h++) {
          const x = a[m][h], y = b[j + k][h]
          if (x === null || y === null) continue
          const diff = (x - y + 12) % 12
          if (++shifts[diff] === 12) shift = diff
        }
      }
      if (shift < 0) continue
      const weight = shifts[shift] - .01 * Math.abs(i - j)
      const id = `${shift}:${j - i}`
      const map = alignments.get(id) ?? new Map<number, { bar: number; weight: number }>()
      alignments.set(id, map)
      for (const [k, m] of window.entries()) {
        // Match playback positions separately until we know every pass agrees.
        if ((map.get(i + k)?.weight ?? 0) >= weight) continue
        if (chart[m][0] !== source[j + k][0]) continue
        if (a[m].every((x, h) => {
          const y = b[j + k][h]
          return x !== null && y !== null && (y + shift) % 12 === x
        })) map.set(i + k, { bar: j + k, weight })
      }
    }
  }
  let best = new Map<number, number[]>()
  let quality = 0
  for (const map of alignments.values()) {
    const value = [...map.values()].reduce((n, x) => n + x.weight, 0)
    if (value > quality) {
      quality = value
      best = new Map()
      for (const [pos, v] of map) {
        const m = form[pos]
        const bars = best.get(m) ?? []
        bars.push(v.bar)
        best.set(m, bars)
      }
      for (const [m, bars] of best) if (bars.length !== passes.get(m)) best.delete(m)
    }
  }
  return { matches: best, quality }
}

// A sustained offbeat, a marked accent or an entrance after silence is
// worth catching. Passing eighths, triplets and ties aren't new cues.
function cues(chart: Bar[], score: Score, matches: Map<number, number[]>) {
  // A continuation is not silence before the first new attack in a bar.
  let held = 0
  const heldUntil = score.bars.map(([beats, , notes]) => {
    const start = held
    for (const [t, duration] of notes) held = Math.max(held, t + duration)
    held = beats ? Math.max(0, held - beats) : 0
    return start
  })
  function accents(j: number) {
    const slots = new Map<number, number>()
    const [beats, , notes] = score.bars[j]
    let end = heldUntil[j]
    for (const [i, [t, duration, marked]] of notes.entries()) {
      const rest = Math.max(0, t - end)
      end = t + duration
      const slot = Math.round(t * 2)
      if (slot < 0 || slot >= beats * 2 || Math.abs(slot / 2 - t) > .02) continue
      // A new phrase can also enter after a long hold without a rest,
      // as on beat two of the second bar of Autumn Leaves.
      const entrance = i === 0 && heldUntil[j] >= 1 && duration >= 1
      const sync = slot % 2 && duration >= 1
      const release = (notes[i + 1]?.[0] ?? beats) - end >= .5 && i > 0
      if (!marked && !sync && !release && !entrance && rest < .5 && duration < 2) continue
      const priority = (marked ? 4 : 0) + (sync ? 3 : 0) + (release || entrance ? 1 : 0) + Math.min(rest, 1) + Math.min(duration, 2) / 2
      slots.set(slot, priority)
    }
    return slots
  }
  const options = []
  // The player addresses a written bar, so an accent must be important
  // on every occurrence, including the return after a bridge.
  for (const [m, bars] of matches) {
    const passes = bars.map(accents)
    for (const slot of passes[0].keys()) {
      const priority = Math.min(...passes.map(pass => pass.get(slot) ?? 0))
      if (priority > 0) options.push({ m, slot, priority })
    }
  }
  const selected = new Map<number, number>()
  for (const { m, slot } of options.sort((a, b) => b.priority - a.priority || a.m - b.m)) {
    if (selected.has(m) || (selected.has(m - 1) && selected.get(m - 1)! >= 2 * chart[m - 1][0] - 2 && slot < 2)) continue
    if (selected.has(m + 1) && selected.get(m + 1)! < 2 && slot >= 2 * chart[m][0] - 2) continue
    selected.set(m, slot)
    if (selected.size >= Math.ceil(matches.size / 2)) break
  }
  return [...selected].sort(([a], [b]) => a - b).map(([m, slot]) => m * 16 + slot)
}

const output: Record<string, number[]> = {}
for (const [title, , , , , music, , , , id] of library.songs) {
  const candidates = scores.get(key(title))
  if (!candidates) continue
  const ms = buildMeasures(parseMusic(music))
  const chart: Bar[] = ms.map(m => [['24', '34', '44', '54'].includes(m.time) ? m.beats : -1,
    resolvedChords(ms, m.index).map(c => [c.beat, c.chord?.root ?? null]), []])
  const written = ms.map(m => m.index)
  const played = expandForm(ms, { first: true, last: true })
  let best = 0
  for (const score of candidates) {
    // Do not fall back to the first pass of a through-written score when
    // later passes disagree. A compressed score has just one set of bars.
    const form = Math.abs(score.bars.length - played.length) < Math.abs(score.bars.length - written.length) ? played : written
    const { matches, quality } = align(chart, form, score.bars)
    if (matches.size < Math.max(6, chart.length * .35) || quality <= best) continue
    const hits = cues(chart, score, matches)
    if (hits.length < 2) continue
    output[id + ':' + fnv(music)] = hits
    best = quality
  }
}
await Bun.write('src/data/melodyHits.json', JSON.stringify(output).replaceAll('],', '],\n') + '\n')
console.log(`${scores.size} candidate titles, ${Object.keys(output).length} matched charts`)
