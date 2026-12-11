import { useMemo } from 'react'
import { chordIntervals, chordLabel, pitchClass, voiceChord, type Chord } from '../lib/chords'
import { frettedNotes, GUITAR, jazzFretting, jazzTones, type GuitarVoicings } from '../lib/guitar'

const UKE = [67, 60, 64, 69] // G C E A (re-entrant)

const fretCache = new Map<string, (number | null)[] | null>()

/**
 * A playable fretting: on guitar a closed jazz shape unless `voicings` is 'open', otherwise
 * every string fretted, muted or open, max 4-fret stretch.
 */
export function findFretting(chord: Chord, tuning: number[], voicings: GuitarVoicings = 'open'): (number | null)[] | null {
  if (tuning.length === 6 && voicings === 'jazz') {
    const jazz = jazzFretting(chord)
    if (jazz) return jazz
  }
  const key = `${tuning.length}:${chord.root}${chord.quality}/${chord.bass ?? ''}`
  if (fretCache.has(key)) return fretCache.get(key)!
  const r = searchFretting(chord, tuning)
  fretCache.set(key, r)
  return r
}

function searchFretting(chord: Chord, tuning: number[]): (number | null)[] | null {
  if (chord.root === 'W' && !chord.bass) return null
  const root = pitchClass(chord.root === 'W' ? chord.bass! : chord.root)
  const pcs = chordIntervals(chord.quality).map((x) => (x + root) % 12)
  const bass = chord.bass ? pitchClass(chord.bass) : root
  // Keep the named extension even on four strings. The fifth can give way.
  const essential = new Set([root, ...jazzTones(chord.quality).must.map((n) => (n + root) % 12)])
  if (!pcs.includes(bass)) pcs.push(bass)
  const guitar = tuning.length === 6
  let best: (number | null)[] | null = null
  let bestScore = -Infinity
  for (let pos = 0; pos <= 10; pos++) {
    // candidates per string
    const opts = tuning.map((open) => {
      const o: (number | null)[] = guitar ? [null] : []
      for (let f = pos === 0 ? 0 : pos; f <= pos + 3; f++) if (pcs.includes((open + f) % 12)) o.push(f)
      if (pos > 0 && pcs.includes(open % 12)) o.push(0)
      return o.length ? o : [null]
    })
    // brute force
    const walk = (s: number, cur: (number | null)[]) => {
      if (s === tuning.length) {
        const notes = cur.map((f, k) => (f === null ? null : tuning[k] + f))
        const sounding = notes.filter((n): n is number => n !== null)
        if (sounding.length < Math.min(3, tuning.length)) return
        const lowest = Math.min(...sounding)
        const covered = new Set(sounding.map((n) => n % 12))
        let score = 0
        if (lowest % 12 === bass) score += 12
        else if (guitar) return
        for (const e of essential) if (covered.has(e)) score += 5
        else score -= 9
        score += covered.size * 2 + sounding.length * 1.2
        // muted strings only at the low side for guitar
        let seenNote = false
        for (const f of cur) {
          if (f === null && seenNote) score -= 6
          if (f !== null) seenNote = true
        }
        const fretted = cur.filter((f): f is number => f !== null && f > 0)
        if (fretted.length) {
          const span = Math.max(...fretted) - Math.min(...fretted)
          if (span > 3) return
          score -= span * 0.8
          score -= Math.min(...fretted) * 0.35
        }
        if (fretted.length > 4 && guitar) {
          // needs a barre: only ok if the min fret appears on multiple strings
          const min = Math.min(...fretted)
          if (cur.filter((f) => f === min).length < 2) return
        }
        if (score > bestScore) {
          bestScore = score
          best = [...cur]
        }
        return
      }
      for (const f of opts[s]) {
        cur.push(f)
        walk(s + 1, cur)
        cur.pop()
      }
    }
    walk(0, [])
  }
  return best
}

function Fretboard({ frets, tuning, leftHanded }: { frets: (number | null)[] | null; tuning: number[]; leftHanded?: boolean }) {
  if (!frets) return <div className="diagram-empty">—</div>
  const strings = tuning.length
  const fretted = frets.filter((f): f is number => f !== null && f > 0)
  const min = fretted.length ? Math.min(...fretted) : 1
  const max = Math.max(...(fretted.length ? fretted : [1]))
  const start = max <= 4 ? 1 : min
  // four frets, five for the rare jazz shape that reaches that far
  const rows = Math.max(4, max - start + 1)
  const bottom = 18 + rows * 20
  const W = 20 + (strings - 1) * 16
  // left-handed: the mirror image, lowest string on the right
  const sx = (s: number) => 10 + (leftHanded ? strings - 1 - s : s) * 16
  const fy = (f: number) => 18 + (f - start + 0.5) * 20
  return (
    // symmetric side margins, so the grid sits centered and the fret number fits in the right one, clear of a dot on the edge string
    <svg className="fretboard" viewBox={`-16 0 ${W + 32} ${bottom + 8}`}>
      {start === 1 ? <rect x={10} y={16} width={(strings - 1) * 16} height={3} /> : <text x={10 + (strings - 1) * 16 + 16} y={fy(start) + 4} className="fret-num">{start}</text>}
      {Array.from({ length: rows + 1 }, (_, k) => (
        <line key={k} x1={sx(0)} x2={sx(strings - 1)} y1={18 + k * 20} y2={18 + k * 20} />
      ))}
      {Array.from({ length: strings }, (_, s) => (
        <line key={s} x1={sx(s)} x2={sx(s)} y1={18} y2={bottom} />
      ))}
      {frets.map((f, s) =>
        f === null ? (
          <text key={s} x={sx(s)} y={12} className="mute">×</text>
        ) : f === 0 ? (
          <circle key={s} cx={sx(s)} cy={9} r={4} className="open" />
        ) : (
          <circle key={s} cx={sx(s)} cy={fy(f)} r={6} className="dot" />
        ),
      )}
    </svg>
  )
}

export function Keyboard({ chords, bass = null, lo = 48, hi = 76 }: { chords: number[]; bass?: number | null; lo?: number; hi?: number }) {
  const white: { midi: number; x: number }[] = []
  const black: { midi: number; x: number }[] = []
  const ww = 12
  for (let midi = lo; midi <= hi; midi++) {
    const x = white.length * ww
    if ([1, 3, 6, 8, 10].includes(midi % 12)) black.push({ midi, x: x - ww * 0.38 })
    else white.push({ midi, x })
  }
  const on = (midi: number) => (chords.includes(midi) ? ' on' : '') + (bass === midi ? ' bass-on' : '')
  return (
    <svg className="keyboard" viewBox={`0 0 ${white.length * ww} 60`} aria-hidden="true">
      {white.map(({ midi, x }) => (
        <rect key={midi} x={x} y={0} width={ww - 1} height={58} className={`key white${on(midi)}`} />
      ))}
      {black.map(({ midi, x }) => (
        <rect key={midi} x={x} y={0} width={ww * 0.72} height={36} className={`key black${on(midi)}`} />
      ))}
    </svg>
  )
}

export function pianoNotes(chord: Chord): number[] {
  const notes = voiceChord(chord, null, true)
  if (!chord.bass) return notes
  const bass = 36 + pitchClass(chord.bass)
  return [bass, ...notes]
}

/** A chord diagram; clicking it plays the notes it shows (MIDI, as written). */
export function ChordDiagram({ chord, kind, leftHanded, voicings, onPlay }: { chord: Chord; kind: 'piano' | 'guitar' | 'ukulele'; leftHanded?: boolean; voicings?: GuitarVoicings; onPlay?: (notes: number[]) => void }) {
  const tuning = kind === 'guitar' ? GUITAR : UKE
  const frets = useMemo(() => (kind === 'piano' ? null : findFretting(chord, tuning, voicings)), [kind, chord, tuning, voicings])
  const notes = useMemo(() => (kind === 'piano' ? pianoNotes(chord) : frets ? frettedNotes(frets, tuning) : []), [kind, chord, frets, tuning])
  return (
    <button className="diagram" onClick={() => onPlay?.(notes)} title="Play chord">
      <div className="diagram-name">{chordLabel(chord)}</div>
      {kind === 'piano' ? <Keyboard chords={notes} lo={chord.bass ? 36 : 48} /> : <Fretboard frets={frets} tuning={tuning} leftHanded={leftHanded} />}
    </button>
  )
}
