# Tune it

A music player for Windows that puts YouTube Music, Spotify and the music files on your PC in one
app, with one queue. It takes its colours from the cover that's playing, moves with the beat, and
shows lyrics in time with the song.

![Tune it's Home page, with a song playing](docs/screenshots/home.jpg)

## What it does

- **One player for everything.** Search, queue and playlists mix songs from every source.
- **A Home built from your accounts.** See picks from YouTube Music, from Spotify, or both mixed.
- **Lyrics in time with the music,** in the app or floating over your desktop, in eight styles.
- **Visuals that follow the beat.** Glowing waves around the app or your whole screen, and a full-screen
  player where the cover can be a vinyl record or a CD.
- **A mini player** in three styles: Strip, Card and Disc.
- **Incognito.** Listen without saving anything on this PC or to your YouTube history.
- **Ad blocking** in the YouTube Music and Spotify pages. You can turn it off in Settings.
- **Your look.** Themes, fonts, layouts, an equalizer, and plenty more in Settings.

| The player | Mini player: Card | Mini player: Disc |
|---|---|---|
| <img src="docs/screenshots/player.jpg" width="400" alt="The player with the cover as a vinyl record"> | <img src="docs/screenshots/mini-card.jpg" width="240" alt="Card mini player with a dotted cover"> | <img src="docs/screenshots/mini-disc.jpg" width="200" alt="Disc mini player with a half disc"> |

## Get started

You need Windows 11 (Windows 10 is untested), [Node.js](https://nodejs.org) 22.12 or newer, and
[Git](https://git-scm.com). In the project folder, run:

```powershell
npm install
```

```powershell
npm start
```

There's no installer yet, so `npm start` is how you open the app each time.

Then, in the app:

1. **YouTube Music:** go to **Sources → Accounts** and choose **Sign in with Google**. It works
   without an account too, but signing in brings in your own mixes and library, and YouTube sometimes
   won't play for guests.
2. **Spotify (optional):** choose **Sources → Browse Spotify** and sign in on Spotify's own page.
3. **Music on your PC (optional):** add folders in **Library**, or drop files onto the window. It plays
   MP3, FLAC, M4A, AAC, OGG, Opus, WAV and WebM.

You can also paste a Spotify or YouTube link into Search.

## Choose your main service

At the top of Settings, **Main service** decides where Spotify songs play and what you see first:

| Choose | Spotify songs play on | Home and search start with |
|---|---|---|
| YouTube Music | YouTube Music | YouTube Music |
| Spotify | Spotify, inside Tune it | Spotify |
| Hybrid | Spotify, inside Tune it | A mix on Home, YouTube Music in search |

You don't need Spotify Premium. If a Spotify song can't play on Spotify, Tune it finds the same song
on YouTube Music.

## Handy shortcuts

| Key | What it does |
|---|---|
| Space | Play or pause |
| ← / → | Back or forward 5 seconds |
| Ctrl + ← / → | Previous or next song |
| F | Full-screen player |
| L / Q | Lyrics / queue |
| Ctrl + K | Search |
| Ctrl + R | Refresh the page; the music keeps playing |
| Ctrl + Shift + N | Incognito on or off |

The full list is in Settings → Shortcuts.

## Your data

Your settings, likes, playlists and history stay on this PC, in `%APPDATA%\Tune it`. Tune it has no
server and collects nothing about you. It does connect to:

- YouTube Music and Spotify, with your own sign-in
- [LRCLIB](https://lrclib.net), which gets the song's title, artist, album and length to find lyrics
- the ad blocker's list provider, for its block lists

## If it uses too much memory

Tune it runs a full browser inside, so expect roughly 750 MB to 1.1 GB while music plays. To cut that to about
400 MB, turn on **Settings → Performance → Low memory mode** and restart. It looks the same, but waves and
scrolling are a little less smooth, and the full-screen player uses more of your processor.

## Good to know

- It works by running the real YouTube Music and Spotify pages inside the app. When those sites
  change, something can stop working until the app is updated.
- Songs that play on Spotify itself still count in your Spotify history, even in incognito.

## Working on the code

It's plain JavaScript on Electron, with no build step:

- `src/main`: the app itself, its windows, files and ad blocking
- `src/preload`: the bridges to the YouTube Music and Spotify pages
- `src/renderer`: everything you see

Run the tests with:

```powershell
npm test
```

## Licence and credits

[MIT](LICENSE). Lyrics come from LRCLIB, ad blocking uses
[Ghostery's engine](https://github.com/ghostery/adblocker), and Electron is the
[castLabs build](https://github.com/castlabs/electron-releases). The fonts are Bricolage Grotesque,
Fraunces and Unbounded.

Tune it isn't affiliated with YouTube or Spotify.
