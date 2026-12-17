<img src="public/icon-192.png" width="72" alt="" align="left" />

# Jazzbook

[Open Jazzbook](https://jazzbook.app) to play along with jazz standards in your browser. Pick a tune, set the key and tempo, and follow the highlighted bars as the band plays. It’s free, works on phones, tablets and computers, and needs no account.

![Autumn Leaves playing in G minor at 120 bpm, with the Jam Session Top 200 playlist on the left and the band mixer on the right](docs/screenshots/desktop.png)

## Practice a ii–V–I

1. Open [All The Things You Are](https://jazzbook.app/#s=b1oah57d) and choose **Practice → Harmony**.
2. Select **Loop bars 2–4** to repeat B♭m7, E♭7 and A♭maj7. Try playing just the thirds and sevenths shown in the harmonic map.
3. Tap the chart to clear the loop. To repeat a different passage, drag across the bars. On a touchscreen, hold the first bar, then drag.

<p align="center">
  <img src="docs/screenshots/harmony.png" width="45%" alt="Harmony shows the thirds and sevenths of the ii–V–I in A-flat and a button to loop bars 2 to 4" />
  <img src="docs/screenshots/phone.png" width="45%" alt="All The Things You Are on a phone with bars 2 to 4 highlighted during playback" />
</p>

To find the same progression in other tunes, choose **Find by chords** on the home screen and enter `ii V I`. Jazzbook searches in every key.

## Play along

- **Find a tune.** Browse 2,500+ chord charts and exercises, including the Jam Session Top 200 and First Tunes for Beginners. The charts show chord changes only, without melodies or lyrics.
- **Choose your part.** Select **I play…** on the home screen. Choose piano to hear just bass and drums, or trumpet to read a B♭ part. Adjust the mix, style, count-in and metronome in the player.
- **Work up to tempo.** Increase the tempo each chorus, cycle through keys or hide the chords in memorize mode. **Reset** restores the song’s original tempo, key, repeats and style while keeping your chart edits.
- **Check your progress.** Record an audio or video take to hear yourself with the band. Open **History** to see practice time, tempos and completed choruses.

## Write charts and share a set

Type a chart as plain text or use the chord keypad. The preview updates as you write. For example, `[A] 4/4 Cmaj7 | Am7 | Dm7 G7 | Cmaj7 |` puts two chords in the third bar.

![Blue Bossa in the editor, with the chord keypad and plain text on the left and the chart preview on the right](docs/screenshots/editor.png)

- **Bring your own music.** Paste an `irealb://` link to import a song or playlist. To read a PDF or image alongside the backing, open **Practice → Sheet music**.
- **Share a setlist.** Open a playlist and choose **Share**. Anyone with the link can open the songs in order without signing in. Choose **Perform** for a full-screen chart.
- **Share a practice session.** Use **Practice → Share practice session** to send a tune with your loop, tempo, key and mix. You can also print a chart, save it as a PDF or export the backing as MIDI or WAV.

## Offline use and sync

You can install Jazzbook from your browser. Open it online first and give the instrument samples time to download before practicing offline.

Jazzbook saves your library on this device. Use **Settings** to back it up to a file or sign in to sync favorites, playlists, songs and edits across devices. Recordings and attached sheet music stay on the device. [Privacy details](https://jazzbook.app/privacy)

## Keyboard shortcuts

| Action | Keys |
| --- | --- |
| Search | `/`, `Ctrl+F` or `⌘F` |
| Browse results without interrupting playback | `↑` or `↓`, then `Enter` to open |
| Play or stop | `Space` |
| Transpose by a semitone | `-` or `+` |
| Change tempo by 5 bpm | `[` or `]` |
| Toggle favorite or memorize mode | `F` or `M`, respectively |
| Edit and save a chart | `E`, then `Ctrl+S` or `⌘S` |
| Show all shortcuts | `?` |

## Run locally

Jazzbook uses React, TypeScript, Vite and Web Audio. The repository includes the chart library and samples. You can run the player and editor without credentials.

```sh
bun install
bun run dev
```

Run `bun test --timeout 30000` for the test suite, including checks across the full library. Run `bun run build` to typecheck and build for production.

### Optional sign-in and sync

The Vite dev server also serves the functions in [api/](api/). To test sign-in, set `VITE_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in `.env.local`. For sync, use `JB_MEMORY_STORE=1` for temporary local storage or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for persistent storage. Restart the dev server after changing these values.

### Rebuild the library and sounds

- `bun scripts/build-data.ts --playlists` refreshes [exercises](src/data/exercises.ts), [playlists](src/data/playlists.ts) and [community charts](data/community-charts.json) in [the bundled library](public/data/library.json). Each community chart links to its source on the iReal Pro forums.
- `bun scripts/build-data.ts main-playlists.html` rebuilds the full library from a saved HTML page containing the community’s `irealb://` playlist links.
- `bun scripts/build-samples.ts` downloads and encodes missing instrument samples. It requires FFmpeg and unzip.

## Credits

- Piano: [Salamander Grand Piano v3](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)). Jazzbook trims, level-matches and encodes four stereo velocity layers as MP3.
- Acoustic bass: [Meatbass](https://github.com/sfzinstruments/karoryfer.meatbass) by Karoryfer Samples (CC0). Jazzbook retunes and level-matches three pizzicato takes at each of three dynamics.
- Nylon guitar: [Meta Nylon Guitar](https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/meta-nylon-guitar) (CC0). Jazzbook retunes and level-matches the stereo fingerstyle and picked recordings.
- Other instruments: MusyngKite soundfont (CC BY-SA 3.0), rendered by [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts). The derived samples in `public/samples` keep that license.
- Drums and percussion: [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios and Karoryfer Samples (CC0). Brushes and the Beep click are synthesized.
- Count-in sticks: [Drumsticks small room](https://freesound.org/people/voxlab/sounds/653344/) takes 1, 2, 6, 7 and 8 by voxlab on Freesound (CC0).
- Chord font: Open Sans (SIL Open Font License).

## License

The code is licensed under the [MIT License](LICENSE). The sounds and the font keep their own licenses, listed under Credits.
