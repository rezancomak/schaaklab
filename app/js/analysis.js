// Partijanalyse en puzzelgeneratie in de browser: overgezet uit pipeline/build.py en pipeline/puzzles.py.
// Zelfde formules, drempels en uitvoer (games.json- en puzzles.json-records), zodat geïmporteerde partijen
// precies zo in het profiel en de puzzels terechtkomen als de partijen uit de pipeline.
import { Board, Move, WHITE, START_FEN } from './mini.js';
import { MAT, capturedValue, mainMotif, materialBalance, phase, sacrificeValue, seeMove, hangingValue, tagLine } from './tactics.js';

// ------------------------------------------------------------------ Python-getallen
// round(x, nd) zoals Python: exacte decimale waarde, bij een exacte gelijke afstand naar even.
export function pyRound(x, nd = 0) {
  if (!Number.isFinite(x)) return x;
  const s = Math.abs(x).toFixed(Math.min(100, nd + 30));
  const dot = s.indexOf('.');
  const tail = s.slice(dot + 1 + nd);
  if (/^50*$/.test(tail)) { // exact midden: naar even
    const keep = s.slice(0, dot + 1 + nd).replace(/\.$/, '');
    const digits = keep.replace('.', '');
    const last = +digits[digits.length - 1];
    let v = Number(keep);
    if (last % 2 === 1) v = Number((v + Math.pow(10, -nd)).toFixed(nd));
    return x < 0 ? -v : v;
  }
  const v = Number(Math.abs(x).toFixed(nd));
  return x < 0 ? -v : v;
}

// sum() van Python 3.12+ (Neumaier-compensatie)
export function pySum(xs) {
  if (!xs.length) return 0;
  let f = 0 + xs[0], c = 0;
  for (let i = 1; i < xs.length; i++) {
    const x = xs[i];
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += (f - t) + x; else c += (x - t) + f;
    f = t;
  }
  if (c && Number.isFinite(c)) f += c;
  return f;
}

// statistics.pstdev van Python: exact gerekend met breuken, daarna correct afgeronde wortel.
const SCALE = 1100n;
function toScaled(x) { // x * 2^1100 als BigInt (exact voor eindige doubles >= 2^-1100)
  if (x === 0) return 0n;
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0), lo = buf.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const exp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (exp === 0) e = -1074; else { mant |= 1n << 52n; e = exp - 1075; }
  const shift = BigInt(e) + SCALE;
  return sign * (shift >= 0n ? mant << shift : mant >> -shift);
}
function isqrt(n) { // floor(sqrt(n)), Newton vanaf een overschatting
  if (n < 2n) return n;
  let x = 1n << BigInt((bitLen(n) + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}
const bitLen = (n) => (n === 0n ? 0 : n.toString(2).length);
function sqrtRto(n, m) { const a = isqrt(n / m); return a | (a * a * m !== n ? 1n : 0n); }
function floatSqrtOfFrac(n, m) {
  const q = Math.floor((bitLen(n) - bitLen(m) - 109) / 2);
  let num, den;
  if (q >= 0) { num = sqrtRto(n, m << BigInt(2 * q)) << BigInt(q); den = 1n; } else { num = sqrtRto(n << BigInt(-2 * q), m); den = 1n << BigInt(-q); }
  // num / den met den een macht van twee: Number(num) rondt correct af, delen door 2^k is exact
  const shift = bitLen(den) - 1;
  const nb = bitLen(num);
  if (nb > 1000) return Number(num >> BigInt(nb - 1000)) * Math.pow(2, nb - 1000 - shift);
  return Number(num) / Math.pow(2, shift);
}
export function pstdev(xs) {
  const n = BigInt(xs.length);
  const v = xs.map(toScaled);
  let s = 0n, s2 = 0n;
  for (const x of v) { s += x; s2 += x * x; }
  // mss = (n*Σx² - (Σx)²) / n² ; in eenheden 2^(2*1100)
  const num = n * s2 - s * s;
  if (num === 0n) return 0;
  const den = n * n << (2n * SCALE);
  const g = gcd(num, den);
  return floatSqrtOfFrac(num / g, den / g);
}
function gcd(a, b) { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a; }

// ------------------------------------------------------------------ evaluatie
export function winPct(cp) {
  cp = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}
export function winPctScore(sc) {
  if (!sc) return 50.0;
  if ('mate' in sc) { const m = sc.mate; if (m === 0) return 0.0; return m > 0 ? 100.0 : 0.0; }
  return winPct(sc.cp);
}
const W = winPctScore;

function whitePovEval(sc, whiteToMove) {
  if (!sc) return 0;
  if ('mate' in sc) {
    let m = sc.mate;
    if (m === 0) return whiteToMove ? '0-1' : '1-0';
    m = whiteToMove ? m : -m;
    return '#' + m;
  }
  const cp = sc.cp;
  return whiteToMove ? cp : (cp === 0 ? 0 : -cp);
}
function whiteWinPct(ev) {
  if (typeof ev === 'string') {
    if (ev === '1-0') return 100.0;
    if (ev === '0-1') return 0.0;
    return !ev.startsWith('#-') ? 100.0 : 0.0;
  }
  return winPct(ev);
}
function moveAccuracy(before, after) {
  if (after >= before) return 100.0;
  const d = before - after;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * d) - 3.166924740191411;
  return Math.max(0.0, Math.min(100.0, raw + 1));
}

// Lichess-algoritme: gewogen gemiddelde (volatiliteit) + harmonisch gemiddelde, per kleur.
export function gameAccuracy(wwin) {
  const n = wwin.length - 1;
  if (n < 2) return [null, null];
  const ws = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const windows = [];
  const pre = Math.max(0, Math.min(ws, wwin.length) - 2);
  for (let i = 0; i < pre; i++) windows.push(wwin.slice(0, ws));
  for (let i = 0; i < wwin.length - ws + 1; i++) windows.push(wwin.slice(i, i + ws));
  const weights = windows.map((x) => Math.max(0.5, Math.min(12.0, pstdev(x))));
  const acc = { w: [], b: [] };
  for (let i = 0; i < n; i++) {
    const prev = wwin[i], nxt = wwin[i + 1];
    const white = i % 2 === 0;
    const a = white ? moveAccuracy(prev, nxt) : moveAccuracy(100 - prev, 100 - nxt);
    (white ? acc.w : acc.b).push([a, i < weights.length ? weights[i] : 1.0]);
  }
  return ['w', 'b'].map((col) => {
    const xs = acc[col];
    if (!xs.length) return null;
    const wm = pySum(xs.map(([a, w]) => a * w)) / pySum(xs.map(([, w]) => w));
    const hm = xs.length / pySum(xs.map(([a]) => 1 / Math.max(a, 1e-3)));
    return pyRound((wm + hm) / 2, 1);
  });
}

// ------------------------------------------------------------------ partijgegevens
export function parseTimeControl(tc) {
  if (!tc || tc.includes('/') || tc === '-') return [null, null];
  const num = (x) => (/^\s*[+-]?\d+\s*$/.test(x) ? parseInt(x, 10) : NaN);
  if (tc.includes('+')) {
    const i = tc.indexOf('+');
    const a = num(tc.slice(0, i)), b = num(tc.slice(i + 1));
    return Number.isNaN(a) || Number.isNaN(b) ? [null, null] : [a, b];
  }
  const a = num(tc);
  return Number.isNaN(a) ? [null, null] : [a, 0];
}
export function speedOf(base, inc) {
  if (base === null) return 'daily';
  const est = base + 40 * (inc || 0);
  if (est < 180) return 'bullet';
  if (est < 600) return 'blitz';
  return 'rapid';
}
export function normTermination(t) {
  t = (t || '').toLowerCase();
  for (const [k, v] of [['checkmate', 'mat'], ['resignation', 'opgave'], ['on time', 'tijd'], ['time forfeit', 'tijd'], ['abandoned', 'verlaten'],
    ['repetition', 'herhaling'], ['stalemate', 'pat'], ['insufficient', 'materiaal'], ['agreement', 'akkoord'], ['50-move', '50 zetten']]) {
    if (t.includes(k)) return v;
  }
  return 'overig';
}
export function ecoUrlName(url) {
  if (!url) return '';
  let s = url.replace(/\/+$/, '').split('/').pop();
  s = s.split(/-\d/)[0];
  return s.replace(/-/g, ' ');
}

// Partij-id zoals de pipeline: laatste deel van de Link-header (chess.com); anders een hash van de partij.
export async function gameId(headers, movesUci) {
  const link = headers.Link || '';
  if (link) return link.replace(/\/+$/, '').split('/').pop();
  const key = ['White', 'Black', 'UTCDate', 'UTCTime', 'Date', 'Result'].map((k) => headers[k] || '').join('|') + '|' + movesUci;
  return 'x' + (await sha1Hex(key)).slice(0, 15);
}

export async function sha1Hex(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-1', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ openingsboek (lichess chess-openings)
// rows: [[eco, naam, pgn], ...] in bestandsvolgorde (a.tsv … e.tsv)
export function buildBook(rows) {
  const positions = new Set(), names = new Map();
  const cache = new Map(); // gedeelde voorvoegsels niet opnieuw ontleden
  for (const [eco, name, pgn] of rows) {
    const toks = pgn.split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t));
    let b = new Board(START_FEN), ok = true, key = '';
    for (const tok of toks) {
      key += ' ' + tok;
      const hit = cache.get(key);
      if (hit) { b = hit; positions.add(b.epd()); continue; }
      try {
        const nb = b.copy();
        nb.push(nb.parseSan(tok));
        b = nb;
        cache.set(key, b);
      } catch { ok = false; break; }
      positions.add(b.epd());
    }
    if (ok) names.set(b.epd(), [eco, name]);
  }
  return { positions, names };
}

// ------------------------------------------------------------------ één partij (build.process)
// game: { headers, moves: Move[], clocks: (number|null)[] }; ana: engine-posities (index 0 = beginstelling)
export function processGame(game, ana, book, user, gid) {
  const { headers, moves, clocks } = game;
  if (!moves.length) return null;
  const white = headers.White || '', black = headers.Black || '';
  const me = white.toLowerCase() === user ? 'w' : 'b';
  const my = me === 'w';
  const [base, inc] = parseTimeControl(headers.TimeControl || '');
  const res = headers.Result || '*';
  const outcome = res === '1/2-1/2' ? 'D' : ((res === '1-0') === (me === 'w') ? 'W' : 'L');

  const plies = moves.length;
  const boards = [new Board(START_FEN)];
  { const b = new Board(START_FEN); for (const m of moves) { b.push(m); boards.push(b.copy()); } }

  const ev = [], bm = [], cls = [], clk = [], ph = [];
  const pvsOut = {}, crit = [], errs = [];
  let inBook = true;
  let opening = [headers.ECO || '', ''];

  for (let i = 0; i <= plies; i++) {
    const a = ana[i] || { pvs: [] };
    const top = a.pvs.length ? a.pvs[0] : null;
    ev.push(whitePovEval(top ? top.s : null, boards[i].turn === WHITE));
    bm.push(top && top.pv.length ? top.pv[0] : null);
  }

  const prevLoss = { true: 0.0, false: 0.0 };
  let prevCls = null;
  for (let i = 0; i < plies; i++) {
    const b = boards[i], after = boards[i + 1];
    const mv = moves[i];
    const mover = b.turn;
    const a = ana[i], aNext = ana[i + 1];
    const pv1 = a.pvs.length ? a.pvs[0] : null;
    const pv2 = a.pvs.length > 1 ? a.pvs[1] : null;
    const best = pv1 && pv1.pv.length ? pv1.pv[0] : null;
    const played = mv.uci();
    const wb = pv1 ? W(pv1.s) : 50.0;
    const w2 = pv2 ? W(pv2.s) : null;
    const nxtTop = aNext && aNext.pvs.length ? aNext.pvs[0] : null;
    let wa = nxtTop ? 100 - W(nxtTop.s) : wb;
    if (pv2 && pv2.pv.length && pv2.pv[0] === played) wa = w2;
    const loss = played === best ? 0.0 : Math.max(0.0, wb - wa);
    const legal = b.legalMoves().length;

    const c = clocks[i];
    clk.push(c !== null && c !== undefined ? pyRound(c, 1) : null);

    const p = phase(b, i);
    ph.push(p[0]);

    const epd = after.epd();
    const isBook = inBook && i < 30 && book.positions.has(epd);
    if (isBook) { if (book.names.has(epd)) opening = book.names.get(epd); } else inBook = false;

    const oppPrevErr = i > 0 && ['M', 'U', 'X', 'I'].includes(prevCls) && prevLoss[!mover] >= 10;
    const recapture = i > 0 && boards[i - 1].isCapture(moves[i - 1]) && moves[i - 1].to === mv.to;
    let sac = sacrificeValue(b, mv);
    if (!(sac >= 2)) {
      sac = 0;
      if (!b.isCheck()) {
        for (const sq of after.occupiedCo(mover)) {
          const pt = after.pieceTypeAt(sq);
          if (sq === mv.to || pt === 1 || pt === 6 || MAT[pt] < 3) continue;
          const h = hangingValue(after, sq);
          if (h >= 2 && hangingValue(b, sq) < 2) sac = Math.max(sac, h);
        }
      }
    }
    let k;
    if (isBook) k = 'K';
    else if (legal === 1) k = 'F';
    else if (played === best || loss < 1.0) {
      const notTrivial = w2 === null || w2 < 90;
      if (sac >= 2 && notTrivial && wa >= 50 && !mv.promotion && !after.isCheckmate()) k = 'B';
      else if (w2 !== null && wb - w2 >= 20 && w2 < 85 && !recapture && played === best) k = 'G';
      else if (played === best) k = 'S';
      else k = 'E';
    } else if (loss < 2) k = 'E';
    else if (loss < 5) k = 'O';
    else if (loss < 10) k = 'I';
    else if (oppPrevErr && wb >= 60 && wa >= 30) k = 'X';
    else if (loss < 20) k = 'M';
    else k = 'U';
    cls.push(k);
    prevCls = k;
    prevLoss[mover] = loss;

    if ('IMXU'.includes(k) && pv1) pvsOut[i] = pv1.pv.slice(0, 8).join(' ');

    if (mover === my && k !== 'K' && k !== 'F' && pv1 && pv1.pv.length) {
      const line = pv1.pv.slice(0, 8).map((u) => Move.fromUci(u));
      const only = w2 !== null && wb - w2 >= 20;
      const found = played === best || wa >= wb - 5;
      let attackTags = null;
      if (only) {
        const bal0 = materialBalance(b, mover);
        const tb = b.copy();
        for (const u of line.slice(0, 6)) { if (!tb.isLegal(u)) break; tb.push(u); }
        const gain = materialBalance(tb, mover) - bal0;
        const mateLine = 'mate' in pv1.s && pv1.s.mate > 0;
        const kind = mateLine || gain >= 2 ? 'a' : 'd';
        let pcap = null;
        if (i > 0 && boards[i - 1].isCapture(moves[i - 1])) pcap = [moves[i - 1].to, capturedValue(boards[i - 1], moves[i - 1])];
        attackTags = tagLine(b, line, mover, { ply: i, prevCap: pcap, kind: kind === 'a' ? 'attack' : 'defense' });
        crit.push([i, kind, found ? 1 : 0, attackTags.join(',')]);
      }
      if (k === 'M' || k === 'U' || k === 'X') {
        const nxtPv = nxtTop ? nxtTop.pv : [];
        let allowed = [];
        let etype = 'positional';
        if (nxtPv.length && !after.isGameOver()) {
          const ref = nxtPv.slice(0, 8).map((u) => Move.fromUci(u));
          const pcap = b.isCapture(mv) ? [mv.to, capturedValue(b, mv)] : null;
          allowed = tagLine(after, ref, !mover, { ply: i + 1, prevCap: pcap });
          const first = ref[0];
          const oppMate = 'mate' in nxtTop.s && nxtTop.s.mate > 0;
          const myMate = 'mate' in pv1.s && pv1.s.mate > 0;
          const tb = after.copy();
          const bal0 = materialBalance(tb, !mover);
          let won = 0;
          for (let j = 0; j < Math.min(5, ref.length); j++) {
            const u = ref[j];
            if (!tb.isLegal(u)) break;
            tb.push(u);
            if (j % 2 === 0) won = materialBalance(tb, !mover) - bal0;
          }
          if (myMate && wa < 99) etype = 'missed_mate';
          else if (oppMate) etype = 'mate_allowed';
          else if (after.isCapture(first) && seeMove(after, first) >= 2) etype = 'hung';
          else if (won >= 2 || ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'capturingDefender', 'trappedPiece'].some((t) => allowed.includes(t))) etype = 'tactic_allowed';
          else {
            const tb2 = b.copy();
            const balMe = materialBalance(tb2, mover);
            for (const u of line.slice(0, 6)) { if (!tb2.isLegal(u)) break; tb2.push(u); }
            const bestGain = materialBalance(tb2, mover) - balMe;
            if (k === 'X' || bestGain >= 2 || (only && !found && attackTags && attackTags.length && !attackTags.includes('defensiveMove'))) etype = 'missed_win';
          }
        }
        if (etype === 'positional' && p === 'endgame') etype = 'endgame';
        errs.push([i, k, etype, allowed.join(','), (attackTags || []).join(',')]);
      }
    }
  }

  const wwin = ev.map(whiteWinPct);
  const [accW, accB] = gameAccuracy(wwin);
  return {
    id: gid,
    d: (headers.UTCDate ?? headers.Date ?? '').replace(/\./g, '-'),
    t: (headers.UTCTime || '').slice(0, 5),
    w: white, b: black,
    we: parseInt(headers.WhiteElo, 10) || 0, be: parseInt(headers.BlackElo, 10) || 0,
    r: res, c: me, o: outcome,
    term: normTermination(headers.Termination || ''),
    tc: headers.TimeControl || '', sp: speedOf(base, inc),
    eco: opening[0] || headers.ECO || '', op: opening[1] || ecoUrlName(headers.ECOUrl || ''),
    link: headers.Link || (/^https?:\/\/\S+$/.test(headers.Site || '') ? headers.Site : ''),
    mv: moves.map((m) => m.uci()).join(' '),
    cl: clk, ev, bm, cls: cls.join(''), ph: ph.join(''),
    acc: [accW, accB], pv: pvsOut, crit, err: errs,
  };
}

// Eindstellingen krijgen geen engine-analyse (zoals analyze.terminal)
export function terminalInfo(b) {
  if (b.isCheckmate()) return { pvs: [{ s: { mate: 0 }, pv: [] }], d: 0, term: 'mate' };
  if (b.isStalemate() || b.isInsufficientMaterial()) return { pvs: [{ s: { cp: 0 }, pv: [] }], d: 0, term: 'draw' };
  return null;
}

// ------------------------------------------------------------------ puzzels (puzzles.py)
export const PUZZLE = { NODES_SOLVER: 600000, NODES_REPLY: 300000, MAX_SOLVER_MOVES: 6, ONLY_GAP: 20.0 };

export function validSolverMove(best, second, step, ptype) {
  const sb = best.s;
  if ('mate' in sb && sb.mate > 0) {
    if (!second) return true;
    const s2 = second.s;
    if ('mate' in s2 && s2.mate > 0) return s2.mate >= sb.mate + 2;
    return true;
  }
  const wb = W(sb);
  const ws = second ? W(second.s) : 0.0;
  if (wb - ws < PUZZLE.ONLY_GAP) return false;
  if (ptype === 'defense' && step === 0) return wb >= 30;
  return wb >= 65;
}

export function stableDepth(hist, bestMove) {
  let dStable = null;
  for (const [d, mv] of hist) {
    if (mv === bestMove) { if (dStable === null) dStable = d; } else dStable = null;
  }
  return dStable || 30;
}

// engine: { newgame(), analyse(fen, nodes, multipv) -> {lines:[{s,pv,d}], hist:[[d, mv]]} }
export async function solvePuzzle(engine, fen, ptype, nodes = PUZZLE) {
  const b = new Board(fen);
  await engine.newgame();
  let line = [];
  const alts = {}, evals = [];
  let sd = null, startWin = null;
  for (let step = 0; step < nodes.MAX_SOLVER_MOVES; step++) {
    const r = await engine.analyse(b.fen(), nodes.NODES_SOLVER, 2);
    const infos = r ? r.lines : [];
    if (!infos.length || !infos[0].pv.length) break;
    const best = infos[0];
    const second = infos.length > 1 ? infos[1] : null;
    if (step === 0) { sd = stableDepth(r.hist, best.pv[0]); startWin = W(best.s); }
    if (!validSolverMove(best, second, step, ptype)) break;
    const mv = best.pv[0];
    if (second && 'mate' in second.s && second.s.mate > 0 && 'mate' in best.s) alts[line.length] = [second.pv[0]];
    line.push(mv);
    evals.push(best.s);
    b.pushUci(mv);
    if (b.isGameOver()) break;
    const rep = await engine.analyse(b.fen(), nodes.NODES_REPLY, 1);
    if (!rep || !rep.lines.length || !rep.lines[0].pv.length) break;
    line.push(rep.lines[0].pv[0]);
    b.pushUci(rep.lines[0].pv[0]);
    if (b.isGameOver()) break;
  }
  if (line.length % 2 === 0 && line.length) line = line.slice(0, -1);
  return { line, alts, sd, startWin, final: evals.length ? evals[evals.length - 1] : null };
}

// Kandidaten [gi, ply, type] uit verwerkte partijen (puzzles.candidates)
export function puzzleCandidates(games) {
  const out = [];
  games.forEach((g, gi) => {
    const mv = g.mv.split(' ').filter(Boolean);
    if (mv.length < 4) return;
    const crit = new Map(g.crit.map((c) => [c[0], c]));
    const errs = new Map(g.err.map((e) => [e[0], e]));
    for (let i = 1; i < mv.length; i++) {
      const mine = (i % 2 === 0) === (g.c === 'w');
      if (!mine) continue;
      const c = crit.get(i), e = errs.get(i);
      if (c && c[2] === 0 && c[1] === 'a') out.push([gi, i, 'missed']);
      else if (c && c[2] === 0 && c[1] === 'd' && 'MUX'.includes(g.cls[i])) out.push([gi, i, 'defense']);
      else if (e && e[1] === 'X' && (e[2] === 'missed_win' || e[2] === 'missed_mate')) out.push([gi, i, 'missed']);
      if (e && 'MU'.includes(e[1]) && ['hung', 'tactic_allowed', 'mate_allowed'].includes(e[2]) && i + 1 < mv.length + 1) out.push([gi, i + 1, 'allowed']);
    }
  });
  return out;
}

export function boardAt(moves, ply) {
  const b = new Board(START_FEN);
  for (const u of moves.slice(0, ply)) b.pushUci(u);
  return b;
}

const roundHalfEven = (x) => { const f = Math.floor(x), d = x - f; if (d > 0.5) return f + 1; if (d < 0.5) return f; return f % 2 === 0 ? f : f + 1; };

export function difficulty(p, tags, gameFollowed) {
  const n = Math.floor((p.sol.length + 1) / 2);
  let r = 650 + 230 * (n - 1);
  if (tags.includes('quietMove')) r += 200;
  if (tags.includes('sacrifice')) r += 200;
  if (p.type === 'defense') r += 150;
  if (tags.includes('mateIn1')) r -= 200;
  if (tags.includes('hangingPiece') && n === 1) r -= 200;
  if (['fork', 'pin', 'skewer', 'discoveredAttack', 'capturingDefender', 'trappedPiece'].some((t) => tags.includes(t))) r += 60;
  r += 35 * Math.max(0, Math.min(p.sd || 10, 22) - 4);
  if (!gameFollowed) r += 80;
  return Math.trunc(Math.max(400, Math.min(2600, roundHalfEven(r / 10) * 10)));
}

// Puzzelrecord zoals in puzzles.json, of null als hij niet bruikbaar is.
export function assemblePuzzle(g, ply, ptype, key, res, nSeen, fen) {
  if (!res || !res.line || !res.line.length) return null;
  const mv = g.mv.split(' ');
  const line = res.line;
  const start = new Board(fen);
  const solver = start.turn;
  const prevBoard = boardAt(mv, ply - 1);
  const setup = mv[ply - 1];
  const smove = Move.fromUci(setup);
  const prevCapture = prevBoard.isCapture(smove);
  const moves = line.map((u) => Move.fromUci(u));
  const pcap = prevCapture ? [smove.to, capturedValue(prevBoard, smove)] : null;
  const tags = tagLine(start, moves, solver, { ply, prevCap: pcap, kind: ptype === 'defense' ? 'defense' : 'attack' });
  const final = res.final || { cp: 0 };
  const fw = W(final);
  if (!tags.includes('mate')) {
    if (ptype === 'defense') tags.push(fw < 70 ? 'equality' : 'advantage');
    else tags.push(fw >= 90 ? 'crushing' : 'advantage');
  }
  const gameMove = ply < mv.length ? mv[ply] : null;
  const gameFollowed = gameMove === line[0];
  if ((ptype === 'missed' || ptype === 'defense') && gameFollowed) return null;
  const p = {
    id: key, g: g.id, ply, type: ptype,
    fen: prevBoard.fen(), setup, sol: line,
    alts: res.alts, c: solver === WHITE ? 'w' : 'b',
    themes: [...new Set(tags)].sort(), motif: mainMotif(tags),
    played: gameMove, sd: res.sd,
    win0: pyRound(res.startWin || 50, 1), winEnd: pyRound(fw, 1),
    n: nSeen,
    d: g.d, opp: g.c === 'w' ? g.b : g.w,
  };
  const src = ptype === 'allowed' ? ply - 1 : ply;
  const err = g.err.find((e) => e[0] === src);
  p.et = err ? err[2] : null;
  p.rating = difficulty(p, tags, gameFollowed);
  return p;
}
