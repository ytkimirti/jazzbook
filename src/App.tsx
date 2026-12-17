import { recorder } from './record/recorder'
import { lazy, Suspense } from 'react'
import { Changelog } from './components/Changelog'
import { PracticeMenu, QuickStart, Presets, tools, useKeepAwake, type Tool } from './components/Practice'
import { PracticeLog, usePracticeTracking, useRecentPractice } from './components/PracticeLog'
import { BandLinks, readBandLink } from './components/BandLinks'
import { Stage } from './components/Stage'
import type { BandSession } from './lib/bandLink'
import { matchingProgression } from './lib/harmony'
import { flushSync } from 'react-dom'
import { Fragment, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react'
import { barPosition, DEFAULT_SETTINGS, formOrder, player, type PlaySettings } from './audio/engine'
import { composing, moveIndex, searchNavigation, searchResultIndex, useDialogFocus, useMenuKeys } from './components/keyboard'
import { effectiveTempo, resolveStyle } from './audio/engine'
import { AccountSettings } from './components/AccountSettings'
import { ChartView } from './components/ChartView'
import { ChordDiagram } from './components/ChordDiagram'
import { FloatingDiagrams } from './components/FloatingDiagrams'
import { Editor } from './components/Editor'
import { ForumResults, libraryTitles } from './components/ForumSearch'
import { canInstall, InstallHint, installLabel, shouldAutoShow } from './components/InstallHint'
import { PlayerPanel, Transport, usePlayerState } from './components/PlayerPanel'
import { LiveVoicing, SectionCue } from './components/PracticeDisplay'
import { useLayout, useOnScreen, usePaneWidth } from './components/layout'
import { PlaylistMenu, SUGGESTED_PLAYLIST } from './components/PlaylistMenu'
import { PrintRoot, type PrintChart } from './components/PrintPages'
import { PrintSheet } from './components/PrintSheet'
import { SongPicker } from './components/SongPicker'
import { filterSongs, SongList, SONGS_MIME, sortSongs, type SelectMods } from './components/SongList'
import { deleteSongTakes, RecordLayer, songTakeCount, useRecordSetupOpen } from './components/Record'
import { buildMeasures, parseMusic, resolvedChords } from './lib/chart'
import { TRANSPOSING, chordLabel, displayChord, instrumentShift, prettyNote, transposeKey, type Chord, type Instrument } from './lib/chords'
import { loadPrintOptions, savePrintOptions, type PrintOptions } from './lib/printLayout'
import { encodeLink, findLinks, newId, parseLink, parseLinks, type ParsedLink, type Song } from './lib/ireal'
import { useAccount } from './sync/account'
import {
  addToPlaylist,
  allSongs,
  createPlaylist,
  deleteForever,
  deletePlaylist,
  duplicatePlaylist,
  getState,
  flushPersist,
  init,
  importSongs, prepareImport, saveData,
  markViewed,
  movePlaylistSong,
  removeFromPlaylist,
  renamePlaylist,
  resetSongPrefs,
  restorePlaylist,
  restoreSong,
  revertSong,
  saveSong,
  SongConflict,
  songById,
  playlistName,
  restorePlaylistSongs,
  setPrefs,
  setSongPrefs,
  toggleFavorite,
  trashSong,
  useSong,
  useStore,
  type AppPrefs,
  type Playlist,
  type SongPrefs,
} from './state/store'

type ListId = 'all' | 'viewed' | 'imported' | 'edited' | 'mine' | 'favorites' | 'trash' | `pl:${string}`

interface Route {
  list: ListId
  song: string | null
  edit: boolean
}

function parseHash(): Route {
  const p = new URLSearchParams(location.hash.slice(1))
  return { list: (p.get('l') as ListId) || 'all', song: p.get('s'), edit: p.get('e') === '1' }
}
function routeHash(r: Route): string {
  const p = new URLSearchParams()
  if (r.list !== 'all') p.set('l', r.list)
  if (r.song) p.set('s', r.song)
  if (r.edit) p.set('e', '1')
  const s = p.toString()
  return s ? '#' + s : '#'
}

function useRoute(dirty: { current: boolean | 'saving' }): [Route, (r: Partial<Route>, replace?: boolean) => void] {
  const [route, setRoute] = useState(parseHash)
  useEffect(() => {
    const h = (event: HashChangeEvent) => {
      if (dirty.current === 'saving' || (dirty.current && !confirm('Discard your changes?'))) {
        history.pushState({ app: true, edit: true }, '', event.oldURL)
        return
      }
      dirty.current = false
      setRoute(parseHash())
    }
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [])
  const go = useCallback((r: Partial<Route>, replace = false) => {
    const next = { ...parseHash(), ...r }
    const hash = routeHash(next)
    // mark entries we pushed, so Back only goes back inside the app
    const st = { app: true, edit: !!next.edit }
    if (replace) history.replaceState({ ...(history.state ?? {}), edit: !!next.edit }, '', hash)
    else history.pushState(st, '', hash)
    setRoute(next)
  }, [])
  return [route, go]
}

interface Menu {
  x: number
  y: number
  /** the song row the menu belongs to: it stays highlighted while the menu is open */
  songId?: string
  /** `group`: a heading (and a line, past the first) above the item; `sep`: just the line */
  items: { label: string; action: () => void; danger?: boolean; group?: string; sep?: boolean }[]
}

interface Toast {
  text: string
  undo?: () => void
}

// the built-in lists before the curated ones, by their old ids bp0, bp1…, and the list that replaces each
const OLD_BUILTIN: [name: string, now: string | null][] = [
  ['Jazz Standards', 'top-100'],
  ['Brazilian', null],
  ['Latin', null],
  ['Blues', null],
  ['Pop', null],
  ['Country', null],
]

const HarmonyLab=lazy(()=>import('./components/HarmonyLab').then(m=>({default:m.HarmonyLab})))
const GuitarTrainer=lazy(()=>import('./components/GuitarTrainer').then(m=>({default:m.GuitarTrainer})))
const SheetMusic=lazy(()=>import('./components/SheetMusic').then(m=>({default:m.SheetMusic})))

const DIAGRAM_MODES = ['off', 'piano', 'guitar', 'ukulele', 'live'] as const
const DIAGRAM_LABELS = { off: 'Off', piano: 'Piano', guitar: 'Guitar', ukulele: 'Ukulele', live: 'Live voicing' }

function songSettings(song: Song | undefined, saved: SongPrefs | undefined, play: PlaySettings) {
  return {
    tempo: saved?.tempo ?? 0,
    transpose: saved?.transpose ?? song?.transpose ?? 0,
    style: saved?.style ?? '',
    repeats: saved?.repeats ?? (song?.repeats || play.repeats || 3),
  }
}

export default function App() {
  const ready = useStore((s) => s.ready)
  const loadError = useStore((s) => s.loadError)
  const user = useStore((s) => s.user)
  const prefs = useStore((s) => s.prefs)
  const builtinPlaylists = useStore((s) => s.builtinPlaylists)
  const saveError = useStore((s) => s.saveError)
  const dirty = useRef<boolean | 'saving'>(false)
  const [route, go] = useRoute(dirty)
  // Back and Forward can revisit the same hash with a different draft.
  const currentRoute = useRef(route)
  currentRoute.current = route
  const [query, setQuery] = useState('')
  // Browsing matches must not change the chart or interrupt a playing song.
  const [searchIndex, setSearchIndex] = useState<number | null>(null)
  const queryRef = useRef(query)
  queryRef.current = query
  const [menu, setMenu] = useState<Menu | null>(null)
  const [dialog, setDialog] = useState<null | Tool | 'keys' | 'import' | 'settings' | 'share' | 'about' | 'print'>(null)
  // signed in on a device holding another account's data: nothing syncs until the user decides, in Settings
  const switching = !!useAccount().switching
  useEffect(() => {
    if (switching) setDialog('settings')
  }, [switching])
  const [libraryHidden, setLibraryHidden] = useState(false)
  const [toast, setToastState] = useState<Toast | null>(null)
  const setToast = useCallback((text: string, undo?: () => void) => setToastState(text ? { text, undo } : null), [])
  const [installOpen, setInstallOpen] = useState(false)
  const layout = useLayout()
  const { wide, tier, overlay, closeOverlay } = layout
  // a sheet opens on its own: the drawer it was opened from closes behind it
  useEffect(() => {
    if (dialog && dialog !== 'about') closeOverlay()
  }, [dialog, closeOverlay])
  const sidebarDialog = useDialogFocus<HTMLElement>('.nav-item.on', overlay === 'sidebar')
  const playerDialog = useDialogFocus<HTMLElement>('.sheet-done', overlay === 'player')
  // the record setup replaces the player sheet instead of stacking on top of it
  const recordSetup = useRecordSetupOpen()
  useEffect(() => {
    if (!recordSetup) return
    if (overlay === 'player') closeOverlay()
    setDialog((d) => (d === 'about' ? null : d))
  }, [recordSetup, overlay, closeOverlay])
  // the docked sidebar and the song list are as wide as the user drags them
  const sidebarW = usePaneWidth('sidebar', 180, 380)
  // at most half of the room it shares with the chart, so a width saved on a big screen leaves the chart room on a laptop
  const libraryW = usePaneWidth('library', 340, 1000, 0.5)
  // playlist being renamed in its header; the add-songs picker; the add-to-playlist popover
  const [renaming, setRenaming] = useState<string | null>(null)
  const [picker, setPicker] = useState<string | null>(null) // playlist id
  const [plMenu, setPlMenu] = useState<{ ids: string[]; x: number; y: number } | null>(null)
  // the chord diagrams menu, under its toolbar button
  const [diagramMenu, setDiagramMenu] = useState<{ x: number; y: number } | null>(null)
  const diagramBtn = useRef<HTMLButtonElement>(null)
  // songs picked with Cmd/Ctrl/Shift click, and where a Shift range starts
  const [multi, setMulti] = useState<Set<string>>(() => new Set())
  const [cursor, setCursor] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<string | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const song = useSong(route.song)
  const ps = usePlayerState()
  const recent = useRecentPractice()
  const [session, setSession] = useState<BandSession | null>(null)
  const [received, setReceived] = useState(false)
  const [progression, setProgression] = useState('Dm7 G7 Cmaj7')
  const [stageStart, setStageStart] = useState(0)
  const closeTool = () => {
    if (received) {
      setReceived(false)
      go({list:'all', song:null, edit:false}, true)
    }
    setSession(null)
    setStageStart(0)
    setDialog(null)
  }
  useEffect(() => {
    if (!ready || switching || route.edit) return
    if (!location.hash.startsWith('#band=')) {
      if (received) { setReceived(false); setSession(null); setDialog(null) }
      return
    }
    const shared = readBandLink(location.hash,getState().builtin)
    if (!shared) { setToast('Incomplete band link. Ask for a new copy.'); return }
    player.stop()
    setSession(shared)
    setStageStart(0)
    setReceived(true)
    setDialog('stage')
  }, [ready, route, switching, received, setToast])

  // theme
  useEffect(() => {
    const light = matchMedia('(prefers-color-scheme: light)')
    const update = () => {
      const t = prefs.theme === 'auto' ? (light.matches ? 'light' : 'dark') : prefs.theme
      document.documentElement.dataset.theme = t
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'light' ? '#f4f4f2' : '#1e1e1e')
    }
    update()
    if (prefs.theme !== 'auto') return
    light.addEventListener('change', update)
    return () => light.removeEventListener('change', update)
  }, [prefs.theme])

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToastState(null), toast.undo ? 5000 : 2500)
      return () => clearTimeout(t)
    }
  }, [toast])

  // handle shared links: #import=<irealb link>
  useEffect(() => {
    if (!ready) return
    const run = () => {
      const m = /^#import=(.*)$/s.exec(location.hash)
      if (!m) return
      try {
        const link = decodeURIComponent(m[1])
        const { name, songs } = parseLink(link)
        if (!songs.length) throw new Error('Empty link')
        const ids = importSongs(songs, name)
        go({ list: 'imported', song: ids[0] ?? null }, true)
        setToast(`Imported ${songs.length} song${songs.length === 1 ? '' : 's'}`)
      } catch {
        go({ list: 'all', song: null, edit: false }, true)
        setToast('Could not read the shared link')
      }
    }
    run()
    window.addEventListener('hashchange', run)
    return () => window.removeEventListener('hashchange', run)
  }, [ready, go])

  // links to the built-in lists from before the curated ones (#l=pl:bp<n>): the closest list now, and say so
  useEffect(() => {
    if (!ready) return
    const m = /^pl:bp(\d+)$/.exec(route.list)
    if (!m || builtinPlaylists.some((p) => p.id === m[0].slice(3)) || getState().user.playlists.some((p) => p.id === m[0].slice(3))) return
    const old = OLD_BUILTIN[Number(m[1])]
    const now = old?.[1] && builtinPlaylists.find((p) => p.id === old[1])
    go({ list: now ? `pl:${now.id}` : 'all' }, true)
    setToast(old ? (now ? `“${old[0]}” is now “${now.name}”` : `The “${old[0]}” list is gone, showing All Songs`) : 'That list is gone, showing All Songs')
  }, [ready, route.list, builtinPlaylists, go, setToast])

  // freeze the Last Viewed order while browsing it, so arrow keys don't bounce
  const viewedSnapshot = useMemo(() => (route.list === 'viewed' ? { ...getState().user.viewed } : null), [route.list, ready])

  const lists = useMemo(() => {
    const all = allSongs().filter((s) => !user.deleted[s.id])
    const trash = user.trash
    const live = all.filter((s) => !trash[s.id])
    const liveMap = new Map(live.map((s) => [s.id, s]))
    const byTime = (rec: Record<string, number>) =>
      Object.entries(rec)
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => liveMap.get(id))
        .filter((s): s is Song => !!s)
    const counts = {
      favorites: byTime(user.favorites).length,
      viewed: Math.min(100, byTime(user.viewed).length),
      imported: byTime(user.imported).length,
      edited: byTime(user.edited).length,
      mine: live.filter((s) => !s.id.startsWith('b')).length,
      trash: all.filter((s) => user.trash[s.id]).length,
    }
    return { all, live, byTime, counts }
  }, [user])

  const currentList: { songs: Song[]; sorted: boolean; title: string; playlist?: string; builtinPl?: boolean; source?: string; sourceLabel?: string; pl?: Playlist } = useMemo(() => {
    const { live, all, byTime } = lists
    const l = route.list
    if (l === 'viewed') return { songs: byTime(viewedSnapshot ?? user.viewed).slice(0, 100), sorted: false, title: 'Last Viewed' }
    if (l === 'imported') return { songs: byTime(user.imported), sorted: false, title: 'Last Imported' }
    if (l === 'edited') return { songs: byTime(user.edited), sorted: false, title: 'Last Edited' }
    if (l === 'favorites') return { songs: byTime(user.favorites), sorted: false, title: 'Favorites' }
    if (l === 'mine') return { songs: live.filter((s) => !s.id.startsWith('b')), sorted: true, title: 'My Songs' }
    if (l === 'trash') return { songs: all.filter((s) => user.trash[s.id]), sorted: true, title: 'Trash' }
    if (l.startsWith('pl:')) {
      const id = l.slice(3)
      const pl = [...builtinPlaylists, ...user.playlists].find((p) => p.id === id)
      if (pl) {
        const map = new Map(live.map((s) => [s.id, s]))
        // built-in lists keep their own order (video order, rank)
        return { songs: pl.songs.map((x) => map.get(x)).filter((s): s is Song => !!s), sorted: false, title: pl.name, playlist: pl.id, builtinPl: pl.builtin, source: pl.source, sourceLabel: pl.sourceLabel, pl }
      }
    }
    return { songs: live, sorted: true, title: 'All Songs' }
  }, [lists, route.list, user, builtinPlaylists, viewedSnapshot])

  // titles already in the library: forum search leaves those threads out
  const forumLibrary = useMemo(() => libraryTitles(lists.live), [lists])
  const libraryHasMatch = useMemo(() => !!query.trim() && filterSongs(lists.live, query).length > 0, [lists, query])
  const importForum = useCallback(
    (songs: Omit<Song, 'id'>[], name: string, asked: string) => {
      const ids = importSongs(songs, songs.length > 1 ? name : undefined)
      // the user moved on while it loaded: add it without leaving their new search
      if (queryRef.current === asked) {
        setQuery('')
        go({ list: 'imported', song: ids[0] ?? null })
      }
      setToast(songs.length === 1 ? `Added “${songs[0].title}” from the forum` : `Added ${songs.length} songs from the forum`)
    },
    [go, setToast],
  )

  // a chord chart link pasted into the search: offer to import it instead of searching for its text
  const queryLinks = useMemo(() => findLinks(query), [query])
  const importLinks = useCallback(
    (parsed: ParsedLink[]) => {
      const { ids, n } = importParsed(parsed)
      setQuery('')
      setToast(`Imported ${n} song${n === 1 ? '' : 's'}`)
      go({ list: 'imported', song: ids[0] ?? null })
    },
    [go, setToast],
  )
  const linkImport = queryLinks.length ? <LinkImport links={queryLinks} onImport={importLinks} onClear={() => setQuery('')} /> : null

  const visibleList = useMemo(() => {
    const f = query.startsWith('chords:') ? currentList.songs.filter(s => matchingProgression(s, query.slice(7).trim())) : filterSongs(currentList.songs, query)
    return currentList.sorted ? sortSongs(f, prefs.sort) : f
  }, [currentList, query, prefs.sort])
  // the user playlist on screen, which can be edited
  const userPl = currentList.pl && !currentList.pl.builtin ? currentList.pl : undefined

  // a selection belongs to one list
  useEffect(() => {
    setMulti(new Set())
    setAnchor(null)
    setCursor(null)
    setSearchIndex(null)
  }, [route.list])
  // and holds only songs on screen: a search (or a removal) that hides picked songs drops them,
  // so the bar, the menu, drag and Backspace never act on songs you can't see
  const multiIds = useMemo(() => visibleList.filter((s) => multi.has(s.id)).map((s) => s.id), [visibleList, multi])
  useEffect(() => {
    if (multiIds.length !== multi.size) setMulti(new Set(multiIds))
  }, [multiIds, multi])
  useEffect(() => {
    if (renaming && route.list !== `pl:${renaming}`) setRenaming(null)
    if (picker && route.list !== `pl:${picker}`) setPicker(null)
  }, [route.list, renaming, picker])

  // per-song settings
  const songPrefs = song ? user.songPrefs[song.id] : undefined
  // measures picked on the chart to loop (first, last); not saved
  const [loop, setLoop] = useState<[number, number] | null>(null)
  // an edit can change the bars, so a selection does not survive it
  useEffect(() => {
    setLoop(null)
    if (player.playing) player.stop()
  }, [song?.id, song?.music])
  // The current performance may need an extra pass to reach its ending after Reset.
  const playingRepeats = ps.playing && player.song?.id === song?.id ? player.settings.repeats : undefined
  const settings: PlaySettings = useMemo(() => {
    const saved = songSettings(song, songPrefs, prefs.play)
    return { ...prefs.play, ...saved, repeats: playingRepeats ?? saved.repeats, loop }
  }, [prefs.play, songPrefs, song, playingRepeats, loop])

  const resetSettings = (s: Song) => {
    const before = getState().user.songPrefs[s.id]
    if (!before) return
    const refreshPlayer = () => {
      if (!player.playing || player.song?.id !== s.id) return
      const { user, prefs } = getState()
      player.resetSongSettings(songSettings(player.song, user.songPrefs[s.id], prefs.play))
    }
    resetSongPrefs(s.id)
    refreshPlayer()
    setToast(`Reset settings for “${s.title}”`, () => {
      // Keep any fresh adjustments made while Undo was showing.
      setSongPrefs(s.id, { ...before, ...getState().user.songPrefs[s.id] })
      refreshPlayer()
    })
  }

  useEffect(()=>{ if(!song && ['practice','guitar','harmony','sheets'].includes(dialog??''))setDialog(null) },[song,dialog])
  usePracticeTracking(dialog==='stage'?undefined:song,settings)
  useKeepAwake(ps.playing && dialog !== 'stage')
  const changeSettings = useCallback(
    (patch: Partial<PlaySettings>, rebuild: boolean) => {
      if (!song) return
      // fewer choruses than already played (or leaving "until stopped" late): this chorus becomes the last
      const at = player.playing ? player.last : null
      if (patch.repeats && at && at.order >= 0 && !at.loop && patch.repeats < at.chorus + 1) patch = { ...patch, repeats: at.chorus + 1 }
      const songKeys = ['tempo', 'transpose', 'style', 'repeats'] as const
      const sp: Record<string, unknown> = {}
      const gp: Partial<PlaySettings> = {}
      for (const [k, v] of Object.entries(patch)) {
        if ((songKeys as readonly string[]).includes(k)) sp[k] = v
        else (gp as Record<string, unknown>)[k] = v
      }
      if (Object.keys(sp).length) setSongPrefs(song.id, sp)
      if (Object.keys(gp).length) setPrefs((p) => ({ ...p, play: { ...p.play, ...gp } }))
      const next = { ...settings, ...patch }
      if (rebuild) player.restart(song, next, patch)
      else player.applyMix(next)
    },
    [song, settings],
  )

  const play = useCallback(
    (from?: number) => {
      if (!song) return
      // jumping to a bar goes straight there, without the intro
      void player.play(song, from !== undefined ? { ...settings, intro: false, countIn: 'off' } : settings, from ?? 0, 0, recorder.getState().status === 'waiting')
    },
    [song, settings],
  )
  const stop = useCallback(() => player.stop(), [])

  // stop when the song changes
  useEffect(() => {
    player.stop()
    if (ready && route.song) markViewed(route.song)
  }, [route.song, ready])

  // playback errors (e.g. sounds not downloaded yet while offline)
  useEffect(() => player.onError((msg) => setToast(msg)), [])

  // first visit on a phone or tablet: show how to add Jazzbook to the Home Screen,
  // after any import toast, and only once nothing else (a dialog, the editor) is open
  const busy = !!dialog || !!menu || !!diagramMenu || !!plMenu || !!picker || !!overlay || recordSetup || route.edit || installOpen
  useEffect(() => {
    if (!ready || busy || !shouldAutoShow()) return
    const t = setTimeout(() => !modalOpen() && shouldAutoShow() && setInstallOpen(true), 3000)
    return () => clearTimeout(t)
  }, [ready, busy])

  // remove songs from the playlist on screen, with Undo
  const removeSongs = useCallback(
    (ids: string[]) => {
      const before = userPl?.songs ?? []
      const gone = ids.filter((id) => before.includes(id))
      if (!userPl || !gone.length) return
      removeFromPlaylist(userPl.id, gone)
      setMulti(new Set())
      const one = gone.length === 1 ? allSongs().find((s) => s.id === gone[0])?.title : null
      // Undo puts back only these songs, where they were: songs added meanwhile stay
      setToast(one ? `Removed “${one}”` : `Removed ${gone.length} songs`, () => restorePlaylistSongs(userPl.id, before, gone))
    },
    [userPl, setToast],
  )

  const measures = useMemo(() => (song ? buildMeasures(parseMusic(song.music)) : []), [song])
  const order = useMemo(() => formOrder(measures, settings.repeats), [measures, settings.repeats])
  const visual = ps.playing ? ps.v : null
  // charts show the reader's written part; the band stays in concert pitch
  const writtenShift = instrumentShift(prefs.instrument)
  const shownTranspose = (visual ? visual.transpose : settings.transpose) + writtenShift
  const diagramKind = prefs.diagrams === 'off' || prefs.diagrams === 'live' ? null : prefs.diagrams
  const activeMeasure: [number, number] | null = visual && visual.measure >= 0 ? [measures[visual.measure]?.cellStart ?? 0, measures[visual.measure]?.cellEnd ?? 0] : null

  // current chord for diagrams
  const currentChord: Chord | null = useMemo(() => {
    if (!song || !diagramKind) return null
    const cells = parseMusic(song.music)
    const key = transposeKey(song.key || 'C', shownTranspose)
    let c: Chord | undefined
    if (visual && visual.measure >= 0) {
      // follow % repeats and held bars back to the chord that is sounding
      // (through the form, or for a loop or the intro through the bars written before)
      const written = visual.loop || !!visual.intro
      for (let k = visual.order, w = visual.measure; (written ? w : k) >= 0 && !c; k--, w--) {
        const mi = k === visual.order ? visual.measure : written ? w : order[k]?.measure
        if (mi === undefined) break
        const rc = resolvedChords(measures, mi)
        const beat = k === visual.order ? visual.beat : Infinity
        const active = rc.findLast((x) => x.beat * settings.barLength <= beat + 1e-6)
        if (active && !active.chord) return null
        c = active?.chord ?? undefined
      }
    } else if (!visual) c = cells.find((x) => x.chord)?.chord
    else return null
    return c ? displayChord(c, shownTranspose, key, prefs.spelling) : null
  }, [song, visual, shownTranspose, diagramKind, measures, order, settings.barLength, prefs.spelling])

  const uniqueChords = useMemo(() => {
    if (!song || !diagramKind || ps.playing) return []
    const key = transposeKey(song.key || 'C', shownTranspose)
    const seen = new Map<string, Chord>()
    for (const c of parseMusic(song.music)) if (c.chord && c.chord.root !== 'W') {
      const t = displayChord(c.chord, shownTranspose, key, prefs.spelling)
      const k = t.root + t.quality + (t.bass ?? '')
      if (!seen.has(k)) seen.set(k, t)
    }
    return [...seen.values()]
  }, [song, shownTranspose, diagramKind, ps.playing, prefs.spelling])

  const diagrams = diagramKind && (
    <div className="diagrams">
      {(ps.playing ? (currentChord ? [currentChord] : []) : uniqueChords).map((c, i) => (
        <ChordDiagram key={i + c.root + c.quality + (c.bass ?? '')} chord={c} kind={diagramKind} leftHanded={prefs.leftHanded} voicings={prefs.guitarVoicings} onPlay={(notes) => void player.preview(notes.map((n) => n - writtenShift), 'piano')} />
      ))}
    </div>
  )

  const onCellTap = useCallback(
    (cell: number) => {
      if (!song) return
      const mi = measures.findIndex((m) => cell >= m.cellStart && cell < m.cellEnd)
      if (mi < 0) return
      const pos = barPosition(measures, order, settings.repeats, mi, visual)
      if (pos >= 0 && ps.playing) play(pos)
    },
    [song, measures, order, settings.repeats, visual, ps.playing, play],
  )

  const measureOf = useCallback(
    // -1 for blank cells that belong to no bar (for example before a 2nd ending)
    (cell: number) => measures.findIndex((m) => cell >= m.cellStart && cell < m.cellEnd),
    [measures],
  )
  const onSelect = useCallback(
    (from: number, to: number, done: boolean) => {
      if (!song || !measures.length) return
      const a = measureOf(from)
      const b = measureOf(to)
      if (a < 0 || b < 0) return
      const l: [number, number] = [Math.min(a, b), Math.max(a, b)]
      setLoop((old) => (old && old[0] === l[0] && old[1] === l[1] ? old : l))
      // already playing: jump into the loop once the selection is made
      if (done && ps.playing) void player.play(song, { ...settings, loop: l, countIn: 'off' }, 0)
    },
    [song, measures, measureOf, ps.playing, settings],
  )
  const onClearSelection = useCallback(() => {
    setLoop(null)
    if (!song || !ps.playing) return
    // carry on through the form from the bar after the one playing
    const mi = visual && visual.measure >= 0 ? visual.measure : -1
    const pos = mi < 0 ? 0 : order.findIndex((o) => o.measure === mi) + 1
    void player.play(song, { ...settings, loop: null, countIn: 'off', intro: false }, pos < order.length ? pos : 0)
  }, [song, ps.playing, visual, order, settings])
  const selection = useMemo<[number, number] | null>(() => (loop && measures[loop[1]] ? [measures[loop[0]].cellStart, measures[loop[1]].cellEnd] : null), [loop, measures])

  const reportChord = (s: Song) => {
    const active = player.playing && player.song?.id === s.id ? player.last?.measure ?? -1 : -1
    const index = active >= 0 ? active : s.id === song?.id ? loop?.[0] ?? -1 : -1
    const bar = s.id === song?.id ? measures[index] : undefined
    const details = [`Song: ${s.title}`, `Composer: ${s.composer || 'Unknown'}`, `Key: ${prettyNote((s.key || 'C').replace(/-$/, 'm'))}`]
    if (bar) {
      const written = resolvedChords(measures, index).map((c) => c.chord ? chordLabel(c.chord) : c.hold ? '/' : 'N.C.')
      details.push(`Bar ${index + 1}: ${written.join(' · ') || '(no chord written)'}`)
    }
    const url = new URL(`${REPO_URL}/issues/new`)
    url.searchParams.set('title', `Wrong chords: ${s.title}`)
    // charts come in concert pitch: say so to readers of a transposing part
    const inst = getState().prefs.instrument
    const ask = inst === 'C' ? 'What is wrong, and what should the chords be?' : `What is wrong, and what should the chords be? (Key and chords above are in concert pitch; I read the ${TRANSPOSING[inst].name} part.)`
    url.searchParams.set('body', [...details, '', ask, ''].join('\n'))
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  /** actions on one song, in groups; the song toolbar has its own buttons for the first group */
  const songItems = (s: Song, x: number, y: number, toolbar = false): Menu['items'] => {
    const items: Menu['items'] = []
    if (!toolbar) {
      if (wide) items.push({ label: 'Open', action: () => go({ song: s.id, edit: false }) })
      items.push({ label: 'Add to Playlist…', action: () => setPlMenu({ ids: [s.id], x, y }) })
    }
    if (userPl?.songs.includes(s.id)) items.push({ label: 'Remove from This Playlist', action: () => removeSongs([s.id]) })
    if (!toolbar) items.push({ label: user.favorites[s.id] ? 'Remove from Favorites' : 'Add to Favorites', action: () => toggleFavorite(s.id) })
    items.push(
      { label: 'Edit Chart', action: () => go({ song: s.id, edit: true }), sep: items.length > 0 },
      {
        label: 'Duplicate',
        action: async () => {
          const id = newId()
          try {
            await saveSong({ ...s, id, title: s.title + ' (copy)' })
          } catch {
            setToast('Could not save the copy. Check device storage.')
            return
          }
          if (currentRoute.current === route) go({ song: id })
        },
      },
    )
    if (user.songPrefs[s.id]) items.push({ label: 'Reset Song Settings', action: () => resetSettings(s) })
    if (s.id.startsWith('b') && user.songs[s.id]) items.push({ label: 'Revert Chart to Original', action: () => revertSong(s.id) })
    items.push({ label: 'Copy Share Link', action: () => copyShare([s]), sep: true })
    if (toolbar)
      items.push(
        {
          label: 'Copy iReal-Format Link',
          action: async () => {
            await navigator.clipboard.writeText(encodeLink([s]))
            setToast('Link copied')
          },
        },
        { label: 'Print / PDF…', action: () => setDialog('print') },
      )
    items.push({ label: 'Report a Wrong Chord', action: () => reportChord(s) })
    if (user.trash[s.id]) {
      items.push({ label: 'Restore', action: () => restoreSong(s.id), sep: true })
      items.push({
        label: 'Delete Forever',
        danger: true,
        action: async () => {
          // nothing brings it back, and its takes go with it
          const n = await songTakeCount(s.id)
          const takesToo = n ? ` Its ${n === 1 ? 'take' : `${n} takes`} will be deleted too.` : ''
          if (!confirm(`Delete “${s.title}” forever?${takesToo} This can't be undone.`)) return
          deleteForever(s.id)
          if (n) await deleteSongTakes(s.id).catch(() => setToast('Could not delete the takes'))
        },
      })
    } else items.push({ label: 'Move to Trash', danger: true, action: () => trashSong(s.id), sep: true })
    return items
  }

  const songMenu = (s: Song, x: number, y: number) => {
    // right-click inside a Cmd/Shift selection acts on the whole selection
    if (multiIds.length > 1 && multiIds.includes(s.id)) {
      const ids = multiIds
      const items: Menu['items'] = [
        { label: `Add ${ids.length} Songs to Playlist…`, action: () => setPlMenu({ ids, x, y }) },
        { label: `Copy Share Link for ${ids.length} Songs`, action: () => copyShare(visibleList.filter((x) => ids.includes(x.id))) },
      ]
      if (userPl) items.push({ label: `Remove ${ids.length} Songs from This Playlist`, action: () => removeSongs(ids) })
      items.push({ label: 'Clear Selection', action: () => setMulti(new Set()), sep: true })
      setMenu({ x, y, items })
      return
    }
    setMenu({ x, y, songId: s.id, items: songItems(s, x, y) })
  }

  // ---- playlists ----
  const openList = (list: ListId) => {
    closeOverlay()
    setLibraryHidden(false)
    // phones show the list only while no song is open
    go(wide ? { list } : { list, song: null })
  }
  const newPlaylist = (name = 'Untitled Playlist', rename = true) => {
    const id = createPlaylist(name)
    openList(`pl:${id}`)
    if (rename) setRenaming(id)
    return id
  }
  function forBand(s: Song) {
    const p = user.songPrefs[s.id]
    return {...s, transpose:p?.transpose??s.transpose,bpm:p?.tempo||s.bpm,repeats:p?.repeats??(s.repeats||prefs.play.repeats||3)}
  }
  const sharePlaylist = (p: Playlist) => {
    const { user } = getState()
    const current = p.builtin ? p : user.playlists.find((x) => x.id === p.id)
    const songs = current?.songs.filter((id) => !user.trash[id] && !user.deleted[id]).map(songById).filter((x): x is Song => !!x)
    if (!current || !songs?.length) return setToast('No songs to share')
    setSession({songs: songs.map(forBand), name: current.name})
    setDialog('band')
  }
  const playlistMenu = (p: Playlist, x: number, y: number, skip: string[] = []) => setMenu({ x, y, items: playlistItems(p).filter((it) => !skip.includes(it.label)) })
  const playlistItems = (p: Playlist) => {
    const items: Menu['items'] = []
    if (!p.builtin) {
      items.push({
        label: 'Add Songs…',
        action: () => {
          openList(`pl:${p.id}`)
          setPicker(p.id)
        },
      })
      items.push({
        label: 'Rename',
        action: () => {
          openList(`pl:${p.id}`)
          setRenaming(p.id)
        },
      })
    }
    items.push({
      label: p.builtin ? 'Copy to My Playlists' : 'Duplicate',
      action: () => {
        const id = duplicatePlaylist(p)
        openList(`pl:${id}`)
        setToast(p.builtin ? `Copied to My Playlists as “${playlistName(id)}”` : `Duplicated as “${playlistName(id)}”`)
      },
    })
    items.push({ label: 'Share with the band…', action: () => sharePlaylist(p) })
    if (!p.builtin)
      items.push({
        label: 'Delete Playlist',
        danger: true,
        sep: true,
        action: () => {
          const index = user.playlists.findIndex((x) => x.id === p.id)
          deletePlaylist(p.id)
          if (route.list === `pl:${p.id}`) go({ list: 'all' }, true)
          setToast(`Deleted “${p.name}”`, () => restorePlaylist(p, index))
        },
      })
    return items
  }
  const pickSong = (id: string, mods: SelectMods) => {
    setCursor(id)
    if (mods.toggle || mods.range) {
      const next = new Set(multi.size ? multi : route.song && visibleList.some((s) => s.id === route.song) ? [route.song] : [])
      if (mods.range) {
        const a = visibleList.findIndex((s) => s.id === (anchor ?? route.song))
        const b = visibleList.findIndex((s) => s.id === id)
        if (a >= 0 && b >= 0) for (const s of visibleList.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(s.id)
        else next.add(id)
      } else {
        if (next.has(id)) next.delete(id)
        else next.add(id)
        setAnchor(id)
      }
      setMulti(next)
      return
    }
    setMulti(new Set())
    setAnchor(id)
    go({ song: id, edit: false }, wide)
  }
  const showList = wide ? !libraryHidden || !song : !song
  // Narrow screens keep the chart closed until Enter. A Shift selection also has
  // a moving end independent of the chart, so reversing direction shrinks it.
  const activeId = multiIds.length
    ? cursor && multiIds.includes(cursor) ? cursor : multiIds[0]
    : !wide && !song ? cursor : route.song
  const index = visibleList.findIndex((s) => s.id === activeId)
  const active = visibleList[index]
  const resultIndex = searchResultIndex(searchIndex, index, visibleList.length)
  const searchTarget = visibleList[resultIndex]
  const focusChart = () => document.querySelector<HTMLElement>('.chart-pane .chart-title')?.focus()
  const focusList = () => document.getElementById('song-results')?.focus({ preventScroll: true })
  const returning = useRef(false)
  const backToList = () => {
    returning.current = true
    setCursor(route.song)
    if (history.state?.app) history.back()
    else go({ song: null }, true)
  }
  useEffect(() => {
    if (!returning.current) return
    returning.current = false
    if (!song) focusList()
  }, [route])
  const focusSearch = () => {
    if (userPl && !userPl.songs.length && !query) {
      closeOverlay()
      setPicker(userPl.id)
      return
    }
    flushSync(() => {
      closeOverlay()
      setLibraryHidden(false)
      if (!wide && song) {
        setCursor(song.id)
        go({ song: null })
      }
    })
    const input = document.querySelector<HTMLInputElement>('.search input')
    input?.focus()
    input?.select()
  }
  // Switching between sidebar and inline search can unmount the input without blur.
  const searchRef = useCallback((input: HTMLInputElement | null) => {
    if (!input) setSearchIndex(null)
  }, [])
  const searchProps = {
    ref: searchRef,
    value: query,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setQuery(e.target.value)
      setSearchIndex(e.target.value.trim() ? 0 : null)
      setCursor(null)
      setAnchor(null)
    },
    onFocus: () => setLibraryHidden(false),
    onBlur: () => setSearchIndex(null),
    'aria-label': 'Search songs',
    'aria-keyshortcuts': '/ Control+f Meta+f Control+k Meta+k',
    'aria-controls': showList ? 'song-results' : undefined,
    'aria-activedescendant': showList && searchTarget ? `song-${searchTarget.id}` : undefined,
  }

  const onShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || composing(e) || route.edit || dialog || picker || plMenu || installOpen || menu || modalOpen()) return
    const t = e.target
    if (!(t instanceof HTMLElement)) return
    const search = t.matches('.search input')
    const list = t.matches('.list-body')
    const command = e.ctrlKey || e.metaKey
    const key = e.key
    const vertical = key === 'ArrowUp' || key === 'ArrowDown'
    const page = key === 'PageDown' || key === 'PageUp'
    if (!search && (t.matches('input, textarea, select') || t.isContentEditable)) {
      if (key === 'Escape' && overlay && !t.matches('select')) closeOverlay()
      return
    }
    if (command && !e.shiftKey && !e.altKey && (key === 'f' || key === 'k')) {
      e.preventDefault()
      focusSearch()
      return
    }
    if (key === 'Escape') {
      if (e.repeat) return
      if (search && query) {
        setQuery('')
        setSearchIndex(null)
      } else if (overlay) closeOverlay()
      else if (search && song) focusChart()
      else if (search) focusList()
      else if (multi.size) setMulti(new Set())
      else if (loop) onClearSelection()
      else if (query && showList) setQuery('')
      else if (!wide && song) backToList()
      else return
      e.preventDefault()
      return
    }
    // Preserve caret movement, text selection and ordinary typing in the query.
    if (search && !searchNavigation(e)) return
    if (overlay && !search && key !== '/' && key !== '?') return
    if (command) {
      if (list && !e.shiftKey && !e.altKey && key === 'a' && visibleList.length) {
        e.preventDefault()
        setCursor(active?.id ?? visibleList[0].id)
        setAnchor(active?.id ?? visibleList[0].id)
        setMulti(new Set(visibleList.map((s) => s.id)))
      } else if (key === 'z' && !e.shiftKey && !e.altKey && !e.repeat && toast?.undo && !saveError) {
        e.preventDefault()
        toast.undo()
        setToastState(null)
      }
      return
    }
    if (e.altKey) {
      if (vertical && !e.shiftKey && userPl && !query && !multi.size && active && active.id === song?.id) {
        const next = visibleList[index + (key === 'ArrowDown' ? 1 : -1)]
        e.preventDefault()
        if (next) movePlaylistSong(userPl.id, active.id, next.id)
      }
      return
    }
    if (key === '/') {
      e.preventDefault()
      focusSearch()
      return
    }
    if (key === '?') {
      e.preventDefault()
      setDialog('keys')
      return
    }
    if (t.closest('.pl-about, .pane-resizer, .nav-item:not(.ghost)')) return
    if ((search || list) && key === 'Enter') {
      e.preventDefault()
      const target = search ? searchTarget : active ?? visibleList[0]
      if (!target || e.repeat) return
      flushSync(() => {
        closeOverlay()
        setSearchIndex(null)
        pickSong(target.id, { toggle: false, range: false })
      })
      focusChart()
      return
    }
    if (list && (key === 'ContextMenu' || (e.shiftKey && key === 'F10'))) {
      const row = active && document.getElementById(`song-${active.id}`)
      if (!row) return
      e.preventDefault()
      row.scrollIntoView({ block: 'nearest' })
      const rect = row.getBoundingClientRect()
      songMenu(active, rect.left + 20, rect.bottom)
      return
    }
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
    const jump = page || key === 'Home' || key === 'End'
    if (vertical || horizontal || (jump && (list || search || (t === document.body && showList && !song)))) {
      if (e.shiftKey && !list) return
      const body = document.getElementById('song-results')
      const rows = body ? Math.max(1, Math.floor(body.clientHeight / Number(body.dataset.rowHeight)) - 1) : 1
      const from = search && searchIndex !== null ? resultIndex : index
      const next = moveIndex(key === 'ArrowLeft' ? 'ArrowUp' : key === 'ArrowRight' ? 'ArrowDown' : key, from, visibleList.length, rows, !e.shiftKey)
      e.preventDefault()
      if (next === null) return
      if (search) {
        if (overlay) {
          flushSync(closeOverlay)
          document.querySelector<HTMLInputElement>('.library .search input')?.focus()
        }
        setSearchIndex(next)
        return
      }
      const id = visibleList[next].id
      // Home/End can target the current song after a manual scroll.
      if (next === index) document.getElementById(`song-${id}`)?.scrollIntoView({ block: 'nearest' })
      setCursor(id)
      if (e.shiftKey) {
        const a = anchor && multiIds.includes(anchor) ? visibleList.findIndex((s) => s.id === anchor) : -1
        const start = a >= 0 ? a : index >= 0 ? index : next
        setAnchor(visibleList[start].id)
        setMulti(new Set(visibleList.slice(Math.min(start, next), Math.max(start, next) + 1).map((s) => s.id)))
        return
      }
      setAnchor(id)
      if (multi.size) setMulti(new Set())
      if ((wide || song) && route.song !== id) go({ song: id }, true)
      if (body && !t.matches('.chart-title')) focusList()
      return
    }
    if ((key === 'Backspace' || key === 'Delete') && userPl && !e.shiftKey && !e.repeat && (list || t === document.body)) {
      const ids = multi.size ? multiIds : active ? [active.id] : []
      if (!ids.length) return
      e.preventDefault()
      removeSongs(ids)
      return
    }
    if (key === ' ') {
      if (e.shiftKey || t.closest('button, a, summary, [role=button]')) return
      e.preventDefault()
      if (!e.repeat) {
        if (ps.playing) stop()
        else if (song) play()
      }
      return
    }
    if (!song || (list && active?.id !== song.id)) return
    if (key === '+' || key === '=') changeSettings({ transpose: ((settings.transpose + 7) % 12) - 6 }, true)
    else if (key === '-') changeSettings({ transpose: ((settings.transpose + 17) % 12) - 6 }, true)
    else if (key === '[' || key === ']') {
      const tempo = Math.max(20, Math.min(400, effectiveTempo(song, settings) + (key === '[' ? -5 : 5)))
      changeSettings({ tempo }, true)
    } else if (key === 'f' && !e.repeat) toggleFavorite(song.id)
    else if (key === 'm' && !e.repeat) setPrefs((p) => ({ ...p, memorize: !p.memorize }))
    else if (key === 'e' && !e.repeat) go({ edit: true })
    else return
    e.preventDefault()
  })
  useEffect(() => {
    const handle = (event: KeyboardEvent) => onShortcut(event)
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [])

  const dropProps = (p: Playlist) =>
    p.builtin
      ? {}
      : {
          onDragOver: (e: React.DragEvent) => {
            if (!e.dataTransfer.types.includes(SONGS_MIME)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            if (dropOn !== p.id) setDropOn(p.id)
          },
          onDragLeave: () => setDropOn(null),
          onDrop: (e: React.DragEvent) => {
            setDropOn(null)
            const raw = e.dataTransfer.getData(SONGS_MIME)
            if (!raw) return
            e.preventDefault()
            const ids = JSON.parse(raw) as string[]
            const fresh = ids.filter((x) => !p.songs.includes(x))
            addToPlaylist(p.id, ids)
            setToast(fresh.length ? `Added ${fresh.length === 1 ? `“${songById(fresh[0])?.title}”` : `${fresh.length} songs`} to “${p.name}”` : `Already in “${p.name}”`)
          },
        }

  const copyShare = async (songs: Song[], name?: string) => {
    const link = encodeLink(songs, name)
    const url = `${location.origin}/#import=${encodeURIComponent(link)}`
    try {
      if (navigator.share && !wide) await navigator.share({ title: name ?? songs[0]?.title, url })
      else {
        await navigator.clipboard.writeText(url)
        setToast('Share link copied')
      }
    } catch {
      /* cancelled */
    }
  }

  const styleLabel = song ? (settings.style ? resolveStyle(song, settings).name : song.style) : ''
  // printing: the open chart as it shows, laid out on pages (also for the browser's own Print command)
  const printChart: PrintChart | null = useMemo(
    () => (song ? { song, transpose: shownTranspose, notation: prefs.notation, showAlt: prefs.showAlt, spelling: prefs.spelling, names: prefs.chordNames, activeCell: null, activeMeasure: null, styleLabel } : null),
    [song, shownTranspose, prefs.notation, prefs.showAlt, prefs.spelling, prefs.chordNames, styleLabel],
  )
  // sheets about the open song close with it, so they never reopen over the next song
  useEffect(() => {
    if (!song) setDialog((d) => (d === 'print' || d === 'about' ? null : d))
  }, [song])
  const [printOpts, setPrintOpts] = useState<PrintOptions>(loadPrintOptions)
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true))
    const after = () => setPrinting(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])

  if (!ready)
    return (
      <div className="loading-screen">
        {loadError ? (
          <div>
            <p>Could not load the song library.</p>
            <button className="btn" onClick={() => void init()}>
              Try again
            </button>
          </div>
        ) : (
          'Loading library…'
        )}
      </div>
    )

  const editing = route.edit && (song || route.song === 'new')
  const editSong: Song | undefined = route.song === 'new' ? { id: newId(), title: '', composer: '', style: 'Medium Swing', key: 'C', transpose: 0, music: '', groove: '', bpm: 0, repeats: 0 } : song


  const showChart = !!song && (wide || !!route.song)
  const sidebarOpen = layout.sidebarDocked || overlay === 'sidebar'
  const playerOpen = layout.playerDocked || overlay === 'player'

  const navigateSidebar = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (composing(e.nativeEvent) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const buttons = [...e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('.nav-item:not(.ghost)')]
    const next = moveIndex(e.key, buttons.indexOf(e.currentTarget), buttons.length)
    if (next !== null) {
      e.preventDefault()
      buttons[next].focus()
    } else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (e.repeat) return
      flushSync(() => e.currentTarget.click())
      focusList()
    }
  }

  const navButton = (id: ListId, label: string, n: number, icon: string, p?: Playlist) => (
    <button
      key={id}
      className={`nav-item${route.list === id ? ' on' : ''}${p && dropOn === p.id ? ' drop' : ''}`}
      tabIndex={route.list === id ? 0 : -1}
      aria-current={route.list === id ? 'page' : undefined}
      onKeyDown={navigateSidebar}
      onClick={() => openList(id)}
      onContextMenu={
        p
          ? (e) => {
              e.preventDefault()
              playlistMenu(p, e.clientX, e.clientY)
            }
          : undefined
      }
      {...(p ? dropProps(p) : {})}
    >
      <NavIcon kind={icon} />
      <span title={label.length > 22 ? label : undefined}>{label}</span>
      {n > 0 && <small>{n.toLocaleString()}</small>}
    </button>
  )

  const sidebarEl = (
    <nav ref={sidebarDialog} role={overlay === 'sidebar' ? 'dialog' : undefined} aria-modal={overlay === 'sidebar' || undefined}
      className={`sidebar${overlay === 'sidebar' ? ' overlay' : ''}`} aria-label="Library" style={overlay !== 'sidebar' && sidebarW.width ? { width: sidebarW.width } : undefined}>
      <Brand />
      <div className="search">
        <input type="search" placeholder="Search" {...searchProps} />
      </div>
      <div className="nav-title">Library</div>
      {(
        [
          ['all', 'Songs', lists.live.length],
          ['favorites', 'Favorites', lists.counts.favorites],
          ['viewed', 'Last Viewed', lists.counts.viewed],
          ['imported', 'Last Imported', lists.counts.imported],
          ['edited', 'Last Edited', lists.counts.edited],
          ['mine', 'My Songs', lists.counts.mine],
          ['trash', 'Trash', lists.counts.trash],
        ] as [ListId, string, number][]
      ).map(([id, label, n]) => navButton(id, label, n, id))}
      <div className="nav-title">Curated</div>
      {builtinPlaylists.map((p) => navButton(`pl:${p.id}`, p.name, p.songs.length, 'playlist', p))}
      <div className="nav-title">
        My Playlists
        {user.playlists.length > 0 && (
          <button className="nav-add" title="New Playlist" aria-label="New playlist" onClick={() => newPlaylist()}>
            +
          </button>
        )}
      </div>
      {user.playlists.map((p) => navButton(`pl:${p.id}`, p.name, p.songs.length, 'playlist', p))}
      {!user.playlists.length && (
        <>
          <button className="nav-item ghost" onClick={() => newPlaylist()}>
            <NavIcon kind="add" />
            <span>New Playlist</span>
          </button>
          <button className="nav-item ghost" onClick={() => newPlaylist(SUGGESTED_PLAYLIST, false)} title="A playlist to keep track of the tunes you can play">
            <NavIcon kind="check" />
            <span>{SUGGESTED_PLAYLIST}</span>
            <small>suggested</small>
          </button>
        </>
      )}
      <div className="nav-foot">
        <button className="btn" onClick={() => setDialog('import')}>
          Import from iReal…
        </button>
        <button className="btn" onClick={() => setDialog('keys')}>Keyboard shortcuts</button>
        <button className="btn" onClick={() => setDialog('settings')}>
          Settings
        </button>
      </div>
    </nav>
  )

  // the list keeps the width it will have once a song opens and the player docks beside it
  const sidebarPx = layout.sidebarDocked ? (sidebarW.width ?? 220) : 0
  // the same limit before and after the first song opens, so a resized list doesn't jump
  const dockedPlayerW = layout.playerDocked ? 'var(--player-w)' : '0px'
  const libraryStyle: CSSProperties | undefined = !wide
    ? undefined
    : libraryW.width
      ? { flex: '0 1 auto', width: libraryW.width, maxWidth: `calc((100% - ${sidebarPx}px - ${dockedPlayerW}) / 2)` }
      : !song && layout.playerDocked
        ? { flex: '0 1 auto', width: `calc((100% - ${sidebarPx}px - var(--player-w)) / 3)` }
        : undefined
  const plCount = currentList.songs.length
  // the name field takes the title's place: in the header on wide screens, in the list picker on phones
  const renameField = currentList.pl && renaming === currentList.pl.id && (
    <RenameInput
      name={currentList.pl.name}
      onDone={(name) => {
        const id = currentList.pl!.id
        if (name !== null) {
          renamePlaylist(id, name)
          const now = playlistName(id)
          if (now && now !== name.trim()) setToast(`Renamed to “${now}”: “${name.trim().slice(0, 40)}” is taken`)
        }
        setRenaming(null)
      }}
    />
  )
  function openTool(id: Tool) {
    if (id === 'stage') {
      player.stop()
      const set = currentList.pl && (!song || currentList.songs.includes(song)) ? currentList.songs : song ? [song] : []
      if (!set.length) return
      setStageStart(song ? Math.max(0,set.indexOf(song)) : 0)
      setSession({songs:set.map(forBand),name:set.length>1 ? currentList.title : set[0].title})
    }
    setDialog(id)
  }
  function start(s:Song,playIt:boolean) {
    flushSync(()=>{ setDialog(null);setQuery('');go({list:'all',song:s.id}) })
    if(playIt){
      const p=user.songPrefs[s.id]
      void player.play(s,{...prefs.play,tempo:p?.tempo??0,style:p?.style??'',repeats:p?.repeats??(s.repeats||prefs.play.repeats||3),transpose:p?.transpose??s.transpose})
    }
  }
  const home=<QuickStart recent={recent} songs={lists.live} start={start} open={openTool}/>
  const plHead = currentList.pl && (
    <div className="pl-head">
      <div className="pl-title">
        {renameField ? (
          wide && renameField
        ) : (
          <h2 onDoubleClick={() => userPl && setRenaming(userPl.id)} title={userPl ? 'Double-click to rename' : undefined}>
            {currentList.pl.name}
          </h2>
        )}
        <small>
          {currentList.pl.builtin ? 'Curated · ' : ''}
          {plCount} song{plCount === 1 ? '' : 's'}
          {currentList.source && (
            <>
              {' · '}
              <a href={currentList.source} target="_blank" rel="noreferrer">
                {currentList.sourceLabel ?? 'source'}
              </a>
            </>
          )}
        </small>
        {currentList.pl.note && <small className="pl-note">{currentList.pl.note}</small>}
        {currentList.pl.about && (
          <details className="pl-about">
            <summary onMouseDown={(e) => e.preventDefault()}>How this list was made</summary>
            <div className="pl-about-body">
              {currentList.pl.about.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
              {currentList.pl.sources && (
                <ul>
                  {currentList.pl.sources.map((s) => (
                    <li key={s.url}>
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.label}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        )}
      </div>
      {(plCount > 0 || (wide && userPl)) && <div className={`pl-actions${plCount ? '' : ' only-more'}`}>
        {!plCount ? null : userPl ? (
          <button className="btn primary pl-act" onClick={() => setPicker(userPl.id)}>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            Add Songs
          </button>
        ) : (
          <button
            className="btn pl-act"
            title="Make your own copy you can reorder and change"
            onClick={() => {
              const id = duplicatePlaylist(currentList.pl!)
              openList(`pl:${id}`)
              setToast(`Copied to My Playlists as “${playlistName(id)}”`)
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
            Copy to My Playlists
          </button>
        )}
        {plCount > 0 && <button className="btn pl-act" title="Share with the band" onClick={() => sharePlaylist(currentList.pl!)}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          Share
        </button>}
        {plCount>0 && <button className="btn pl-act" onClick={()=>{
          player.stop();setSession({songs:currentList.songs.map(forBand),name:currentList.title});setStageStart(0);setDialog('stage')
        }}>Perform</button>}
        {/* your own playlist: rename, duplicate and delete (phones have these in the top bar's menu) */}
        {wide && userPl && (
          <button
            className="btn-icon"
            aria-label="More playlist actions"
            title="More playlist actions"
            onClick={(e) => {
              e.stopPropagation()
              const r = e.currentTarget.getBoundingClientRect()
              // Add Songs and Share are the buttons beside it
              playlistMenu(userPl, r.right - 220, r.bottom + 4, plCount ? ['Add Songs…', 'Share with the band…'] : [])
            }}
          >
            <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
        )}
      </div>}
    </div>
  )

  const emptyList = userPl ? (
    <div className="pl-empty">
      <NavIcon kind="playlist" />
      <h3>No songs yet</h3>
      <p>Search the library and tick the songs you want in “{userPl.name}”.</p>
      <button className="btn primary big" onClick={() => setPicker(userPl.id)}>
        Add Songs
      </button>
      {wide && <p className="muted small">{layout.sidebarDocked ? 'You can also drag songs onto a playlist in the sidebar, or right-click a song.' : `You can also ${matchMedia('(pointer: coarse)').matches ? 'touch and hold' : 'right-click'} a song in any list to add it.`}</p>}
    </div>
  ) : route.list === 'trash' ? (
    <EmptyState icon="trash" title="Trash is empty" text="Songs you move to the Trash wait here until you delete them for good." />
  ) : route.list === 'mine' ? (
    <EmptyState icon="mine" title="No songs of your own yet" text="Write a chart with the + button, or import one." />
  ) : route.list === 'favorites' ? (
    <EmptyState icon="favorites" title="No favorites yet" text="Use the heart on a song to keep it here." />
  ) : route.list === 'viewed' ? (
    <EmptyState icon="viewed" title="Nothing viewed yet" text="Songs you open show up here, newest first." />
  ) : route.list === 'imported' ? (
    <EmptyState icon="imported" title="Nothing imported yet" text="Songs you import from links or files show up here." />
  ) : route.list === 'edited' ? (
    <EmptyState icon="edited" title="No edits yet" text="Songs you change show up here." />
  ) : undefined

  const selectionBar = multiIds.length > 0 && (
    <div className="select-bar">
      <span>{multiIds.length} selected</span>
      <span className="grow" />
      <button
        className="btn small"
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          setPlMenu({ ids: multiIds, x: r.left, y: r.top - 8 })
        }}
      >
        Add to Playlist…
      </button>
      {userPl && (
        <button className="btn small" onClick={() => removeSongs(multiIds)}>
          Remove
        </button>
      )}
      <button className="btn-icon small" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => setMulti(new Set())}>
        <svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      </button>
    </div>
  )

  return (
    <div className={`app ${wide ? 'wide' : 'narrow'} tier-${tier}`} onClick={() => menu && setMenu(null)}>
      {wide && layout.sidebarDocked && sidebarEl}
      {wide && layout.sidebarDocked && <div className="pane-resizer" aria-label="Resize sidebar" {...sidebarW.handle} />}
      {wide && overlay === 'sidebar' && (
        <>
          <div className="overlay-backdrop" onClick={closeOverlay} />
          {sidebarEl}
        </>
      )}
      {showList && (
        <section className="library" style={libraryStyle}>
          {!wide && <Brand />}
          <div className="topbar">
            {wide ? (
              <>
                <button className={`btn-icon${sidebarOpen ? ' on' : ''}`} onClick={layout.toggleSidebar} aria-label="Toggle sidebar" title="Sidebar">
                  <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M9 5v14" stroke="currentColor" strokeWidth="1.7" /></svg>
                </button>
              </>
            ) : renameField ? (
              renameField
            ) : (
              <label className="list-picker">
                <span>{currentList.title}</span>
              <select
                value={route.list}
                onChange={(e) => {
                  if (e.target.value === '+new') newPlaylist()
                  else openList(e.target.value as ListId)
                }}
                aria-label="List"
              >
                <optgroup label="Library">
                  <option value="all">All Songs</option>
                  <option value="favorites">Favorites</option>
                  <option value="viewed">Last Viewed</option>
                  <option value="imported">Last Imported</option>
                  <option value="edited">Last Edited</option>
                  <option value="mine">My Songs</option>
                  <option value="trash">Trash</option>
                </optgroup>
                <optgroup label="Curated">
                  {builtinPlaylists.map((p) => (
                    <option key={p.id} value={`pl:${p.id}`}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="My Playlists">
                  {user.playlists.map((p) => (
                    <option key={p.id} value={`pl:${p.id}`}>
                      {p.name}
                    </option>
                  ))}
                  <option value="+new">New Playlist…</option>
                </optgroup>
              </select>
              </label>
            )}
            {!currentList.pl && <h2>{currentList.title}</h2>}
            <span className="grow" />
            <button
              className="btn-icon"
              title="New song or import"
              aria-label="New song or import"
              aria-haspopup="menu"
              onClick={(e) => {
                e.stopPropagation()
                const r = e.currentTarget.getBoundingClientRect()
                setMenu({
                  x: r.right - 230,
                  y: r.bottom + 4,
                  items: [
                    { label: 'New Song', action: () => go({ song: 'new', edit: true }) },
                    { label: 'Import from iReal…', action: () => setDialog('import') },
                  ],
                })
              }}
            >
              <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" /></svg>
            </button>
            {!wide && (
              <button
                className="btn-icon"
                aria-label="Menu"
                onClick={(e) => {
                  e.stopPropagation()
                  // on a playlist, its own items come first: phones have this one "⋯" button, not a second in the header
                  const pl = currentList.pl
                  const items: Menu['items'] = pl ? playlistItems(pl).map((it, i) => (i ? it : { ...it, group: pl.name })) : []
                  items.push({ label: 'Import from iReal…', action: () => setDialog('import'), group: pl ? 'Jazzbook' : undefined }, { label: 'New Playlist', action: () => newPlaylist() })
                  if (!user.playlists.length) items.push({ label: `Start “${SUGGESTED_PLAYLIST}”`, action: () => newPlaylist(SUGGESTED_PLAYLIST, false) })
                  items.push({ label: 'Keyboard shortcuts', action: () => setDialog('keys') })
                  items.push({ label: 'Settings', action: () => setDialog('settings'), sep: true })
                  // just under the button, right edges lined up (the menu measures itself and stays on screen)
                  const r = e.currentTarget.getBoundingClientRect()
                  setMenu({ x: r.right - 230, y: r.bottom + 4, items })
                }}
              >
                <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
              </button>
            )}
          </div>
          {plHead}
          {(!wide || !layout.sidebarDocked) && !(currentList.pl && plCount === 0 && !query) && (
            <div className="search mobile">
              <input type="search" placeholder={wide ? 'Search' : 'Search songs, composers, styles'} {...searchProps} />
            </div>
          )}
          {!wide && !query && route.list==='all' && !multiIds.length && home}
          <SongList
            list={visibleList}
            total={currentList.songs.length}
            sort={currentList.sorted ? prefs.sort : null}
            onSort={(k) => setPrefs((p) => ({ ...p, sort: { key: k, dir: prefs.sort.key === k ? ((-prefs.sort.dir) as 1 | -1) : 1 } }))}
            selected={active?.id ?? null}
            highlighted={searchIndex === null ? -1 : resultIndex}
            multi={multi}
            onSelect={pickSong}
            onContext={songMenu}
            menuFor={menu?.songId}
            query={query}
            empty={linkImport ?? emptyList}
            searchEmpty={linkImport ?? (() => {
              const none = (
                <EmptyState icon="search" title={`No matches for “${query.trim()}”`} text="Try part of a title, a composer or a style.">
                  <button className="btn big" onClick={() => setQuery('')}>
                    Clear Search
                  </button>
                </EmptyState>
              )
              // the forum only when nothing in the whole library matches (a playlist search can miss a library song)
              return route.list === 'trash' || query.startsWith('chords:') || libraryHasMatch ? none : <ForumResults query={query} library={forumLibrary} onImport={importForum} onError={(m) => setToast(m)} onClear={() => setQuery('')} fallback={none} />
            })()}
            editable={userPl ? { onMove: (a, b) => movePlaylistSong(userPl.id, a, b), onRemove: (id) => removeSongs([id]) } : undefined}
            dragIds={wide ? (id) => (multiIds.includes(id) ? multiIds : [id]) : undefined}
            foot={selectionBar || undefined}
          />
        </section>
      )}
      {showList && wide && <div className="pane-resizer" aria-label="Resize song list" {...libraryW.handle} />}
      {editing && editSong ? (
        <div className="editor-overlay">
          <Editor
            key={route.song}
            dirtyRef={dirty}
            song={editSong}
            notation={prefs.notation}
            spelling={prefs.spelling}
            onCancel={() => {
              if (history.state?.app && history.state?.edit) history.back()
              else go({ edit: false, song: route.song === 'new' ? null : route.song }, true)
            }}
            onSave={async (s, original) => {
              let expected = original
              for (;;) {
                try {
                  await saveSong(s, original, expected)
                  break
                } catch (error) {
                  if (currentRoute.current !== route) return
                  if (!(error instanceof SongConflict)) {
                    setToast('Could not save. Check device storage and try again.')
                    return
                  }
                  if (!confirm('This chart changed elsewhere. Overwrite the conflicting edits?')) return
                  expected = error.current
                }
              }
              if (currentRoute.current !== route || !parseHash().edit) return
              dirty.current = false
              if (route.song !== 'new' && history.state?.app && history.state?.edit) history.back()
              else go({ song: s.id, edit: false }, true)
              setToast('Saved')
            }}
          />
        </div>
      ) : null}
      {showChart && song ? (
        <main className={`chart-pane${layout.playerDocked ? ' player-docked' : ''}`}>
          <div className="chart-toolbar">
            {!wide && (
              <button className="btn-icon" onClick={backToList} aria-label="Back">
                <svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
            )}
            {wide && (
              <button className={`btn-icon${showList ? ' on' : ''}`} onClick={() => setLibraryHidden(!libraryHidden)} aria-label="Toggle song list" title="Song list">
                <svg viewBox="0 0 24 24" aria-hidden><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M11 5v14" stroke="currentColor" strokeWidth="1.7" /><path d="M5.8 9h2.6M5.8 12h2.6M5.8 15h2.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
              </button>
            )}
            <span className="grow" />
            <button className="tools-open" onClick={()=>setDialog('practice')}>Practice</button>
            {songPrefs && (
              <button className="btn-icon song-reset" aria-label="Reset song settings" title="Reset tempo, key, repeats and style for this song" onClick={() => resetSettings(song)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M3 4v6h6M3.5 10a9 9 0 1 1 2 8" />
                </svg>
                <span>Reset</span>
              </button>
            )}
            <div className="tool-group">
              <button
                className={`btn-icon${user.playlists.some((p) => p.songs.includes(song.id)) ? ' on' : ''}`}
                title="Add to playlist"
                aria-label="Add to playlist"
                onClick={(e) => {
                  e.stopPropagation()
                  const r = e.currentTarget.getBoundingClientRect()
                  setPlMenu({ ids: [song.id], x: r.right - 240, y: r.bottom + 6 })
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
                  <path d="M4 6.5h11M4 11h11M4 15.5h7M17 13v7M13.5 16.5h7" />
                </svg>
              </button>
              <button className={`btn-icon${user.favorites[song.id] ? ' on' : ''}`} title="Favorite (F)" aria-label="Favorite" aria-pressed={!!user.favorites[song.id]} onClick={() => toggleFavorite(song.id)}>
                <svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" fill={user.favorites[song.id] ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" /></svg>
              </button>
              <button
                className={`btn-icon${prefs.memorize ? ' on' : ''}`}
                title="Memorize mode (M)"
                aria-label="Memorize mode"
                aria-pressed={prefs.memorize}
                onClick={() => setPrefs((p) => ({ ...p, memorize: !prefs.memorize }))}
              >
                <svg viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path fill="none" d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
                  <circle fill="none" cx="12" cy="12" r="2.5" />
                  {prefs.memorize && <path d="M4 20 20 4" />}
                </svg>
              </button>
              <button
                ref={diagramBtn}
                className={`btn-icon${prefs.diagrams !== 'off' ? ' on' : ''}`}
                title={`Chord diagrams: ${DIAGRAM_LABELS[prefs.diagrams]}`}
                aria-label={`Chord diagrams: ${DIAGRAM_LABELS[prefs.diagrams]}`}
                aria-haspopup="menu"
                aria-expanded={!!diagramMenu}
                onClick={(e) => {
                  e.stopPropagation()
                  const r = e.currentTarget.getBoundingClientRect()
                  setDiagramMenu({ x: r.right, y: r.bottom + 6 })
                }}
              >
                <svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M5 8h14M9.6 3v18M14.4 3v18" stroke="currentColor" strokeWidth="1.2" /><circle cx="9.6" cy="11" r="1.6" /><circle cx="14.4" cy="14" r="1.6" /></svg>
              </button>
              <button
                className="btn-icon"
                title="Song menu"
                aria-label="Song menu"
                onClick={(e) => {
                  e.stopPropagation()
                  const r = e.currentTarget.getBoundingClientRect()
                  setMenu({ x: r.right - 220, y: r.bottom + 6, items: songItems(song, r.right - 240, r.bottom + 6, true) })
                }}
              >
                <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
              </button>
            </div>
            {wide && (
              <button className={`btn-icon${playerOpen ? ' on' : ''}`} title="Player" aria-label="Toggle player" onClick={layout.togglePlayer}>
                <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M15 5v14" stroke="currentColor" strokeWidth="1.7" /></svg>
              </button>
            )}
          </div>
          {prefs.diagrams === 'live' && <LiveVoicing playing={ps.playing} musicKey={transposeKey(song.key || 'C', shownTranspose)} spelling={prefs.spelling} shift={writtenShift} />}
          {prefs.memorize && ps.playing && <SectionCue />}
          <div className="chart-scroll">
            <ChartView
              song={song}
              transpose={shownTranspose}
              notation={prefs.notation}
              showAlt={prefs.showAlt}
              spelling={prefs.spelling}
              names={prefs.chordNames}
              memorizeChorus={prefs.memorize && visual && visual.measure >= 0 ? visual.chorus : null}
              memorizeRange={visual?.loop ? selection : null}
              activeCell={visual?.cell ?? null}
              activeMeasure={activeMeasure}
              onCellTap={onCellTap}
              selection={selection}
              onSelect={onSelect}
              onClearSelection={onClearSelection}
              styleLabel={styleLabel}
            />
            {diagramKind && !prefs.diagramsFloating && diagrams}
          </div>
          {diagramKind && prefs.diagramsFloating && (
            <FloatingDiagrams single={ps.playing} onDock={() => setPrefs((p) => ({ ...p, diagramsFloating: false }))}>
              {diagrams}
            </FloatingDiagrams>
          )}
          {!layout.playerDocked && overlay !== 'player' && (
            <div className="mobile-player">
              <Transport song={song} settings={settings} onChange={changeSettings} onPlay={() => play()} onStop={stop} playing={ps.playing} loading={ps.loading} visual={visual} />
              <button className="btn-icon" aria-label="Player settings" title="Player settings" onClick={() => (wide ? layout.togglePlayer() : setDialog('about'))}>
                <svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" strokeWidth="1.8" /><circle cx="16" cy="7" r="2" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="10" cy="17" r="2" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
              </button>
            </div>
          )}
        </main>
      ) : (
        wide && (
          <main className="chart-pane empty">
            {home}
          </main>
        )
      )}
      {song && wide && playerOpen && (
        <>
          {overlay === 'player' && <div className="overlay-backdrop" onClick={closeOverlay} />}
          <aside ref={playerDialog} role={overlay === 'player' ? 'dialog' : undefined} aria-modal={overlay === 'player' || undefined}
            className={`player-pane${overlay === 'player' ? ' overlay' : ''}`} aria-label="Player">
            {overlay === 'player' ? (
              // over the chart it covers its own toolbar button, so it gets a header with Done
              <>
                <div className="sheet-head pane-head">
                  <h3>Player</h3>
                  <button className="sheet-done" onClick={closeOverlay}>
                    Done
                  </button>
                </div>
                <div className="pane-body">
                  <PlayerPanel song={song} settings={settings} onChange={changeSettings} onPlay={() => play()} onStop={stop} playing={ps.playing} loading={ps.loading} visual={visual} />
                </div>
              </>
            ) : (
              <PlayerPanel song={song} settings={settings} onChange={changeSettings} onPlay={() => play()} onStop={stop} playing={ps.playing} loading={ps.loading} visual={visual} full={tier === 'xl'} />
            )}
          </aside>
        </>
      )}
      {dialog && Object.hasOwn(tools,dialog) && (
        <Sheet onClose={closeTool} title={dialog==='stage' && session ? session.name : dialog==='sheets' && song ? song.title : tools[dialog as Tool]}>
          {dialog==='practice' && song && <PracticeMenu open={openTool} share={()=>{
            setSession({name:song.title,songs:[song],settings});setDialog('band')
          }}/>}
          {dialog==='band' && session && <BandLinks {...session}/>}
          {dialog==='stage' && session && <Stage key={session.songs[0].id} session={session} start={stageStart} save={!received?undefined:async()=>{
            const {ids,apply}=prepareImport(session.songs,session.songs.length>1 ? session.name : undefined)
            const shared=session.settings
            const before=location.hash
            try {
              await saveData(u=>{
                const next=apply(u)
                if(!shared)return next
                return {...next,songPrefs:{...next.songPrefs,[ids[0]]:{tempo:shared.tempo,transpose:shared.transpose,repeats:shared.repeats,style:shared.style}}}
              })
            }catch{setToast('Could not save this set. Check free space and try again.');return}
            if(location.hash!==before)return
            setReceived(false);setSession(null);setDialog(null);setQuery('')
            const list=getState().user.playlists.find(p=>p.songs[0]===ids[0])
            go({list:list?`pl:${list.id}`:'imported',song:ids[0]},true)
            setToast(shared?'Chart saved. Reopen this link for the shared mix and practice settings.':'Saved to your library')
          }}/>}
          {dialog==='history' && <PracticeLog song={song} onOpen={id=>{const s=songById(id);if(s)start(s,false)}}/>}
          {dialog==='presets' && <Presets done={text=>{setToast(text);closeTool()}}/>}
          {dialog==='news' && <Changelog/>}
          {dialog==='find' && <form className="band-preset" onSubmit={e=>{
            e.preventDefault();if(!progression.trim())return
            openList('all');setLibraryHidden(false);setQuery(`chords: ${progression.trim()}`);closeTool()
          }}>
            <label>Consecutive chords<input style={{display:'block',width:'100%',padding:12,border:'1px solid var(--line)',background:'var(--field)',fontSize:18,borderRadius:8,marginBlock:12}} value={progression} onChange={e=>setProgression(e.target.value)} maxLength={96}/></label>
            <div>{['Dm7 G7 Cmaj7','Cm7 F7','ii V I'].map(p=><button type="button" key={p} onClick={()=>setProgression(p)}>{p}</button>)}</div>
            <p className="muted">Separate chords with spaces. Use ii V I to look in every key.</p><button className="btn primary big" type="submit">Search all songs</button></form>}
          {song && <Suspense fallback={<p>Loading…</p>}>
            {dialog==='harmony' && <HarmonyLab song={song} settings={settings} onClose={closeTool} onLoop={(first,last)=>{
              const selected:[number,number]=[first,last];setLoop(selected);closeTool();void player.play(song,{...settings,loop:selected})
            }}/>}
            {dialog==='guitar' && <GuitarTrainer song={song} settings={settings} onClose={closeTool}/>}
            {dialog==='sheets' && <SheetMusic song={song} settings={settings} onPlay={play} onStop={stop} playing={ps.playing} loading={ps.loading}/>}
          </Suspense>}
        </Sheet>
      )}
      {dialog === 'about' && song && (
        <Sheet onClose={() => setDialog(null)} title="Player">
          <PlayerPanel song={song} settings={settings} onChange={changeSettings} onPlay={() => play()} onStop={stop} playing={ps.playing} loading={ps.loading} visual={visual} />
        </Sheet>
      )}
      {dialog === 'print' && printChart && (
        <Sheet onClose={() => setDialog(null)} title="Print / PDF">
          <PrintSheet
            chart={printChart}
            opts={printOpts}
            onOpts={(o) => {
              setPrintOpts(o)
              savePrintOptions(o)
            }}
            onToast={setToast}
          />
        </Sheet>
      )}
      {/* not while editing: the saved chart isn't the draft on screen */}
      {printChart && !route.edit && (dialog === 'print' || printing) && <PrintRoot chart={printChart} opts={printOpts} />}
      {dialog === 'import' && (
        <ImportDialog
          onClose={() => setDialog(null)}
          onImported={(ids, n) => {
            setDialog(null)
            setToast(`Imported ${n} song${n === 1 ? '' : 's'}`)
            go({ list: 'imported', song: ids[0] ?? null })
          }}
        />
      )}
      {dialog === 'keys' && <KeyboardHelp onClose={() => setDialog(null)} />}
      {dialog === 'settings' && (
        <SettingsDialog
          prefs={prefs}
          onClose={() => setDialog(null)}
          onToast={setToast}
          onInstall={() => {
            setDialog(null)
            setInstallOpen(true)
          }}
        />
      )}
      {picker && userPl?.id === picker && <SongPicker playlist={userPl} songs={lists.live} favorites={user.favorites} viewed={user.viewed} onClose={() => setPicker(null)} />}
      {plMenu && <PlaylistMenu songIds={plMenu.ids} playlists={user.playlists} x={plMenu.x} y={plMenu.y} onClose={() => setPlMenu(null)} onToast={setToast} />}
      {diagramMenu && (
        <DiagramMenu
          x={diagramMenu.x}
          y={diagramMenu.y}
          value={prefs.diagrams}
          floating={prefs.diagramsFloating}
          onPick={(diagrams) => setPrefs((p) => ({ ...p, diagrams }))}
          onFloating={(diagramsFloating) => setPrefs((p) => ({ ...p, diagramsFloating }))}
          onClose={(refocus) => {
            setDiagramMenu(null)
            if (refocus) diagramBtn.current?.focus()
          }}
        />
      )}
      {installOpen && <InstallHint onClose={() => setInstallOpen(false)} />}
      {menu && (
        <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      )}
      {saveError ? (
        <div className="toast" role="alert">
          <span>Changes not saved. Check device storage.</span>
          <button onClick={() => void flushPersist().catch(() => {})}>Retry</button>
        </div>
      ) : toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              onClick={() => {
                toast.undo!()
                setToastState(null)
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      <RecordLayer songId={song?.id ?? null} />
    </div>
  )
}

/** Inline name field: Enter or leaving it saves, Esc keeps the old name. */
// the typed text lives outside the field, so it survives the field moving (an iPad turned between layouts)
let renameDraft: { name: string; text: string } | null = null

function RenameInput({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [v, setV] = useState(() => (renameDraft?.name === name ? renameDraft.text : name))
  const done = useRef(false)
  const finish = (n: string | null) => {
    if (done.current) return
    done.current = true
    renameDraft = null
    onDone(n)
  }
  return (
    <input
      className="rename"
      autoFocus
      value={v}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setV(e.target.value)
        renameDraft = { name, text: e.target.value }
      }}
      onBlur={() => finish(v.trim() ? v : null)}
      onKeyDown={(e) => {
        if (composing(e.nativeEvent)) return
        if (e.key === 'Enter') finish(v.trim() ? v : null)
        else if (e.key === 'Escape') {
          e.stopPropagation()
          finish(null)
        }
      }}
      aria-label="Playlist name"
      enterKeyHint="done"
      maxLength={80}
    />
  )
}

/** a dialog, sheet, popover or the sign-in window is open: the page's own shortcuts wait */
const MODAL = '[role="dialog"]:not(.overlay), [aria-modal="true"]:not(.overlay), .popover-catcher, .cl-modalBackdrop'
function modalOpen(): boolean {
  return !!document.querySelector(MODAL)
}

function KeyboardHelp({ onClose }: { onClose: () => void }) {
  const cmd = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const groups = [
    ['Library', [
      ['Search songs', '/', cmd + ' F', cmd + ' K'],
      ['Highlight a result in search', '↑', '↓'],
      ['Open highlighted song', 'Enter'],
      ['Previous or next song outside search', '↑', '↓'],
      ['Jump in the song list', 'Home', 'End', 'PgUp', 'PgDn'],
      ['Song actions', 'Shift F10'],
      ['Clear search, selection or loop', 'Esc'],
    ]],
    ['Chart', [
      ['Play or stop', 'Space'],
      ['Transpose a half step', '−', '+'],
      ['Change tempo by 5 bpm', '[', ']'],
      ['Toggle favorite', 'F'],
      ['Toggle memorize mode', 'M'],
      ['Edit chart', 'E'],
      ['Save in editor', cmd + ' S'],
    ]],
    ['Song list', [
      ['Extend selection', 'Shift ↑', 'Shift ↓'],
      ['Select all results', cmd + ' A'],
      ['Reorder in your playlist', 'Alt ↑', 'Alt ↓'],
      ['Remove from your playlist', 'Backspace', 'Delete'],
      ['Undo while the Undo button shows', cmd + ' Z'],
    ]],
  ] as const
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose} focusBody>
      <div className="shortcut-guide">
        {groups.map(([name, rows]) => (
          <section key={name}>
            <h4>{name}</h4>
            {rows.map(([action, ...keys]) => (
              <div key={action}><span>{action}</span><span>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</span></div>
            ))}
          </section>
        ))}
        <p className="muted">Press <kbd>?</kbd> outside a text field to show these shortcuts. Press <kbd>Esc</kbd> to close.</p>
      </div>
    </Sheet>
  )
}

function Sheet({ title, onClose, children, close = 'Done', focusBody }: { title: string; onClose: () => void; children: React.ReactNode; close?: string; focusBody?: boolean }) {
  const ref = useDialogFocus(focusBody ? '.sheet-body' : 'button')
  // Esc closes the sheet, unless the sign-in window is open over it
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !composing(e) && !document.querySelector('.cl-modalBackdrop')) onClose()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" ref={ref} aria-modal="true" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="sheet-head">
          <h3>{title}</h3>
          <button className="sheet-done" onClick={onClose}>
            {close}
          </button>
        </div>
        <div className="sheet-body" tabIndex={focusBody ? 0 : undefined}>{children}</div>
      </div>
    </div>
  )
}

/** Each link's songs, a link with many as its own playlist (like the iReal app shares them). */
function importParsed(parsed: ParsedLink[]): { ids: string[]; n: number } {
  let ids: string[] = []
  for (const { name, songs } of parsed) ids = ids.concat(importSongs(songs, name || undefined))
  return { ids, n: ids.length }
}

/** Shown in place of search results when the search box holds a chord chart link. */
function LinkImport({ links, onImport, onClear }: { links: string[]; onImport: (parsed: ParsedLink[]) => void; onClear: () => void }) {
  const all = useMemo(() => parseLinks(links), [links])
  const parsed = all.filter((p) => p.songs.length)
  const songs = parsed.flatMap((p) => p.songs)
  const cut = all.some((p) => p.truncated)
  if (!songs.length)
    return (
      <EmptyState icon="imported" title="No songs in this link" text="Copy the whole link again: it may have been cut off.">
        <button className="btn big" onClick={onClear}>
          Clear Search
        </button>
      </EmptyState>
    )
  const one = songs.length === 1 ? songs[0] : null
  const name = parsed.length === 1 ? parsed[0].name : ''
  const more = songs.length > 3 ? `, and ${(songs.length - 3).toLocaleString()} more` : ''
  return (
    <div className="link-import">
      <EmptyState
        icon="imported"
        title={one ? one.title : name || `${songs.length.toLocaleString()} songs`}
        text={one ? [one.composer, one.style, one.key].filter(Boolean).join(', ') : `${name ? `${songs.length.toLocaleString()} songs: ` : ''}${songs.slice(0, 3).map((s) => s.title).join(', ')}${more}`}
      >
        {cut && <p className="link-cut">The link looks cut off, so its last song is missing. Copy the whole link again to get it.</p>}
        <button className="btn primary big" onClick={() => onImport(parsed)}>
          {one ? 'Import This Song' : name ? 'Import This Playlist' : `Import ${songs.length.toLocaleString()} Songs`}
        </button>
        <button className="link" onClick={onClear}>
          Clear Search
        </button>
      </EmptyState>
    </div>
  )
}

function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (ids: string[], n: number) => void }) {
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const run = (src: string) => {
    setErr('')
    const links = findLinks(src)
    if (!links.length) {
      setErr('No chord chart links found. Paste an irealb:// link, or open an exported .html file.')
      return
    }
    const { ids, n } = importParsed(parseLinks(links))
    if (!n) setErr('Those links had no songs in them.')
    else onImported(ids, n)
  }
  return (
    <Sheet title="Import from iReal" onClose={onClose} close="Cancel">
      <p className="muted">Paste chord chart links (irealb://…) from forums, emails or exported playlists, or open a saved .html/.txt file. Everything stays on this device.</p>
      <textarea className="import-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="irealb://…" />
      {err && <div className="editor-errors">{err}</div>}
      <div className="two">
        <label className="btn file">
          Open File…
          <input
            type="file"
            accept=".html,.htm,.txt,text/html,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f) run(await f.text())
            }}
          />
        </label>
        <button className="btn primary" disabled={!text.trim()} onClick={() => run(text)}>
          Import
        </button>
      </div>
    </Sheet>
  )
}

/** a settings row: the name on the left, its value on the right */
function SetRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="set-row">
      <span>{label}</span>
      {children}
    </label>
  )
}

function SettingsDialog({ prefs, onClose, onToast, onInstall }: { prefs: AppPrefs; onClose: () => void; onToast: (s: string) => void; onInstall: () => void }) {
  return (
    <Sheet title="Settings" onClose={onClose}>
      <h4 className="set-title">Display</h4>
      <div className="set-group">
        <SetRow label="Instrument">
          <select value={prefs.instrument} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, instrument: value as Instrument }))}>
            {(Object.keys(TRANSPOSING) as Instrument[]).map((i) => (
              <option key={i} value={i}>
                {TRANSPOSING[i].name} ({TRANSPOSING[i].examples})
              </option>
            ))}
          </select>
        </SetRow>
        <SetRow label="Appearance">
          <select value={prefs.theme} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, theme: value as AppPrefs['theme'] }))}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="auto">Match system</option>
          </select>
        </SetRow>
        <SetRow label="Chord symbols">
          <select value={prefs.notation} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, notation: value as AppPrefs['notation'] }))}>
            <option value="symbols">Symbols (CΔ7, C−7)</option>
            <option value="text">Text (Cmaj7, Cm7)</option>
          </select>
        </SetRow>
        <SetRow label="Chord names">
          <select value={prefs.chordNames} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, chordNames: value as AppPrefs['chordNames'] }))}>
            <option value="letters">Letters (D−7, G7)</option>
            <option value="numbers">Numbers (2−7, 57, 1Δ7)</option>
            <option value="roman">Roman numerals (ii−7, V7, IΔ7)</option>
          </select>
        </SetRow>
        <SetRow label="Note spelling">
          <select value={prefs.spelling} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, spelling: value as AppPrefs['spelling'] }))}>
            <option value="auto">Automatic</option>
            <option value="flats">Flats (♭)</option>
            <option value="sharps">Sharps (♯)</option>
          </select>
        </SetRow>
        <SetRow label="Chord diagrams">
          <select value={prefs.diagrams} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, diagrams: value as AppPrefs['diagrams'] }))}>
            {DIAGRAM_MODES.map((mode) => <option key={mode} value={mode}>{DIAGRAM_LABELS[mode]}</option>)}
          </select>
        </SetRow>
        <SetRow label="Guitar and ukulele">
          <select value={prefs.leftHanded ? 'left' : 'right'} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, leftHanded: value === 'left' }))}>
            <option value="right">Right-handed</option>
            <option value="left">Left-handed</option>
          </select>
        </SetRow>
        <SetRow label="Guitar voicings">
          <select value={prefs.guitarVoicings} onChange={({ target: { value } }) => setPrefs((p) => ({ ...p, guitarVoicings: value as AppPrefs['guitarVoicings'] }))}>
            <option value="jazz">Jazz</option>
            <option value="open">Open</option>
          </select>
        </SetRow>
        <label className="set-row check">
          <span>Memorize mode</span>
          <input type="checkbox" checked={prefs.memorize} onChange={({ target: { checked } }) => setPrefs((p) => ({ ...p, memorize: checked }))} />
        </label>
        <label className="set-row check">
          <span>Show alternate chords</span>
          <input type="checkbox" checked={prefs.showAlt} onChange={({ target: { checked } }) => setPrefs((p) => ({ ...p, showAlt: checked }))} />
        </label>
      </div>
      <AccountSettings onToast={onToast} />
      <h4 className="set-title">More</h4>
      <div className="set-group">
        {canInstall() && (
          <button className="set-row" onClick={onInstall}>
            <span>{installLabel()}</span>
            <i className="set-chevron" aria-hidden />
          </button>
        )}
        <button
          className="set-row"
          onClick={async () => {
            const s = getState()
            const mine = allSongs().filter((x) => !x.id.startsWith('b') && !s.user.trash[x.id])
            if (!mine.length) return onToast('No songs of your own yet')
            await navigator.clipboard.writeText(encodeLink(mine, 'My Songs'))
            onToast(`Copied ${mine.length} songs as one link`)
          }}
        >
          <span>Copy All My Songs as a Link</span>
        </button>
        <button className="set-row danger" onClick={() => setPrefs((p) => ({ ...p, play: DEFAULT_SETTINGS }))}>
          <span>Reset Player Settings</span>
        </button>
      </div>
      <p className="muted small about">
        Jazzbook is free. Source code: <a href={REPO_URL} target="_blank" rel="noreferrer">github.com/ytkimirti/jazzbook</a>. Chord charts come from the free community playlists shared for iReal-format players (chord changes only). Piano: <a href="https://github.com/sfzinstruments/SalamanderGrandPiano" target="_blank" rel="noreferrer">Salamander Grand Piano v3</a> by Alexander Holm (<a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a>), trimmed and level-matched. Acoustic bass: Meatbass by Karoryfer Samples (CC0). Nylon guitar: Meta Nylon Guitar (CC0). Other instruments: MusyngKite soundfont (CC BY-SA 3.0), via midi-js-soundfonts. Drums and percussion: Virtuosity Drums by Versilian Studios and Karoryfer Samples (CC0); brushes are synthesized.
      </p>
    </Sheet>
  )
}

/** an empty list: an icon, what goes here, and how to fill it */
function EmptyState({ icon, title, text, children }: { icon: string; title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="pl-empty">
      <NavIcon kind={icon} />
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  )
}

const REPO_URL = 'https://github.com/ytkimirti/jazzbook'

/** App icon and the jazzbook.app wordmark, top left of the library, with a link to the source. */
function Brand() {
  return (
    <div className="brand" aria-label="Jazzbook">
      <img src="/favicon.svg" alt="" width={22} height={22} />
      <span>
        jazzbook<em>.app</em>
      </span>
      <a className="gh" href={REPO_URL} target="_blank" rel="noreferrer" title="Source code on GitHub" aria-label="Source code on GitHub">
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
        </svg>
      </a>
    </div>
  )
}

/** Small outline icons for the sidebar, in the style of the macOS sidebar. */
function NavIcon({ kind }: { kind: string }) {
  const d: Record<string, string> = {
    all: 'M9 17.5V6l10-2v11.5 M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z M19 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
    favorites: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
    viewed: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M12 7.5V12l3 2',
    imported: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M12 7.5v8 M8.5 12.5 12 16l3.5-3.5',
    edited: 'M5 5h8 M5 5v14h14v-8 M10 14l1-3.5 7.5-7.5 2.5 2.5-7.5 7.5z',
    mine: 'M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5',
    trash: 'M4.5 6.5h15 M9.5 6.5V4h5v2.5 M6.5 6.5l1 13.5h9l1-13.5 M10 10v6.5 M14 10v6.5',
    playlist: 'M4 6.5h10 M4 11h10 M4 15.5h6 M15 17.5V9l5-1.5 M15 17.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
    add: 'M12 5v14 M5 12h14',
    check: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M8.5 12.2l2.4 2.4 4.6-5',
    search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13z M15.5 15.5 20 20',
  }
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden>
      <path d={d[kind] ?? d.playlist} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** picks how chord diagrams show: every choice listed, the current one checked */
function DiagramMenu({ x, y, value, floating, onPick, onFloating, onClose }: { x: number; y: number; value: AppPrefs['diagrams']; floating: boolean; onPick: (mode: AppPrefs['diagrams']) => void; onFloating: (on: boolean) => void; onClose: (refocus: boolean) => void }) {
  // x is the button's right edge: the menu lines up under it
  const [ref, pos] = useOnScreen<HTMLDivElement>(x, y, [], true)
  useMenuKeys(ref, () => onClose(true))
  return (
    <>
      <div className="popover-catcher" onClick={() => onClose(false)} onContextMenu={(e) => (e.preventDefault(), onClose(false))} />
      <div className="menu pl-menu diagram-menu" ref={ref} style={pos} role="menu" aria-label="Chord diagrams" onClick={(e) => e.stopPropagation()}>
        <div className="menu-label">Chord Diagrams</div>
        {DIAGRAM_MODES.map((mode) => (
          <button
            key={mode}
            role="menuitemradio"
            aria-checked={mode === value}
            onClick={() => {
              onPick(mode)
              onClose(true)
            }}
          >
            <span className="menu-check" aria-hidden>
              {mode === value ? '✓' : ''}
            </span>
            <span className="menu-text">{DIAGRAM_LABELS[mode]}</span>
          </button>
        ))}
        <hr />
        {/* the live voicing is a strip across the chart already; the window holds piano, guitar and ukulele diagrams */}
        <button
          role="menuitemcheckbox"
          aria-checked={floating}
          disabled={value === 'off' || value === 'live'}
          onClick={() => {
            onFloating(!floating)
            onClose(true)
          }}
        >
          <span className="menu-check" aria-hidden>
            {floating ? '✓' : ''}
          </span>
          <span className="menu-text">Floating window</span>
        </button>
      </div>
    </>
  )
}

function ContextMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const [ref, pos] = useOnScreen<HTMLDivElement>(menu.x, menu.y, [menu.items])
  useMenuKeys(ref, onClose)
  return (
    <div className="menu" role="menu" ref={ref} style={pos} onClick={(e) => e.stopPropagation()}>
      {menu.items.map((it, i) => (
        <Fragment key={it.label}>
          {(it.group || it.sep) && i > 0 && <hr />}
          {it.group && <div className="menu-label">{it.group}</div>}
          <button
            role="menuitem"
            className={it.danger ? 'danger' : ''}
            onClick={() => {
              onClose()
              it.action()
            }}
          >
            {it.label}
          </button>
        </Fragment>
      ))}
    </div>
  )
}
