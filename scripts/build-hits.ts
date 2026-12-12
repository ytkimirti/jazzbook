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

// Start at the first full bar. Never search for a better offset later in
// the tune: a return often has the same chords but a different melody.
function align(chart: Bar[], played: number[], source: Bar[]) {
  const start = source.findIndex(([beats, roots]) => beats >= chart[0][0] && roots.some(([, root]) => root))
  const a = harmony(chart), b = harmony(source)
  const written = chart.map((_, i) => i)
  const forms = played.every((m, i) => m === i) && played.length === written.length ? [played] : [played, written]
  // Compare harmony, not score length. On a tie prefer the expanded form:
  // an unconfirmed return must not inherit the first pass’s cue.
  let best = 0
  let matches = new Map<number, number[]>()
  if (start < 0) return matches
  for (const form of forms) for (let shift = 0; shift < 12; shift++) {
    const agreement = form.map((m, i) => {
      const j = i + start
      if (chart[m][0] !== source[j]?.[0]) return 0
      return a[m].filter((x, h) => {
        const y = b[j][h]
        return x !== null && y !== null && (y + shift) % 12 === x
      }).length
    })
    // Anchor the key before scoring later sections. A displaced cycle of
    // fifths can otherwise look like an exact match in a different key.
    if (agreement.slice(0, 8).reduce((n, x) => n + x, 0) <= 8) continue
    // Require a diverse eight-bar context with at least 12 of 16 roots
    // agreeing, and both halves of the accented bar matching exactly.
    const confirmed = new Set<number>()
    for (let i = 0; i <= form.length - 8; i++) {
      if (agreement.slice(i, i + 8).reduce((n, x) => n + x, 0) < 12) continue
      if (new Set(form.slice(i, i + 8).flatMap(m => a[m]).filter(x => x !== null)).size < 3) continue
      for (let k = i; k < i + 8; k++) if (agreement[k] === 2) confirmed.add(k + start)
    }
    if (confirmed.size <= best) continue
    best = confirmed.size
    matches = new Map()
    for (const [i, m] of form.entries()) {
      const bars = matches.get(m) ?? []
      bars.push(i + start)
      matches.set(m, bars)
    }
    for (const [m, bars] of matches) if (!bars.every(j => confirmed.has(j))) matches.delete(m)
  }
  return matches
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
  const played = expandForm(ms, { first: true, last: true })
  let best = 0
  for (const score of candidates) {
    const matches = align(chart, played, score.bars)
    if (matches.size < Math.max(6, chart.length * .35) || matches.size <= best) continue
    const hits = cues(chart, score, matches)
    if (hits.length < 2) continue
    output[id + ':' + fnv(music)] = hits
    best = matches.size
  }
}
await Bun.write('src/data/melodyHits.json', JSON.stringify(output).replaceAll('],', '],\n') + '\n')
console.log(`${scores.size} candidate titles, ${Object.keys(output).length} matched charts`)
