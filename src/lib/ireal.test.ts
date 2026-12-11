import { describe, expect, test } from 'bun:test'
import { encodeLink, findLinks, parseLinks } from './ireal'

const STELLA =
  'irealb://Stella%20By%20Starlight%20%2D%20Slasherized=Young%20Victor==Medium%20Swing=Bb==1r34LbKcu7XyQ%7CZL==0=0==='

describe('findLinks', () => {
  test('a bare link, trimmed of the text around it', () => {
    expect(findLinks(STELLA)).toEqual([STELLA])
    expect(findLinks(`  check this out ${STELLA}\n`)).toEqual([STELLA])
  })

  test('the old irealbook:// format', () => {
    const l = 'irealbook://Blues=Me=Medium%20Swing=F=n=C7'
    expect(findLinks(l)).toEqual([l])
  })

  test('several links in an exported .html file, &amp; unescaped', () => {
    const html = `<a href="${STELLA}">Stella</a><br><a href="irealb://A=B==Swing=C==x&amp;y==0=0">A</a>`
    expect(findLinks(html)).toEqual([STELLA, 'irealb://A=B==Swing=C==x&y==0=0'])
  })

  test('a link encoded inside a Jazzbook share URL', () => {
    const url = `https://jazzbook.app/#import=${encodeURIComponent(STELLA)}`
    expect(findLinks(url)).toEqual([STELLA])
  })

  test('an encoded link ends at the next URL parameter', () => {
    const url = `https://example.com/?chart=${encodeURIComponent(STELLA)}&ref=reddit`
    expect(findLinks(url)).toEqual([STELLA])
  })

  test('any capitalization of the scheme', () => {
    for (const l of ['IREALB://A=B==Swing=C==x==0=0', 'Irealb://A=B==Swing=C==x==0=0']) {
      expect(findLinks(l)).toEqual([l])
      expect(parseLinks(findLinks(l))[0].songs).toHaveLength(1)
    }
    expect(parseLinks(findLinks('IREALBOOK://Blues=Me=Medium%20Swing=F=n=C7'))[0].songs[0].music).toBe('C7')
  })

  test('a bare link inside a URL parameter stops at the next parameter', () => {
    const pl = encodeLink([SONG, { ...SONG, title: 'Second' }], 'My Gig')
    for (const l of [STELLA, pl]) expect(findLinks(`https://x.com/?u=${l}&utm_source=x&b=1`)).toEqual([l])
    expect(parseLinks(findLinks(`https://x.com/?u=${pl}&utm_source=x`))[0].name).toBe('My Gig')
  })

  test('a share link cut off inside an escape still reads, up to the cut', () => {
    const url = `https://jazzbook.app/#import=${encodeURIComponent(STELLA)}`
    for (const cut of [url.length - 1, url.length - 2, url.indexOf('%2520By') + 3]) {
      const found = findLinks(url.slice(0, cut))
      expect(found).toHaveLength(1)
      expect(STELLA.startsWith(found[0])).toBe(true)
    }
    // cut inside a multi-byte character: the half character is dropped
    expect(findLinks(`x irealb%3A%2F%2FCaf%25C3%25A9=A`)).toEqual(['irealb://Caf%C3%A9=A'])
    expect(findLinks('irealb%3A%2F%2F%E0%A4%A')).toEqual(['irealb://'])
    expect(parseLinks(['irealb://'])).toEqual([{ name: '', songs: [], truncated: true }])
  })

  test('ordinary searches and other URLs find nothing', () => {
    for (const q of ['', 'stella', 'Stella By Starlight', 'ireal', 'irealb:/', 'https://www.irealpro.com/']) expect(findLinks(q)).toEqual([])
  })
})

const SONG = { id: 'x', title: 'A', composer: 'B C', style: 'Swing', key: 'C', transpose: 0, music: '{C^7 |D-7 G7 }', groove: '', bpm: 0, repeats: 0 }

describe('parseLinks', () => {
  test('reads the pasted Stella link into a playable song', () => {
    const [p] = parseLinks(findLinks(STELLA))
    expect(p.songs).toHaveLength(1)
    expect(p.songs[0]).toMatchObject({ title: 'Stella By Starlight - Slasherized', composer: 'Victor Young', style: 'Medium Swing', key: 'Bb' })
  })

  test('empty composer and style fields are not playlist separators', () => {
    const songs = [{ ...SONG, composer: '', style: '' }, SONG, { ...SONG, composer: '' }]
    const [p] = parseLinks([encodeLink(songs, 'A = B')])
    expect(p.songs.map((s) => s.title)).toEqual(['A', 'A', 'A'])
    expect(p.songs[0].music).toBe(SONG.music)
    expect(p.name).toBe('A = B')
  })

  test('a playlist link keeps its name and every song', () => {
    const link = encodeLink([SONG, { ...SONG, title: 'Second' }], 'My Gig')
    const [p] = parseLinks(findLinks(`here: ${link}`))
    expect(p.name).toBe('My Gig')
    expect(p.songs.map((s) => s.title)).toEqual(['A', 'Second'])
  })

  test('broken links are skipped', () => {
    expect(parseLinks(['not a link', 'irealb://only=two'])).toEqual([{ name: '', songs: [], truncated: true }])
  })

  test('a cut-off playlist drops its half-copied last song and is not named after it', () => {
    const songs = ['One', 'Two', 'Three', 'Song 4'].map((title) => ({ ...SONG, title }))
    // as pasted: "=" left bare, the way the iReal app shares links
    const full = encodeLink(songs, 'My Gig').replace(/%3D/g, '=')
    const last = full.indexOf('Song%204')
    // cut inside the last song's music, its fields, inside an escape, and right after its title's "="
    // (a cut before that "=" reads as a playlist name: the two look the same)
    for (const end of [full.indexOf('1r', last) + 2, last + 14, last + 11, last + 9]) {
      const [p] = parseLinks(findLinks(full.slice(0, end)))
      expect(p.truncated).toBe(true)
      expect(p.name).toBe('')
      expect(p.songs.map((s) => s.title)).toEqual(['One', 'Two', 'Three'])
    }
    // cut inside the playlist name: every song is there
    const [p] = parseLinks([full.slice(0, -3)])
    expect(p.truncated).toBeUndefined()
    expect(p.songs).toHaveLength(4)
  })

  test('complete links are never marked cut off', () => {
    for (const l of [STELLA, encodeLink([SONG]), encodeLink([SONG], 'Solo'), 'irealbook://Blues=Me=Medium%20Swing=F=n=C7']) expect(parseLinks([l])[0].truncated).toBeUndefined()
  })
})
