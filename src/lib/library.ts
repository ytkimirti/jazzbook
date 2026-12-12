// Assembles public/data/library.json: the decoded chord charts, the written exercises and the
// built-in playlists. Used by scripts/build-data.ts and checked by the tests.
import { EXERCISE_COMPOSER, EXERCISES } from '../data/exercises'
import { CURATED, type Entry } from '../data/playlists'
import { fnv } from './fnv'
import { serializeMusic } from './chart'
import { textToCells } from './textchart'

/** title, composer, style, key, transpose, music, groove, bpm, repeats, id */
export type Row = [string, string, string, string, number, string, string, number, number, string]

export interface LibraryPlaylist {
  id: string
  name: string
  songs: number[] // indexes into songs
  source?: string
  sourceLabel?: string
  note?: string
  about?: string[]
  sources?: { label: string; url: string }[]
}

export interface Library {
  v: number
  songs: Row[]
  playlists: LibraryPlaylist[]
}

/** stable id from title + composer, so saved favorites and edits survive library rebuilds */
export function builtinId(title: string, composer: string, used: Set<string>): string {
  let id = 'b' + fnv(`${title.toLowerCase()}|${composer.toLowerCase()}`)
  for (let n = 2; used.has(id); n++) id = 'b' + fnv(`${title.toLowerCase()}|${composer.toLowerCase()}|${n}`)
  used.add(id)
  return id
}

/** an exercise's chart as the chord chart token string */
export function exerciseMusic(chart: string): string {
  const { cells, errors } = textToCells(chart)
  if (errors.length) throw new Error(`chart tokens not understood: ${errors.join(' ')}`)
  return serializeMusic(cells)
}

// spellings the two sides write differently
const ALIASES: Record<string, string> = {
  inamellotone: 'inamellowtone',
  loveisheretostay: 'ourloveisheretostay',
  donothintillyouhearfromme: 'donothintilyouhearfromme',
}

/** ways a title may be written: with and without the words in brackets, no articles, no punctuation */
export function titleKeys(title: string): string[] {
  const t = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\bsaint\b/g, 'st')
  const clean = (s: string) => {
    const k = s
      .replace(/,\s*(the|a|an)\s*$/, '')
      .trim()
      .replace(/^(the|a|an)\s+/, '')
      .replace(/[^a-z0-9]/g, '')
    return ALIASES[k] ?? k
  }
  const out = [clean(t.replace(/[()]/g, ' ')), clean(t.replace(/\([^)]*\)/g, ' '))]
  return [...new Set(out.filter(Boolean))]
}

const lastName = (c: string) => c.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[\s,]+/).filter(Boolean)

/** the library row for a playlist entry: title first, the composer breaks ties, then the earliest (jazz) chart */
export function matchEntry(entry: Entry, songs: Row[], index: Map<string, number[]>): number | null {
  const [title, composer] = typeof entry === 'string' ? [entry, ''] : entry
  const keys = titleKeys(title)
  for (const k of keys) {
    const found = index.get(k)
    if (!found?.length) continue
    if (composer && found.length > 1) {
      const names = lastName(composer)
      const byComposer = found.filter((i) => lastName(songs[i][1]).some((n) => n.length > 2 && names.includes(n)))
      if (byComposer.length) return byComposer[0]
    }
    return found[0]
  }
  return null
}

/**
 * The library from decoded rows: the exercises are written again from src/data/exercises.ts and
 * the built-in playlists matched again from src/data/playlists.ts. Rows keep their order and ids.
 */
export function assembleLibrary(input: Row[]): { lib: Library; unmatched: { playlist: string; title: string }[] } {
  const songs = input.filter((r) => r[1] !== EXERCISE_COMPOSER)
  const used = new Set(songs.map((r) => r[9]))
  const index = new Map<string, number[]>()
  songs.forEach((r, i) => {
    for (const k of titleKeys(r[0])) index.set(k, [...(index.get(k) ?? []), i])
  })
  const playlists: LibraryPlaylist[] = []
  const exercises: number[] = []
  for (const e of EXERCISES) {
    exercises.push(songs.length)
    songs.push([e.title, EXERCISE_COMPOSER, e.style, e.key, 0, exerciseMusic(e.chart), e.groove, 0, 0, builtinId(e.title, EXERCISE_COMPOSER, used)])
  }
  playlists.push({ id: 'exercises', name: 'Exercises', songs: exercises })
  const unmatched: { playlist: string; title: string }[] = []
  for (const pl of CURATED) {
    const list: number[] = []
    for (const entry of pl.songs) {
      if (pl.take && list.length >= pl.take) break
      const i = matchEntry(entry, songs, index)
      if (i === null) unmatched.push({ playlist: pl.name, title: typeof entry === 'string' ? entry : entry[0] })
      else if (!list.includes(i)) list.push(i)
    }
    playlists.push({ id: pl.id, name: pl.name, songs: list, source: pl.source, sourceLabel: pl.sourceLabel, ...(pl.note && { note: pl.note }), ...(pl.about && { about: pl.about }), ...(pl.sources && { sources: pl.sources }) })
  }
  return { lib: { v: 1, songs, playlists }, unmatched }
}
