<img src="public/icon-192.png" width="72" alt="" align="left" />

# Jazzbook

A free chord-chart player for jazz standards and more. It runs in the browser on iPhone, iPad and desktop, installs as an app, and works offline.

**Live:** https://jazzbook.app · **Source:** https://github.com/ytkimirti/jazzbook

![Desktop: library, chart and player](docs/screenshots/desktop.png)

## What it does

- **2,300+ chord charts.** Chord changes only (no melodies or lyrics), decoded from the free community playlists in the open `irealb://` format, plus 101 standards the main playlists lack, picked from charts shared on the iReal Pro forums (`data/community-charts.json` links each one to its forum thread). Search, sort, favorites, playlists, recently viewed and edited.
- **Playlists for jazz students.** 47 practice exercises written for Jazzbook (blues forms, ii-V-I and dominant workouts in all 12 keys, modal vamps, odd meters, rhythm changes and more), the Jam Session Top 200 ranked from twelve sources, the 57 standards from Open Studio's rapid-fire video, the top 100 most recorded standards and a list of first tunes for beginners.
- **Charts that read like a real book.** Big condensed chord symbols with the flat raised and the quality stacked under it, repeat brackets, endings, codas, segnos, section boxes and time signatures. Crowded bars are measured and squeezed so nothing overlaps.
- **Play-along backing.** Piano or guitar comping, bass, drums and an optional pad in 35 styles (swing, bossa, samba, latin, funk, waltz, ballad and more). Repeats, tempo, transpose, half or double bar length, count-in, metronome, reverb, embellished chords.
- **Loop any bars.** Drag across bars (touch and hold, then drag, on a phone or tablet) to select them; play loops the selection until you tap the chart again.
- **Real recorded sounds.** A sampled grand piano, upright bass and a recorded jazz kit with ride, hi-hats, snare, kick and hand percussion.
- **Practice modes.** Raise the tempo every chorus, or move the key every chorus (up a half step, around the cycle of fourths, a random key, and so on).
- **Easy transcription.** Write a chart as plain text (`[A] Cmaj7 | Am7 | Dm7 G7 |`) with a keypad for chords and symbols and a live preview next to it.
- **Sharing.** Import and export `irealb://` links and playlists, share links, print or save as PDF, export MIDI and WAV.
- **Chord diagrams** for piano, guitar and ukulele.
- **Your data, your choice.** Everything works without an account and stays on your device. Optionally sign in to sync favorites, playlists, your songs and edits across devices, or back up everything to a file and restore it anywhere.

<p align="center"><img src="docs/screenshots/phone.png" alt="Phone: song list and chart" width="640"></p>

![Editor with live preview](docs/screenshots/editor.png)

## Keyboard

Press `?` for the shortcut guide. Use `/` or `Cmd/Ctrl+F` to search. Press `↑` or `↓` to cycle through results while typing, then `Enter` to open the result and leave search. On a narrow screen, the list stays visible until you press Enter.

In the song list, `Home`, `End`, `Page Up` and `Page Down` jump through results. Hold Shift to extend a selection. `Shift+F10` opens song actions. In your own unfiltered playlist, `Alt+↑` and `Alt+↓` reorder the open song.

`Space` plays or stops, `+` and `-` transpose, and `[` and `]` change the tempo by 5 bpm. Use `F` for favorites, `M` for memorize mode, `E` to edit and `Cmd/Ctrl+S` to save.

## Develop

```sh
bun install
bun run dev        # dev server, with /api served from api/ (needs .env.local for sign-in and sync)
bun test           # form, timing and round-trip checks over the whole library
bun run build      # typecheck and production build
```

- Library data: `bun scripts/build-data.ts <saved main-playlists.html>` writes `public/data/library.json`. Built-in song ids are hashes of title and composer, so rebuilding keeps favorites and edits. The exercises (`src/data/exercises.ts`, plain-text charts) and the built-in playlists (`src/data/playlists.ts`, titles matched to the library) are added on every build; `bun scripts/build-data.ts --playlists` refreshes just those. Both also write the charts in `data/community-charts.json` (replacing the copies from the last build); `src/lib/community.test.ts` checks them.
- Instrument and drum samples: `bun scripts/build-samples.ts` downloads, trims and encodes them into `public/samples/` (needs ffmpeg and unzip).
- Stack: Vite, React, TypeScript, Web Audio. User data lives in IndexedDB and syncs between open tabs.
- Optional accounts and sync: Clerk for sign-in (loaded from Clerk's CDN only to sign in or out, for the account screens, and for a sync request's session token; a signed-in device runs from the account it saved, offline too) and a Vercel Function, `api/sync.ts`, that stores each account's data in Upstash Redis. Local dev reads `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `VITE_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from `.env.local` (`vercel -Q ~/.vercel-ytkimirti env pull .env.local`); `bun run dev -- --port 4565` then serves the app and `/api/sync` together. Sync design notes are at the top of `src/sync/session.ts`, `src/sync/schema.ts` and `src/sync/engine.ts`.
- Backup: Settings > Back up my data writes a versioned JSON file; Restore from file merges it in or replaces local data.
- Deploy: Vercel, personal account (`vercel -Q ~/.vercel-ytkimirti deploy --prod`).

## Credits

- Piano: [Salamander Grand Piano v3](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)). Jazzbook trims, level-matches and encodes four stereo velocity layers as MP3.
- Acoustic bass: [Meatbass](https://github.com/sfzinstruments/karoryfer.meatbass) by Karoryfer Samples (CC0). Jazzbook retunes and level-matches three pizzicato takes at each of three dynamics.
- Nylon guitar: [Meta Nylon Guitar](https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/meta-nylon-guitar) (CC0). Jazzbook retunes and level-matches the stereo fingerstyle and picked recordings.
- Other instruments: MusyngKite soundfont (CC BY-SA 3.0), rendered by [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts). The derived samples in `public/samples` keep that license.
- Drums and percussion: [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios and Karoryfer Samples (CC0). Brushes and the Beep click are synthesized.
- Count-in sticks: [Drumsticks small room](https://freesound.org/people/voxlab/sounds/653344/) takes 1, 2, 6, 7 and 8 by voxlab on Freesound (CC0).
- Chord font: Open Sans (SIL Open Font License).

## License

The code is MIT licensed (see `LICENSE`). The sounds and the font keep their own licenses, listed under Credits.
