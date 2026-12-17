// PGN inlezen zoals de Python-pipeline (python-chess): exportbestanden van chess.com, één of meer partijen.
import { Board, START_FEN } from './mini.js';

// Splits een bestand in partijteksten (zoals common.iter_pgn_texts: lege regel gevolgd door [Event).
export function splitPgn(text) {
  const t = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!t) return [];
  return t.split(/\n\s*\n(?=\[Event )/).map((c) => c.trim()).filter(Boolean);
}

const TAG_RE = /^\s*\[([A-Za-z0-9][A-Za-z0-9_+#=:-]*)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/;

export function parseHeaders(chunk) {
  const headers = {};
  const lines = chunk.split('\n');
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) { if (Object.keys(headers).length) { i++; break; } continue; }
    const m = TAG_RE.exec(l);
    if (!m) break;
    headers[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
  }
  return { headers, movetext: lines.slice(i).join('\n') };
}

// Tokens zoals python-chess MOVETEXT_REGEX (zonder varianten in de hoofdlijn).
const TOKEN_RE = /([NBKRQ]?[a-h]?[1-8]?[-x]?[a-h][1-8](?:=?[nbrqkNBRQK])?|[PNBRQK]?@[a-h][1-8]|--|Z0|0000|@@@@|O-O(?:-O)?|0-0(?:-0)?)|(\{[^}]*\}?)|(;[^\n]*)|(\$[0-9]+)|(\()|(\))|(\*|1-0|0-1|1\/2-1\/2)|([?!]{1,2})/g;
const CLK_RE = /\[%clk\s(\d+):(\d+):(\d+(?:\.\d*)?)\]/g;

// clock() van python-chess: laatste [%clk] in de commentaren na de zet, in seconden
function clockOf(comments) {
  const text = comments.join(' ');
  let m, last = null;
  CLK_RE.lastIndex = 0;
  while ((m = CLK_RE.exec(text))) last = m;
  if (!last) return null;
  return parseInt(last[1], 10) * 3600 + parseInt(last[2], 10) * 60 + parseFloat(last[3]);
}

// Leest één partij: headers, zetten (Move-objecten), klokstanden; error als de zetten niet kloppen.
export function readGame(chunk) {
  const { headers, movetext } = parseHeaders(chunk);
  const fen = headers.FEN && headers.SetUp !== '0' ? headers.FEN : null;
  const board = new Board(fen || START_FEN);
  const moves = [], comments = [];
  let depth = 0, error = null;
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(movetext))) {
    if (m[5]) { depth++; continue; }
    if (m[6]) { if (depth) depth--; continue; }
    if (depth) continue;
    if (m[2]) { if (moves.length) comments[moves.length - 1].push(m[2].replace(/^\{|\}$/g, '').trim()); continue; }
    if (m[3] || m[4] || m[8]) continue;
    if (m[7]) break;
    if (m[1]) {
      if (error) continue;
      try {
        const mv = board.parseSan(m[1]);
        board.push(mv);
        moves.push(mv);
        comments.push([]);
      } catch (e) { error = String(e.message || e); }
    }
  }
  return { headers, fen, moves, clocks: comments.map(clockOf), error };
}
