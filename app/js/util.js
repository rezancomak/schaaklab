// Shared helpers: move classifications, icons, notation, formatting, sound.
import { PIECE_SETS } from './pieces.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ palette (the same values as css/app.css)
// One palette: graphite neutrals, one blue accent, and a fixed scale for move quality and results.
export const PAL = {
  accent: '#257de0', good: '#22a447', warn: '#f2b01e', serious: '#f08a4b', bad: '#dc3c3d', neutral: '#8a9099',
  series: ['#257de0', '#f47230', '#00a888', '#d28e05'],   // categorical slots 1-4 (validated order)
};

// ------------------------------------------------------------------ move classifications
export const CLS = {
  B: { key: 'brilliant', name: 'Brilliant', phrase: 'is brilliant', col: '#14ad97', g: '!!' },
  G: { key: 'great', name: 'Great', phrase: 'is a great move', col: '#3d8bea', g: '!' },
  S: { key: 'best', name: 'Best', phrase: 'is best', col: '#22a447', g: 'star' },
  E: { key: 'excellent', name: 'Excellent', phrase: 'is excellent', col: '#4fb466', g: 'thumb' },
  O: { key: 'good', name: 'Good', phrase: 'is good', col: '#7fae88', g: 'check' },
  K: { key: 'book', name: 'Book', phrase: 'is a book move', col: '#a08b70', g: 'book' },
  I: { key: 'inaccuracy', name: 'Inaccuracy', phrase: 'is an inaccuracy', col: '#f2b01e', g: '?!', ink: '#1a1a1a' },
  M: { key: 'mistake', name: 'Mistake', phrase: 'is a mistake', col: '#f08a4b', g: '?' },
  X: { key: 'miss', name: 'Miss', phrase: 'is a miss', col: '#e8655a', g: 'x' },
  U: { key: 'blunder', name: 'Blunder', phrase: 'is a blunder', col: '#dc3c3d', g: '??' },
  F: { key: 'forced', name: 'Forced', phrase: 'is forced', col: '#8a9099', g: 'arrow' },
};
export const CLS_ORDER = ['B', 'G', 'S', 'E', 'O', 'K', 'I', 'M', 'X', 'U'];

const GLYPH = {
  star: (c) => `<path d="M10 3.6l1.9 3.9 4.3.6-3.1 3 .7 4.3L10 13.4l-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="${c}"/>`,
  thumb: (c) => `<path d="M5.2 9h2.2v6.4H5.2zM8.4 15.4V9.3l2.6-4.4c.9-.2 1.5.5 1.3 1.4l-.6 2.3h3c.9 0 1.5.8 1.3 1.6l-1 3.9c-.2.8-.9 1.3-1.7 1.3z" fill="${c}"/>`,
  check: (c) => `<path d="M5.4 10.4l3 3 6.2-6.6" stroke="${c}" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  book: (c) => `<path d="M4.6 5.6c1.9-.6 3.8-.4 5.4.8 1.6-1.2 3.5-1.4 5.4-.8v8.6c-1.9-.6-3.8-.4-5.4.8-1.6-1.2-3.5-1.4-5.4-.8z" fill="${c}"/><path d="M10 6.4v8.6" stroke="#a08b70" stroke-width="1.1"/>`,
  x: (c) => `<path d="M6.6 6.6l6.8 6.8M13.4 6.6l-6.8 6.8" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>`,
  arrow: (c) => `<path d="M5 10h8.5M10.5 6.5l3.6 3.5-3.6 3.5" stroke="${c}" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
};
function glyphSvg(g, ink = '#fff') {
  if (GLYPH[g]) return GLYPH[g](ink);
  const fs = g.length > 1 ? 10.5 : 13;
  return `<text x="10" y="14.4" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="800" font-size="${fs}" fill="${ink}" letter-spacing="-.4">${esc(g)}</text>`;
}
export function clsIcon(code, cls = 'ci') {
  const c = CLS[code];
  if (!c) return '';
  return `<svg class="${cls}" viewBox="0 0 20 20" aria-label="${c.name}" role="img"><circle cx="10" cy="10" r="9.6" fill="${c.col}"/>${glyphSvg(c.g, c.ink)}</svg>`;
}
export function okIcon(ok, cls = 'ci') {
  return `<svg class="${cls}" viewBox="0 0 20 20" role="img" aria-label="${ok ? 'Correct' : 'Wrong'}"><circle cx="10" cy="10" r="9.6" fill="${ok ? PAL.good : PAL.bad}"/>${glyphSvg(ok ? 'check' : 'x')}</svg>`;
}

// ------------------------------------------------------------------ icons (line style)
const I = (p, s = 24) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
export const ICON = {
  back: I('<path d="M15 5l-7 7 7 7"/>', 26),
  gear: I('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 24),
  chart: I('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', 24),
  puzzle: I('<path d="M10 3h4v2.5a1.5 1.5 0 1 0 3 0V3h4v7h-2.5a1.5 1.5 0 1 0 0 3H21v8h-7v-2.5a1.5 1.5 0 1 0-3 0V21H3v-8h2.5a1.5 1.5 0 1 0 0-3H3V3h7z"/>', 24),
  list: I('<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>', 24),
  scope: I('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>', 24),
  prev: I('<path d="M15 5l-7 7 7 7"/>', 26),
  next: I('<path d="M9 5l7 7-7 7"/>', 26),
  first: I('<path d="M18 5l-7 7 7 7M7 5v14"/>', 24),
  last: I('<path d="M6 5l7 7-7 7M17 5v14"/>', 24),
  flip: I('<path d="M7 4v16M7 4L3 8M7 4l4 4M17 20V4M17 20l-4-4M17 20l4-4"/>', 24),
  bulb: I('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>', 24),
  eye: I('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 24),
  star: I('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>', 24),
  retry: I('<path d="M4 4v6h6"/><path d="M5.5 15a8 8 0 1 0 1.9-8.4L4 10"/>', 24),
  sum: I('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>', 24),
  play: I('<path d="M7 4l13 8-13 8z"/>', 22),
  undo: I('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', 24),
  robot: I('<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 17h6"/>', 24),
  copy: I('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>', 20),
  ext: I('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 18),
  sound: I('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>', 20),
  plus: I('<path d="M12 5v14M5 12h14"/>', 20),
  upload: I('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>', 28),
  download: I('<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>', 20),
  close: I('<path d="M6 6l12 12M18 6L6 18"/>', 20),
  check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 18),
};

// The coach: a drawn knight on a plinth
export const COACH = `<svg viewBox="0 0 80 96" aria-hidden="true"><ellipse cx="40" cy="90" rx="26" ry="5" fill="rgba(0,0,0,.16)"/>
<path d="M18 86h44l-4-10H22z" fill="#257de0"/><path d="M22 76h36l-3-8H25z" fill="#d7e6f8"/>
<path d="M27 68c-2-9 3-15 9-20-6-1-11 2-14-2 2-9 10-17 20-19l3-6 4 7c10 4 16 14 15 27l-3 13z" fill="#fff"/>
<path d="M27 68c-2-9 3-15 9-20-6-1-11 2-14-2 2-9 10-17 20-19l3-6 4 7c10 4 16 14 15 27l-3 13z" fill="none" stroke="#1f2329" stroke-width="3" stroke-linejoin="round"/>
<circle cx="41" cy="36" r="3.2" fill="#1f2329"/><path d="M50 30c6 6 8 18 5 34" stroke="#d5dbe2" stroke-width="3" fill="none" stroke-linecap="round"/>
<path d="M24 45c3 1 5 1 7-1" stroke="#1f2329" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>`;

// ------------------------------------------------------------------ pieces & notation
let pieceSet = 'staunty';
export function setPieceSet(s) {
  pieceSet = PIECE_SETS[s] ? s : 'staunty';
  let st = document.getElementById('piece-css');
  if (!st) { st = document.createElement('style'); st.id = 'piece-css'; document.head.appendChild(st); }
  st.textContent = Object.entries(PIECE_SETS[pieceSet]).map(([k, v]) => `.pc.${k},.pi-${k}{background-image:url("${v}")}`).join('\n');
}
export const pieceImg = (code) => PIECE_SETS[pieceSet][code];

// SAN with a figurine (piece icon) in the colour of the side that moved
export function sanHtml(san, color) {
  if (!san) return '';
  const m = san.match(/^([KQRBN])(.*)$/);
  if (!m) return `<span class="san">${esc(san)}</span>`;
  return `<span class="san"><img alt="${m[1]}" src="${pieceImg((color || 'w') + m[1])}">${esc(m[2])}</span>`;
}

// ------------------------------------------------------------------ evaluation
export function cpOf(ev) {
  if (typeof ev === 'number') return ev;
  if (ev === '1-0') return 10000;
  if (ev === '0-1') return -10000;
  const n = parseInt(String(ev).slice(1), 10);
  return n >= 0 && !String(ev).startsWith('#-') ? 10000 - n * 10 : -10000 + Math.abs(n) * 10;
}
export function winPct(ev) {
  if (typeof ev === 'string') {
    if (ev === '1-0') return 100;
    if (ev === '0-1') return 0;
    return String(ev).startsWith('#-') ? 0 : 100;
  }
  const cp = clamp(ev, -1000, 1000);
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
// -0.19 / +1.25 / M3
export function fmtEval(ev) {
  if (ev === null || ev === undefined) return '…';
  if (typeof ev === 'string') {
    if (ev === '1-0' || ev === '0-1') return ev;
    const n = parseInt(ev.slice(1), 10);
    return (ev.startsWith('#-') ? '-M' : 'M') + Math.abs(n);
  }
  const v = (ev / 100).toFixed(2);
  return ev > 0 ? '+' + v : v;
}
// for the eval bar: white's share (0..100), a little steeper than win chance, as usual
export function barPct(ev) {
  if (typeof ev === 'string') return winPct(ev);
  const cp = clamp(ev, -1500, 1500);
  return 50 + 50 * Math.tanh(cp / 450);
}

export const fmtTc = (tc) => {
  if (!tc) return '';
  const [b, inc] = String(tc).split('+').map(Number);
  const base = b >= 60 ? `${b % 60 ? String(b / 60) : b / 60} min` : `${b} s`;
  return inc ? `${base} + ${inc} s` : base;
};
export const fmtClock = (s) => {
  if (s === null || s === undefined) return '';
  s = Math.max(0, s);
  const m = Math.floor(s / 60), r = s - m * 60;
  return s < 20 ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.floor(r)).padStart(2, '0')}`;
};
export const pct = (x, d = 0) => (x === null || x === undefined || isNaN(x)) ? '–' : (x * 100).toFixed(d) + '%';
export const num = (x, d = 1) => (x === null || x === undefined || isNaN(x)) ? '–' : Number(x).toFixed(d);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = (d) => { const [y, m, dd] = String(d).split('-'); return `${+dd} ${MONTHS[+m - 1]} ${y}`; };
export const fmtShort = (d) => { const [, m, dd] = String(d).split('-'); return `${+dd} ${MONTHS[+m - 1]}`; };
export const monthName = (m) => ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1];
export const monthShort = (m) => MONTHS[m - 1];
// seconds as words: "about 12 minutes"
export const fmtMin = (sec) => {
  if (sec === null || sec === undefined) return '';
  if (sec < 50) return 'under a minute';
  if (sec < 90) return 'about a minute';
  const m = Math.ceil(sec / 60);
  if (m < 90) return `about ${m} minutes`;
  const h = Math.floor(m / 60), r = m % 60;
  return `about ${h} hour${h > 1 ? 's' : ''}${r >= 5 ? ` ${r} min` : ''}`;
};

// ------------------------------------------------------------------ themes
export const THEME = {
  mate: 'Mate', mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', mateIn4: 'Mate in 4', mateIn5plus: 'Mate in 5+',
  backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate', fork: 'Fork', pin: 'Pin', skewer: 'Skewer',
  discoveredAttack: 'Discovered attack', discoveredCheck: 'Discovered check', doubleCheck: 'Double check',
  hangingPiece: 'Hanging piece', trappedPiece: 'Trapped piece', capturingDefender: 'Capture the defender',
  sacrifice: 'Sacrifice', promotion: 'Promotion', underPromotion: 'Underpromotion', advancedPawn: 'Advanced pawn',
  quietMove: 'Quiet move', defensiveMove: 'Defence', winMaterial: 'Win material', exposedKing: 'Exposed king', opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame',
  pawnEndgame: 'Pawn endgame', rookEndgame: 'Rook endgame', queenEndgame: 'Queen endgame', bishopEndgame: 'Bishop endgame',
  knightEndgame: 'Knight endgame', queenRookEndgame: 'Queen and rook endgame', oneMove: 'One move', short: 'Short', long: 'Long',
  veryLong: 'Very long', crushing: 'Crushing', advantage: 'Advantage', equality: 'Hold the draw', other: 'Other',
};
export const PTYPE = { missed: 'Missed chance', defense: 'Defence', allowed: 'What you allowed' };
export const ETYPE = {
  hung: { name: 'Hanging pieces', col: '#257de0' },
  tactic_allowed: { name: 'Allowed tactics', col: '#f47230' },
  mate_allowed: { name: 'Allowed mate', col: '#00a888' },
  missed_win: { name: 'Missed wins', col: '#d28e05' },
  missed_mate: { name: 'Missed mates', col: '#e24d8b' },
  positional: { name: 'Positional errors', col: '#0aac23' },
  endgame: { name: 'Endgame technique', col: '#9887ef' },
};
export const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
// How a game ended. The stored codes are the pipeline's (Dutch) data keys; these are the display names.
export const TERM = { mat: 'Checkmate', opgave: 'Resignation', tijd: 'Time', verlaten: 'Abandoned', herhaling: 'Repetition', pat: 'Stalemate', materiaal: 'Insufficient material', akkoord: 'Agreement', '50 zetten': '50-move rule', overig: 'Other' };
export const SPEED = { rapid: 'Rapid', blitz: 'Blitz', bullet: 'Bullet', daily: 'Daily' };

// ------------------------------------------------------------------ sound (WebAudio, no files)
let actx = null, soundOn = true;
export function setSound(on) { soundOn = on; }
export function unlockAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch { actx = null; }
}
function tone(f, d, type = 'sine', g = 0.18, when = 0) {
  if (!actx || !soundOn) return;
  try {
    const t = actx.currentTime + when, o = actx.createOscillator(), v = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    v.gain.setValueAtTime(g, t); v.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(v).connect(actx.destination); o.start(t); o.stop(t + d + 0.02);
  } catch { /* silent */ }
}
function knock(g = 0.5, f = 900) {
  if (!actx || !soundOn) return;
  try {
    const t = actx.currentTime, len = Math.floor(actx.sampleRate * 0.05);
    const buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
    const s = actx.createBufferSource(); s.buffer = buf;
    const bp = actx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.4;
    const v = actx.createGain(); v.gain.value = g;
    s.connect(bp).connect(v).connect(actx.destination); s.start(t);
  } catch { /* silent */ }
}
export const sfx = {
  move: () => knock(0.9, 1100),
  capture: () => { knock(1.2, 700); knock(0.6, 1400); },
  check: () => { knock(0.9, 1000); tone(880, 0.12, 'triangle', 0.07, 0.02); },
  good: () => { tone(660, 0.12, 'sine', 0.12); tone(990, 0.2, 'sine', 0.12, 0.1); },
  bad: () => { tone(220, 0.22, 'square', 0.05); },
  done: () => { tone(523, 0.12, 'sine', 0.12); tone(659, 0.12, 'sine', 0.12, 0.1); tone(784, 0.25, 'sine', 0.12, 0.2); },
};

export function toast(msg, ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// Update the eval bars (horizontal on phones, vertical on desktop)
export function paintEval(h, v, ev, orient = 'w') {
  const bp = barPct(ev);
  const label = ev === null || ev === undefined ? '' : fmtEval(ev).replace('+', '');
  if (h) {
    h.querySelector('i').style.width = bp + '%';
    const b = h.querySelector('b');
    b.textContent = label;
    b.className = bp < 30 ? 'blk' : '';
  }
  if (v) {
    v.classList.toggle('flip', orient === 'b');
    v.querySelector('i').style.height = bp + '%';
    const [t, bo] = v.querySelectorAll('b');
    const atBottom = (orient === 'w') === (bp >= 50);
    t.textContent = atBottom ? '' : label;
    bo.textContent = atBottom ? label : '';
    t.style.color = orient === 'w' ? '#fff' : '#1f2329';
    bo.style.color = orient === 'w' ? '#1f2329' : '#fff';
  }
}
export const scoreToEv = (s) => (!s ? null : s.mate !== undefined ? (s.mate > 0 ? '#' + s.mate : '#-' + Math.abs(s.mate)) : s.cp);

// On phones the board shrinks so the main controls fit on screen too
// (box = the element the board fills; parts() = the elements that must fit as well).
export function fitBoard(box, parts, min = 270) {
  const view = document.getElementById('view');
  const mq = window.matchMedia('(min-width: 900px)');
  let raf = 0;
  const run = () => {
    raf = 0;
    if (!box.isConnected) return;
    if (mq.matches) { box.style.width = ''; box.style.margin = ''; return; }
    let used = 0;
    for (const p of parts()) {
      if (!p || !p.isConnected) continue;
      const cs = getComputedStyle(p);
      if (cs.display === 'none') continue;
      used += p.getBoundingClientRect().height + parseFloat(cs.marginTop || 0) + parseFloat(cs.marginBottom || 0);
    }
    const W = view.clientWidth, H = view.clientHeight;
    const lo = Math.min(min, Math.max(200, Math.round(H * 0.42)));  // very short screens may get a smaller board
    const size = Math.floor(Math.max(Math.min(W, lo), Math.min(W, H - used - 2)));
    box.style.width = size < W - 1 ? size + 'px' : '';
    box.style.margin = size < W - 1 ? '0 auto' : '';
  };
  const sched = () => { if (!raf) raf = requestAnimationFrame(run); };
  const ro = new ResizeObserver(() => run());   // also fires right after the first layout
  ro.observe(view);
  mq.addEventListener('change', sched);
  return () => { ro.disconnect(); mq.removeEventListener('change', sched); if (raf) cancelAnimationFrame(raf); };
}
