# Schaaklab

Chess training on your own games. Schaaklab fetches your games from chess.com or lichess, analyses every
move with Stockfish and turns your own mistakes into puzzles.

- **Game review**: every move rated from brilliant to blunder, with an evaluation bar, accuracy and a coach.
- **Puzzles from your mistakes**, with a puzzle rating and spaced review of the ones you missed.
- **Insights**: where your points go, accuracy by phase, the clock and your mistakes, openings, how you lost.
- **Analysis board** with Stockfish, or play against it. Draw arrows and squares with the right mouse button,
  premove, and castle by dragging the king onto its rook.

Schaaklab is not affiliated with chess.com or lichess.

## Windows app

Download `Schaaklab-Setup-<version>.exe` from the
[latest release](https://github.com/rezancomak/schaaklab/releases/latest) and run it. No administrator rights
are needed: it installs for the current user in `%LOCALAPPDATA%\Programs\Schaaklab`. The setup is not
code-signed, so the first time Windows SmartScreen says *Windows protected your PC*: choose *More info*, then
*Run anyway*.

Fill in a chess.com or lichess username on the import screen; Schaaklab fetches your games and analyses them
with the built-in Stockfish 19. Games and progress are stored only on your computer, in
`%APPDATA%\Schaaklab`. Uninstalling or updating leaves them there.

From version 1.1.0 the app updates itself. It looks at this repository's latest release at start-up and every
6 hours. When there is a newer version, Settings shows it: *Update* downloads it and *Restart and update*
installs it.

The app only goes online to fetch games from the public APIs of chess.com and lichess.org, and to check for
and download updates on GitHub. There are no accounts and no tracking.

## Building

Needs Node.js 22.12 or newer, and `makensis` (NSIS 3) for the setup. Windows is not needed to build it.

```
cd desktop
npm install
npm start          # run the app
npm run dist       # build dist/Schaaklab-Setup-<version>.exe
```

### Publishing a new version

1. Raise `version` in `desktop/package.json`.
2. Write what is new in `desktop/release-notes/<version>.md`. The app shows it next to the update button.
3. Commit and push to `main`. The *Release* workflow (`.github/workflows/release.yml`) then builds the setup
   on GitHub and publishes the release `v<version>`, with the setup attached and its SHA-256 in the notes.
   Installed apps pick it up within 6 hours.

To publish from your own computer instead: `npm run dist`, push, then `npm run release` (needs the GitHub CLI,
signed in).

The app installs only the file `Schaaklab-Setup-<version>.exe` from the latest release, and only if its size
and SHA-256 match what GitHub reports.

## Layout

```
app/        the app: plain ES modules without a build step (index.html, css/, js/, data/book.json)
desktop/    the Windows app: Electron (main.js, preload.js), build scripts, NSIS installer, licences
.github/    the Release workflow
```

`app/` also runs in a browser as a Claude artifact. There it loads chess.js and Stockfish from a CDN and keeps
each person's games in their own private storage. `desktop/scripts/build-web.mjs` copies it to `desktop/web/`
with those libraries and the Inter font included, so the Windows app works offline.

## Licence

Schaaklab is free software under the GNU General Public License, version 3 or later (see `LICENSE`), as it
includes Stockfish. Third-party parts:

- Stockfish 19: GPL-3.0, the lite WebAssembly build of [stockfish.js](https://github.com/nmrugg/stockfish.js)
- [chess.js](https://github.com/jhlywa/chess.js) 1.4.0: BSD-2-Clause
- [Inter](https://github.com/rsms/inter): SIL Open Font License 1.1
- Chess pieces "staunty" by sadsnake1 (CC BY-NC-SA 4.0) and "cburnett" by Colin M.L. Burnett (GPLv2+),
  as published by [lichess](https://github.com/lichess-org/lila)
- Opening names from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Electron (MIT) with Chromium; their licences are installed with the app

Move classification and accuracy follow the formulas lichess publishes.
