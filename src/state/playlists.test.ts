import { describe, expect, test } from 'bun:test'
import * as pl from './playlists'
import type { Playlist, UserData } from './store'

const user = (playlists: Playlist[] = []): UserData => ({
  songs: {},
  trash: {},
  playlists,
  viewed: {},
  edited: {},
  imported: {},
  songPrefs: {},
  favorites: {},
  deleted: {},
})
const songsOf = (u: UserData, id = 'p') => u.playlists.find((p) => p.id === id)?.songs

describe('playlists', () => {
  test('create keeps songs unique and names do not clash', () => {
    let u = pl.create(user(), 'p', 'Tunes I Know', ['a', 'b', 'a'])
    expect(songsOf(u)).toEqual(['a', 'b'])
    expect(pl.uniqueName('tunes i know', u.playlists)).toBe('tunes i know 2')
    u = pl.create(u, 'q', pl.uniqueName('Tunes I Know', u.playlists))
    expect(pl.uniqueName('Tunes I Know', u.playlists)).toBe('Tunes I Know 3')
    expect(pl.uniqueName('  ', [])).toBe('Untitled Playlist')
  })

  test('add skips songs already there, remove takes several', () => {
    let u = pl.create(user(), 'p', 'x', ['a'])
    u = pl.addSongs(u, 'p', ['b', 'a', 'c', 'b'])
    expect(songsOf(u)).toEqual(['a', 'b', 'c'])
    u = pl.removeSongs(u, 'p', ['a', 'c'])
    expect(songsOf(u)).toEqual(['b'])
  })

  test('toggle adds the missing songs unless all are in', () => {
    let u = pl.create(user(), 'p', 'x', ['a'])
    const add = pl.songToggle(u.playlists[0], ['a', 'b'])
    u = add(add(u))
    expect(songsOf(u)).toEqual(['a', 'b'])
    const remove = pl.songToggle(u.playlists[0], ['a', 'b'])
    u = remove(remove(u))
    expect(songsOf(u)).toEqual([])
    u = pl.songToggle(u.playlists[0], ['c'])(u)
    expect(songsOf(u)).toEqual(['c'])
  })

  test('move down lands after the target, move up before it', () => {
    const u = pl.create(user(), 'p', 'x', ['a', 'b', 'c', 'd'])
    const move = pl.songMove(u.playlists[0], 'a', 'c')
    expect(songsOf(move(move(u)))).toEqual(['b', 'c', 'a', 'd'])
    expect(songsOf(pl.songMove(u.playlists[0], 'd', 'b')(u))).toEqual(['a', 'd', 'b', 'c'])
    expect(songsOf(pl.songMove(u.playlists[0], 'a', 'd')(u))).toEqual(['b', 'c', 'd', 'a'])
    expect(songsOf(pl.songMove(u.playlists[0], 'b', 'b')(u))).toEqual(['a', 'b', 'c', 'd'])
    expect(songsOf(pl.songMove(u.playlists[0], 'zz', 'b')(u))).toEqual(['a', 'b', 'c', 'd'])
  })

  test('rename ignores blank names', () => {
    let u = pl.create(user(), 'p', 'x')
    u = pl.rename(u, 'p', '  ')
    expect(u.playlists[0].name).toBe('x')
    u = pl.rename(u, 'p', ' Ballads ')
    expect(u.playlists[0].name).toBe('Ballads')
  })

  test('every way of naming a list keeps names unique, built-ins included, and at most 80 characters', () => {
    const builtins: Playlist[] = [{ id: 'top-100', name: 'Top 100 Jazz Standards', songs: [], builtin: true }]
    let u = pl.create(user(), 'p', 'Ballads')
    u = pl.create(u, 'q', 'Blues')
    // rename onto another list's name, or a built-in's
    u = pl.rename(u, 'q', 'ballads', builtins)
    expect(u.playlists[1].name).toBe('ballads 2')
    u = pl.rename(u, 'q', 'top 100 jazz standards', builtins)
    expect(u.playlists[1].name).toBe('top 100 jazz standards 2')
    // a list keeps its own name, or changes only its case
    u = pl.rename(u, 'p', 'BALLADS', builtins)
    expect(u.playlists[0].name).toBe('BALLADS')
    // create (import too goes through create)
    u = pl.create(u, 'r', 'Top 100 Jazz Standards', [], builtins)
    expect(u.playlists[2].name).toBe('Top 100 Jazz Standards 3')
    // long names are cut to 80, and the number still fits
    const long = 'x'.repeat(120)
    u = pl.create(u, 's', long)
    expect(u.playlists[3].name).toBe('x'.repeat(pl.NAME_MAX))
    u = pl.create(u, 't', long)
    expect(u.playlists[4].name).toBe(`${'x'.repeat(pl.NAME_MAX - 2)} 2`)
    u = pl.rename(u, 't', long)
    expect(u.playlists[4].name).toBe(`${'x'.repeat(pl.NAME_MAX - 2)} 2`)
    expect(u.playlists.every((p) => p.name.length <= pl.NAME_MAX)).toBe(true)
    const copy = pl.duplicate(u, { id: 'b', name: 'y'.repeat(80), songs: [], builtin: true }, 'c')
    expect(copy.playlists.at(-1)!.name.length).toBe(pl.NAME_MAX)
  })

  test('delete and undo puts the playlist back in place', () => {
    let u = user([
      { id: 'a', name: 'A', songs: [] },
      { id: 'b', name: 'B', songs: ['s'] },
      { id: 'c', name: 'C', songs: [] },
    ])
    const gone = u.playlists[1]
    u = pl.remove(u, 'b')
    expect(u.playlists.map((p) => p.id)).toEqual(['a', 'c'])
    u = pl.insert(u, gone, 1)
    expect(u.playlists.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(pl.insert(u, gone, 0)).toBe(u)
  })

  test('duplicating a built-in list makes an editable user copy', () => {
    const builtin: Playlist = { id: 'top-100', name: 'Top 100', songs: ['a', 'b'], builtin: true, source: 'https://x' }
    let u = pl.duplicate(user(), builtin, 'mine', [builtin])
    expect(u.playlists).toEqual([{ id: 'mine', name: 'Top 100 (my copy)', songs: ['a', 'b'] }])
    u = pl.removeSongs(u, 'mine', ['a'])
    expect(builtin.songs).toEqual(['a', 'b'])
    u = pl.duplicate(u, builtin, 'again', [builtin])
    expect(u.playlists.map((p) => p.name)).toEqual(['Top 100 (my copy)', 'Top 100 (my copy) 2'])
  })

  test('a copy name never matches a built-in list either', () => {
    const builtins: Playlist[] = [
      { id: 'x', name: 'Top 100', songs: [], builtin: true },
      { id: 'y', name: 'Top 100 (my copy)', songs: [], builtin: true },
    ]
    const u = pl.duplicate(user(), builtins[0], 'mine', builtins)
    expect(u.playlists[0].name).toBe('Top 100 (my copy) 2')
  })

  test('undo of a removal puts only the removed songs back, keeping songs added since', () => {
    const before = ['a', 'b', 'c', 'd']
    let u = pl.create(user(), 'p', 'x', before)
    u = pl.removeSongs(u, 'p', ['b', 'd'])
    u = pl.addSongs(u, 'p', ['e'])
    u = pl.restoreSongs(u, 'p', before, ['b', 'd'])
    expect(songsOf(u)).toEqual(['a', 'b', 'c', 'd', 'e'])
    // the first song, and a song that came back meanwhile, are not doubled
    u = pl.create(user(), 'p', 'x', ['a', 'b'])
    u = pl.removeSongs(u, 'p', ['a', 'b'])
    u = pl.addSongs(u, 'p', ['b', 'z'])
    u = pl.restoreSongs(u, 'p', ['a', 'b'], ['a', 'b'])
    expect(songsOf(u)).toEqual(['a', 'b', 'z'])
    // a deleted playlist stays deleted
    expect(pl.restoreSongs(pl.remove(u, 'p'), 'p', ['a'], ['a']).playlists).toEqual([])
  })

  test('duplicating a user list puts the copy right after it', () => {
    let u = user([
      { id: 'a', name: 'A', songs: ['x'] },
      { id: 'b', name: 'B', songs: [] },
    ])
    u = pl.duplicate(u, u.playlists[0], 'a2')
    expect(u.playlists.map((p) => [p.id, p.name])).toEqual([
      ['a', 'A'],
      ['a2', 'A 2'],
      ['b', 'B'],
    ])
  })
})
