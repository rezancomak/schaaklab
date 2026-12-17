// Where Schaaklab runs. As a web page (the claude.ai artifact) everything comes from the page and public CDNs.
// In the Schaaklab app for Windows (desktop/ in this project) the preload script puts `window.schaaklabDesktop`
// in place before any module runs: Stockfish, chess.js and the font are bundled, games are kept as files on the
// computer, and the app can download your games from chess.com and lichess itself.
const d = typeof window !== 'undefined' ? window.schaaklabDesktop : null;
export const DESK = d && d.v === 1 ? d : null;
