// Builds desktop/web: the app from ../app (the same files as the claude.ai artifact) plus everything it would otherwise
// load from the internet: chess.js, the lite WebAssembly build of Stockfish 19 and the Inter font. index.html gets the
// local font instead of Google Fonts and loses the parts only claude.ai uses. Also writes desktop/licenses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DESK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.resolve(DESK, '..', 'app');
const WEB = path.join(DESK, 'web');
const NM = path.join(DESK, 'node_modules');
const LIC = path.join(DESK, 'licenses');

const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

fs.rmSync(WEB, { recursive: true, force: true });
fs.cpSync(APP, WEB, { recursive: true, filter: (src) => !path.basename(src).startsWith('.') });

// chess.js (ESM build) and Stockfish (lite, single-threaded: needs no cross-origin isolation)
copy(path.join(NM, 'chess.js', 'dist', 'esm', 'chess.js'), path.join(WEB, 'vendor', 'chess.js'));
for (const f of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
  copy(path.join(NM, 'stockfish', 'bin', f), path.join(WEB, 'vendor', 'stockfish', f));
}

// Inter (variable, latin + latin-ext) under the name the app's CSS asks for
const INTER = path.join(NM, '@fontsource-variable', 'inter', 'files');
const ranges = {
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF',
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
};
let css = '/* Inter (SIL Open Font License 1.1), from @fontsource-variable/inter */\n';
for (const [sub, range] of Object.entries(ranges)) {
  const f = `inter-${sub}-wght-normal.woff2`;
  copy(path.join(INTER, f), path.join(WEB, 'vendor', 'inter', f));
  css += `@font-face{font-family:'Inter';font-style:normal;font-display:swap;font-weight:100 900;src:url(${f}) format('woff2');unicode-range:${range}}\n`;
}
fs.writeFileSync(path.join(WEB, 'vendor', 'inter', 'inter.css'), css);

// index.html: local font, no claude.ai parts
const idxFile = path.join(WEB, 'index.html');
let html = fs.readFileSync(idxFile, 'utf8');
const swap = (re, to, what) => {
  if (!re.test(html)) throw new Error(`index.html: ${what} not found`);
  html = html.replace(re, to);
};
swap(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\n/, '', 'preconnect googleapis');
swap(/<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>\n/, '', 'preconnect gstatic');
swap(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^"]*">/, '<link rel="stylesheet" href="vendor/inter/inter.css">', 'Google Fonts');
swap(/<meta name="claude:search"[^>]*>\n/, '', 'claude:search');
swap(/<script type="application\/json" id="claude-artifacts-manifest">[^<]*<\/script>\n/, '', 'manifest');
swap(/\s*<claude-share><\/claude-share>/, '', 'claude-share');
if (/https?:\/\//.test(html)) throw new Error('index.html still loads something from the internet');
fs.writeFileSync(idxFile, html);

// licenses of everything that is bundled (Electron's own are in the install folder: LICENSE, LICENSES.chromium.html)
fs.rmSync(LIC, { recursive: true, force: true });
fs.mkdirSync(LIC, { recursive: true });
copy(path.join(NM, 'stockfish', 'Copying.txt'), path.join(LIC, 'Stockfish - GPL-3.0.txt'));
copy(path.join(NM, 'chess.js', 'LICENSE'), path.join(LIC, 'chess.js - BSD-2-Clause.txt'));
copy(path.join(NM, '@fontsource-variable', 'inter', 'LICENSE'), path.join(LIC, 'Inter font - OFL-1.1.txt'));
fs.writeFileSync(path.join(LIC, 'README.txt'), `Schaaklab ${JSON.parse(fs.readFileSync(path.join(DESK, 'package.json'), 'utf8')).version}
=================

Schaaklab is free software under the GNU General Public License, version 3 or later
(see "Stockfish - GPL-3.0.txt" for the text). It includes:

- Stockfish 19, lite WebAssembly build of stockfish.js 19.0.2 (GPL-3.0).
  Source: https://github.com/nmrugg/stockfish.js (tag v19.0.2) and https://github.com/official-stockfish/Stockfish
- chess.js 1.4.0 by Jeff Hlywa (BSD-2-Clause). https://github.com/jhlywa/chess.js
- Inter by The Inter Project Authors (SIL Open Font License 1.1). https://github.com/rsms/inter
- Chess pieces "staunty" by sadsnake1 (CC BY-NC-SA 4.0) and "cburnett" by Colin M.L. Burnett (GPLv2+),
  as published by lichess (https://github.com/lichess-org/lila).
- Opening names from lichess-org/chess-openings (CC0).
- Electron (MIT) with Chromium: see LICENSE and LICENSES.chromium.html in the folder where Schaaklab is installed.

Move classification and accuracy follow the formulas lichess publishes. Games are downloaded from the public
APIs of chess.com and lichess.org; Schaaklab is not affiliated with either.
`);

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((s, d) => s + (d.isDirectory() ? size(path.join(dir, d.name)) : fs.statSync(path.join(dir, d.name)).size), 0);
console.log(`web/ built: ${(size(WEB) / 1e6).toFixed(1)} MB; licenses/ written`);
