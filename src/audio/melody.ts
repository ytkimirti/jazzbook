import hits from '../data/melodyHits.json'
import { fnv } from '../lib/fnv'
import type { Song } from '../lib/ireal'
import type { MeasureInput } from './styles'

// One important eighth-note slot per marked written bar. Pin to the chart
// itself as well as the library ID: editing the form invalidates the map.
export function melodyCues(song: Song) {
  const cues: Record<string, number[]> = hits
  return new Map(cues[song.id + ':' + fnv(song.music)]?.map(n => [Math.floor(n / 16), n % 16]))
}

export const cueBeat = (slot: number, swing: number) => Math.floor(slot / 2) + (slot % 2 ? swing : 0)

// Catch a phrase entrance or accent by moving an existing stroke, never
// adding one. Keep the written harmony, pickups, and room for the next hit.
export function catchMelody(m: MeasureInput, times: number[], swing: number, minGap = 0) {
  if (m.cue == null) return
  const beat = cueBeat(m.cue, swing)
  const ch = m.chords.find(c => beat >= c.beat && beat < c.beat + c.beats)
  if (!ch?.chord) return
  const end = Math.min(m.beats, ch.beat + ch.beats)
  // Straight grooves can end with an eighth on the & of four. A swung
  // eighth is much shorter, so keep more room there and at cadences.
  const gap = Math.max(minGap, swing === .5 && !m.sectionEnd && !m.final ? .5 : .6)
  let index = -1
  let distance = 1.05
  for (const [i, t] of times.entries()) {
    if (t < ch.beat || t >= end || Math.abs(t - beat) >= distance) continue
    if (t !== beat) {
      if (t === ch.beat && ((m.first && t === 0) || !m.bass || m.sectionEnd || m.final)) continue
      if ((m.sectionEnd || m.final) && beat >= m.beats - 1) continue
      if (beat - (times[i - 1] ?? -Infinity) < gap || Math.min(end, times[i + 1] ?? end) - beat < gap) continue
    }
    distance = Math.abs(t - beat)
    index = i
  }
  if (index >= 0) return { index, beat }
}
