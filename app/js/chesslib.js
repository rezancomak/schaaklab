// chess.js 1.4.0 (BSD-2-Clause, github.com/jhlywa/chess.js) van een publieke npm-CDN, met een tweede bron als reserve.
// In de desktopapp zit hij in de app zelf (vendor/chess.js). Lukt geen enkele bron, dan blijft Chess null en toont
// app.js een melding met 'Opnieuw proberen' in plaats van eeuwig te laden. Chess is een live binding: modules die hem
// importeren zien de waarde na een geslaagde retry.
import { DESK } from './platform.js';

const SOURCES = DESK ? [new URL('../vendor/chess.js', import.meta.url).href] : [
  'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js',
  'https://unpkg.com/chess.js@1.4.0/dist/esm/chess.js',
];

export let Chess = null;

// bust: een querystring, zodat een opnieuw geprobeerde import niet de mislukte uit de modulecache krijgt
export async function loadChess(bust = '') {
  for (const url of SOURCES) {
    try {
      const mod = await import(url + bust);
      if (typeof mod.Chess === 'function') { Chess = mod.Chess; return true; }
    } catch { /* volgende bron */ }
  }
  return false;
}

await loadChess();
