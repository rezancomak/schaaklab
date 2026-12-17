// Tactische motief-herkenning: regel voor regel overgezet uit pipeline/tactics.py (zelfde uitkomsten).
import { Board, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, WHITE, between, ray, KING_ATTACKS, sqFile, sqRank, square } from './mini.js';

export const VAL = [0, 1, 3, 3, 5, 9, 100];
export const MAT = [0, 1, 3, 3, 5, 9, 0];

export function materialBalance(board, color) {
  let s = 0;
  for (let q = 0; q < 64; q++) {
    const v = board.sq[q];
    if (!v) continue;
    const m = MAT[v > 0 ? v : -v];
    s += (v > 0) === color ? m : -m;
  }
  return s;
}

// Static exchange evaluation van een (slag)zet, vanuit de zettende partij.
export function seeMove(board, move) {
  const b = board.copy();
  const sq = move.to;
  let first;
  if (b.isEnPassant(move)) first = 1;
  else { const cap = b.pieceTypeAt(sq); first = cap ? MAT[cap] : 0; }
  if (move.promotion) first += MAT[move.promotion] - 1;
  const gains = [first];
  let onSq = move.promotion ? MAT[move.promotion] : MAT[b.pieceTypeAt(move.from)];
  if (b.pieceTypeAt(move.from) === KING) onSq = 100;
  b.push(move);
  for (let k = 0; k < 32; k++) {
    const caps = b.legalCapturesTo(sq).filter((m) => !m.promotion || m.promotion === QUEEN);
    if (!caps.length) break;
    let m = caps[0];
    for (const c of caps) if (VAL[b.pieceTypeAt(c.from)] < VAL[b.pieceTypeAt(m.from)]) m = c;
    gains.push(onSq - gains[gains.length - 1]);
    const pt = b.pieceTypeAt(m.from);
    onSq = pt === KING ? 100 : (m.promotion ? MAT[m.promotion] : MAT[pt]);
    b.push(m);
  }
  for (let i = gains.length - 1; i > 0; i--) gains[i - 1] = -Math.max(-gains[i - 1], gains[i]);
  return gains[0];
}

// Hoeveel materiaal de tegenpartij wint door (als zij aan zet waren) op `square` te slaan.
export function hangingValue(board, sq) {
  const p = board.pieceAt(sq);
  if (!p || p.type === KING) return 0;
  const b = board.copy();
  b.turn = !p.color;
  b.ep = -1;
  let best = 0;
  try {
    for (const m of b.legalCapturesTo(sq)) {
      if (m.promotion && m.promotion !== QUEEN) continue;
      best = Math.max(best, seeMove(b, m));
    }
  } catch { return 0; }
  return best;
}

export function capturedValue(board, move) {
  if (board.isEnPassant(move)) return 1;
  const t = board.pieceTypeAt(move.to);
  return t ? MAT[t] : 0;
}

// Netto materiaal dat de tegenstander kan winnen door het zojuist gezette stuk te slaan.
export function sacrificeValue(board, move) {
  const pt = board.pieceTypeAt(move.from);
  if ((pt === 0 || pt === PAWN || pt === KING) && !move.promotion) return 0;
  const b = board.copy();
  b.push(move);
  return hangingValue(b, move.to) - capturedValue(board, move);
}

function inBadSpot(board, sq) {
  if (!board.pieceAt(sq)) return false;
  return hangingValue(board, sq) > 0;
}

const relRank = (sq, color) => (color === WHITE ? sqRank(sq) : 7 - sqRank(sq));

export function endgameType(board) {
  const kinds = new Set();
  for (let q = 0; q < 64; q++) { const t = board.pieceTypeAt(q); if (t && t !== KING && t !== PAWN) kinds.add(t); }
  const only = (...ts) => kinds.size === ts.length && ts.every((t) => kinds.has(t));
  if (!kinds.size) return 'pawnEndgame';
  if (only(ROOK)) return 'rookEndgame';
  if (only(QUEEN)) return 'queenEndgame';
  if (only(BISHOP)) return 'bishopEndgame';
  if (only(KNIGHT)) return 'knightEndgame';
  if (only(QUEEN, ROOK)) return 'queenRookEndgame';
  return null;
}

export function phase(board, ply) {
  let n = 0;
  for (let q = 0; q < 64; q++) { const t = board.pieceTypeAt(q); if (t && t !== KING && t !== PAWN) n++; }
  if (n <= 6) return 'endgame';
  let wBack = 0, bBack = 0;
  for (let f = 0; f < 8; f++) {
    const w = board.sq[f], b = board.sq[56 + f];
    if (w > 0 && w !== PAWN) wBack++;
    if (b < 0 && b !== -PAWN) bBack++;
  }
  if (n <= 10 || wBack < 4 || bBack < 4 || ply >= 30) return 'middlegame';
  return 'opening';
}

// ------------------------------------------------------------------ motieven
function valuableTarget(board, sq, attackerType, solver) {
  const p = board.pieceAt(sq);
  if (!p || p.color === solver) return false;
  if (p.type === KING) return true;
  if (p.type === PAWN) return false;
  if (VAL[p.type] > VAL[attackerType]) return true;
  return board.attackers(p.color, sq).length === 0;
}

function laterSolverCaptures(boards, line, i, solver) {
  const caps = new Set();
  for (let j = i + 1; j < line.length; j++) if (boards[j].turn === solver && boards[j].isCapture(line[j])) caps.add(line[j].to);
  return caps;
}

function isFork(boards, line, i, solver) {
  const m = line[i], after = boards[i + 1];
  const piece = after.pieceAt(m.to);
  if (!piece || piece.type === KING) return false;
  if (inBadSpot(after, m.to)) return false;
  const targets = after.attacks(m.to).filter((sq) => valuableTarget(after, sq, piece.type, solver));
  if (targets.length < 2) return false;
  const later = laterSolverCaptures(boards, line, i, solver);
  const final = boards[boards.length - 1];
  return targets.some((t) => later.has(t)) || (final.isCheckmate() && final.turn !== solver);
}

function discovered(boards, line, i, solver) {
  const bb = boards[i], m = line[i], after = boards[i + 1];
  const sliders = [...after.pieces(BISHOP, solver), ...after.pieces(ROOK, solver), ...after.pieces(QUEEN, solver)].sort((a, b) => a - b);
  for (const s of sliders) {
    if (s === m.to) continue;
    const old = new Set(bb.attacks(s));
    for (const t of after.attacks(s)) {
      if (old.has(t)) continue;
      const p = after.pieceAt(t);
      if (!p || p.color === solver) continue;
      if (!between(s, t).includes(m.from)) continue;
      if (p.type === KING) return 'check';
      if (p.type !== PAWN && (VAL[p.type] >= VAL[after.pieceTypeAt(s)] || after.attackers(p.color, t).length === 0)) {
        const later = laterSolverCaptures(boards, line, i, solver);
        if (later.has(t) || (after.isCheck() && m.to !== t)) return 'attack';
      }
    }
  }
  return null;
}

function* squaresBeyond(a, b) {
  const fa = sqFile(a), ra = sqRank(a), fb = sqFile(b), rb = sqRank(b);
  const df = Math.sign(fb - fa), dr = Math.sign(rb - ra);
  let f = fb + df, r = rb + dr;
  while (f >= 0 && f < 8 && r >= 0 && r < 8) { yield square(f, r); f += df; r += dr; }
}

function isPin(boards, line, i, solver) {
  const bb = boards[i], m = line[i], after = boards[i + 1];
  const enemy = !solver;
  const later = laterSolverCaptures(boards, line, i, solver);
  // (a) zet creëert een absolute penning en het gepende stuk wordt later geslagen
  for (const sq of after.occupiedCo(enemy)) {
    const t = after.pieceTypeAt(sq);
    if (t === KING || t === PAWN) continue;
    if (after.isPinned(enemy, sq) && !bb.isPinned(enemy, sq) && later.has(sq)) {
      if (after.pinRay(enemy, sq).includes(m.to)) return true;
    }
  }
  // (b) relatieve penning: loper/toren/dame valt stuk aan met waardevoller stuk erachter
  const piece = after.pieceAt(m.to);
  if (piece && (piece.type === BISHOP || piece.type === ROOK || piece.type === QUEEN)) {
    for (const t of after.attacks(m.to)) {
      const p = after.pieceAt(t);
      if (!p || p.color === solver || p.type === KING || p.type === PAWN) continue;
      if (!ray(m.to, t).length) continue;
      let behind = null;
      for (const sq of squaresBeyond(m.to, t)) if (after.pieceAt(sq)) { behind = sq; break; }
      if (behind === null) continue;
      const q = after.pieceAt(behind);
      if (q.color === enemy && q.type !== PAWN && VAL[q.type] > VAL[p.type] && later.has(t)) return true;
    }
  }
  // (c) uitbuiten: slaan van een stuk waarvan alle verdedigers absoluut gepend zijn
  if (bb.isCapture(m)) {
    const defenders = bb.attackers(enemy, m.to);
    if (defenders.length && defenders.every((d) => bb.isPinned(enemy, d) && !bb.pinRay(enemy, d).includes(m.to))) return true;
  }
  return false;
}

function isSkewer(boards, line, i, solver) {
  if (i + 2 >= line.length) return false;
  const m = line[i], reply = line[i + 1], m2 = line[i + 2];
  const after = boards[i + 1];
  const piece = after.pieceAt(m.to);
  if (!piece || !(piece.type === BISHOP || piece.type === ROOK || piece.type === QUEEN)) return false;
  if (m2.from !== m.to || !boards[i + 2].isCapture(m2)) return false;
  const v = reply.from;
  const vp = after.pieceAt(v);
  if (!vp || vp.color === solver) return false;
  if (!between(m.to, m2.to).includes(v)) return false;
  const w = boards[i + 2].pieceAt(m2.to);
  if (!w) return false;
  return vp.type === KING || VAL[vp.type] > VAL[w.type];
}

function isCapturingDefender(boards, line, i, solver) {
  if (i + 2 >= line.length) return false;
  const bb = boards[i], m = line[i];
  if (!bb.isCapture(m)) return false;
  const enemy = !solver;
  const d = m.to;
  const m2 = line[i + 2];
  if (!boards[i + 2].isCapture(m2)) return false;
  const x = m2.to;
  if (x === d) return false;
  const xp = bb.pieceAt(x);
  if (!xp || xp.color !== enemy || xp.type === PAWN) return false;
  const defenders = bb.attackers(enemy, x);
  return defenders.includes(d) && defenders.length === 1 && bb.attackers(solver, x).length > 0;
}

function isTrapped(boards, line, i, solver) {
  const bb = boards[i], m = line[i];
  if (!bb.isCapture(m) || i === 0) return false;
  const t = m.to;
  const p = bb.pieceAt(t);
  if (!p || p.type === PAWN || p.type === KING) return false;
  const prev = boards[i - 1];
  const src = line[i - 1].to === t ? line[i - 1].from : t;
  const q = prev.pieceAt(src);
  if (!q || q.color === solver || q.type !== p.type) return false;
  if (!prev.attackers(solver, src).length || prev.isCheck()) return false;
  if (prev.isPinned(q.color, src)) return false;
  const b = prev.copy();
  if (b.turn !== q.color) return false;
  for (const mv of b.legalMoves()) {
    if (mv.from !== src) continue;
    if (b.isCapture(mv) && seeMove(b, mv) >= 0) return false;
    b.push(mv);
    const safe = hangingValue(b, mv.to) <= 0;
    b.pop();
    if (safe) return false;
  }
  return true;
}

function backRankMate(final) {
  const loser = final.turn;
  const k = final.king(loser);
  if (k === null) return false;
  const back = loser === WHITE ? 0 : 7;
  if (sqRank(k) !== back) return false;
  const checkers = final.checkers();
  if (!checkers.length || !checkers.every((c) => (final.pieceTypeAt(c) === ROOK || final.pieceTypeAt(c) === QUEEN) && sqRank(c) === back)) return false;
  const fwd = loser === WHITE ? 1 : -1;
  let blocked = 0;
  for (const df of [-1, 0, 1]) {
    const f = sqFile(k) + df;
    if (f >= 0 && f < 8) {
      const p = final.pieceAt(square(f, back + fwd));
      if (p && p.color === loser) blocked++;
    }
  }
  return blocked >= 2;
}

function smotheredMate(final) {
  const loser = final.turn;
  const k = final.king(loser);
  const checkers = final.checkers();
  if (checkers.length !== 1 || final.pieceTypeAt(checkers[0]) !== KNIGHT) return false;
  for (const sq of KING_ATTACKS[k]) {
    const p = final.pieceAt(sq);
    if (!p || p.color !== loser) return false;
  }
  return true;
}

// Gedekt door `color`, ook via röntgen achter een aanvallende lange-afstandsschuiver (lichess).
function isDefended(board, color, sq) {
  if (board.attackers(color, sq).length) return true;
  for (const a of board.attackers(!color, sq)) {
    const t = board.pieceTypeAt(a);
    if (t === BISHOP || t === ROOK || t === QUEEN) {
      const bc = board.copy();
      bc.removePieceAt(a);
      if (bc.attackers(color, sq).length) return true;
    }
  }
  return false;
}

// Labels voor een variant. line[0] is een zet van `solver`. prevCap = [veld, waarde] of null.
export function tagLine(start, line, solver, { ply = 40, prevMoveCapture = false, kind = 'attack', prevCap = null } = {}) {
  const tags = new Set();
  const boards = [start.copy()];
  const b = start.copy();
  for (const mv of line) {
    if (!b.isLegal(mv)) break;
    b.push(mv);
    boards.push(b.copy());
  }
  line = line.slice(0, boards.length - 1);
  if (!line.length) return [];
  const final = boards[boards.length - 1];
  const solverIdx = [];
  for (let i = 0; i < line.length; i++) if (boards[i].turn === solver) solverIdx.push(i);
  const n = solverIdx.length;

  if (final.isCheckmate() && final.turn !== solver) {
    tags.add('mate');
    tags.add(n <= 4 ? 'mateIn' + n : 'mateIn5plus');
    if (backRankMate(final)) tags.add('backRankMate');
    if (smotheredMate(final)) tags.add('smotheredMate');
  }

  const mat0 = materialBalance(start, solver);
  for (const i of solverIdx) {
    const bb = boards[i], m = line[i], after = boards[i + 1];
    if (after.isCheck() && after.checkers().length >= 2) tags.add('doubleCheck');
    const d = discovered(boards, line, i, solver);
    if (d === 'check') { tags.add('discoveredCheck'); tags.add('discoveredAttack'); } else if (d === 'attack') tags.add('discoveredAttack');
    if (isFork(boards, line, i, solver)) tags.add('fork');
    if (isPin(boards, line, i, solver)) tags.add('pin');
    if (isSkewer(boards, line, i, solver)) tags.add('skewer');
    if (isCapturingDefender(boards, line, i, solver)) tags.add('capturingDefender');
    if (isTrapped(boards, line, i, solver)) tags.add('trappedPiece');
    if (m.promotion) { tags.add('promotion'); if (m.promotion !== QUEEN) tags.add('underPromotion'); }
    const pt = bb.pieceTypeAt(m.from);
    if (pt === PAWN && relRank(m.to, solver) >= 5 && !m.promotion) tags.add('advancedPawn');
    if (!after.isCheckmate() && sacrificeValue(bb, m) >= 2) tags.add('sacrifice');
    if (i > 0 && materialBalance(after, solver) <= mat0 - 2) tags.add('sacrifice');
  }

  const first = line[0];
  const s0 = boards[0];
  if (s0.isCapture(first) && !s0.isEnPassant(first)) {
    const cap = s0.pieceAt(first.to);
    if (cap && cap.type !== PAWN && cap.type !== KING && !isDefended(s0, cap.color, first.to)) {
      let recap = prevCap !== null && prevCap[0] === first.to && prevCap[1] >= MAT[cap.type];
      if (prevCap === null && prevMoveCapture && n > 2) recap = true;
      let kept = true;
      if (solverIdx.length >= 2) {
        const j = solverIdx[1];
        kept = materialBalance(boards[j + 1], solver) >= materialBalance(boards[1], solver);
      }
      if (!recap && kept) tags.add('hangingPiece');
    }
  }
  if (!tags.has('mate')) {
    const last = solverIdx[solverIdx.length - 1];
    const gain = materialBalance(boards[last + 1], solver) - mat0 - hangingValue(boards[last + 1], line[last].to);
    if (gain >= 2) tags.add('winMaterial');
  }
  const givesCheck = boards[1].isCheck();
  if (!s0.isCapture(first) && !givesCheck && !first.promotion && !tags.has('mateIn1')) tags.add('quietMove');
  if (kind === 'defense') tags.add('defensiveMove');

  const ph = phase(start, ply);
  tags.add(ph);
  if (ph === 'endgame') { const et = endgameType(start); if (et) tags.add(et); }
  tags.add({ 1: 'oneMove', 2: 'short', 3: 'long' }[n] || 'veryLong');
  return [...tags].sort();
}

const MOTIF_ORDER = ['backRankMate', 'smotheredMate', 'mate', 'doubleCheck', 'fork', 'skewer', 'pin',
  'discoveredAttack', 'capturingDefender', 'trappedPiece', 'hangingPiece', 'promotion',
  'sacrifice', 'advancedPawn', 'exposedKing', 'defensiveMove', 'quietMove', 'winMaterial'];

export function mainMotif(tags) {
  for (const o of MOTIF_ORDER) if (tags.includes(o)) return o;
  return 'other';
}

export { Board };
