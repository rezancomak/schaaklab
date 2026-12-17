// Weakness profile: every statistic is computed in the browser from the games (and can be filtered).
import { winPct, THEME, ETYPE } from './util.js';

export const MOTIF_KEYS = ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece', 'trappedPiece',
  'capturingDefender', 'sacrifice', 'promotion', 'advancedPawn', 'quietMove', 'mate', 'backRankMate', 'smotheredMate'];

const moveAcc = (before, after) => {
  if (after >= before) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw + 1));
};

export function myRating(g) { return g.c === 'w' ? g.we : g.be; }
export function oppRating(g) { return g.c === 'w' ? g.be : g.we; }
export function oppName(g) { return g.c === 'w' ? g.b : g.w; }
export function myAcc(g) { return g.c === 'w' ? g.acc[0] : g.acc[1]; }
export function family(name) { return (name || 'Unknown').split(':')[0].trim(); }

export function filterGames(games, f = {}) {
  return games.filter((g) => (!f.month || g.d.slice(0, 7) === f.month) && (!f.speed || g.sp === f.speed) && (!f.color || g.c === f.color));
}

export function computeProfile(games) {
  const P = {
    n: games.length, W: 0, D: 0, L: 0, accs: [], cls: {}, rating: [],
    phase: { o: { m: 0, acc: 0, err: 0, lost: 0 }, m: { m: 0, acc: 0, err: 0, lost: 0 }, e: { m: 0, acc: 0, err: 0, lost: 0 } },
    clockFrac: [0, 0, 0, 0].map(() => ({ m: 0, err: 0 })), clockAbs: { m: 0, err: 0 },
    spent: [0, 0, 0, 0, 0].map(() => ({ m: 0, err: 0 })),
    etype: {}, etypeLost: {}, motif: {}, allowed: {}, allowedLost: {},
    defense: { opp: 0, found: 0, lost: 0 }, attack: { opp: 0, found: 0, lost: 0 },
    openings: { w: {}, b: {} }, conv: { n: 0, won: 0 }, comeback: { n: 0, saved: 0 }, lossTerm: {},
    piece: {}, myMoves: 0, errors: 0, blunders: 0, lostTotal: 0,
  };
  for (const g of games) {
    P[g.o]++;
    const a = myAcc(g); if (a != null) P.accs.push(a);
    P.rating.push({ d: g.d, t: g.t, r: myRating(g), sp: g.sp });
    if (g.o === 'L') P.lossTerm[g.term] = (P.lossTerm[g.term] || 0) + 1;
    const fam = family(g.op);
    const ob = (P.openings[g.c][fam] ||= { n: 0, pts: 0, acc: 0, accN: 0, W: 0, D: 0, L: 0 });
    ob.n++; ob[g.o]++; ob.pts += g.o === 'W' ? 1 : g.o === 'D' ? 0.5 : 0; if (a != null) { ob.acc += a; ob.accN++; }
    const mv = g.mv ? g.mv.split(' ') : [];
    const [base] = (g.tc || '').split('+').map(Number);
    const mineAt = (i) => (i % 2 === 0) === (g.c === 'w');
    let maxW = 0, minW = 100;
    for (let i = 0; i < mv.length; i++) {
      if (!mineAt(i)) continue;
      const k = g.cls[i];
      P.cls[k] = (P.cls[k] || 0) + 1;
      const wb = winPct(g.ev[i]), wa = winPct(g.ev[i + 1]);
      const before = g.c === 'w' ? wb : 100 - wb, after = g.c === 'w' ? wa : 100 - wa;
      if (i >= 16) { maxW = Math.max(maxW, before); minW = Math.min(minW, before); }
      if (k === 'K' || k === 'F') continue;
      P.myMoves++;
      const isErr = k === 'M' || k === 'U' || k === 'X';
      const lost = isErr ? Math.max(0, before - after) / 100 : 0;
      if (isErr) { P.errors++; P.lostTotal += lost; }
      if (k === 'U') P.blunders++;
      const ph = P.phase[g.ph[i]] || P.phase.m;
      ph.m++; ph.acc += moveAcc(before, after); if (isErr) { ph.err++; ph.lost += lost; }
      const c = g.cl[i];
      // clock statistics only in positions that were still open (no decided endgames)
      if (c != null && base && before >= 15 && before <= 85) {
        const fr = c / base;
        const b = fr > 0.5 ? 0 : fr > 0.25 ? 1 : fr > 0.1 ? 2 : 3;
        P.clockFrac[b].m++; if (isErr) P.clockFrac[b].err++;
        if (c < 30) { P.clockAbs.m++; if (isErr) P.clockAbs.err++; }
        const prev = i >= 2 && g.cl[i - 2] != null ? g.cl[i - 2] : base;
        const inc = +((g.tc || '').split('+')[1] || 0);
        const sp = Math.max(0, prev - c + inc);
        const sb = sp < 2 ? 0 : sp < 5 ? 1 : sp < 15 ? 2 : sp < 45 ? 3 : 4;
        P.spent[sb].m++; if (isErr) P.spent[sb].err++;
      }
    }
    if (maxW >= 85) { P.conv.n++; if (g.o === 'W') P.conv.won++; }
    if (minW <= 15) { P.comeback.n++; if (g.o !== 'L') P.comeback.saved++; }
    // critical moments
    for (const [ply, kind, found, tags] of g.crit) {
      const wb = winPct(g.ev[ply]), wa = winPct(g.ev[ply + 1]);
      const lost = found ? 0 : Math.max(0, g.c === 'w' ? wb - wa : wa - wb) / 100;
      const bucket = kind === 'a' ? P.attack : P.defense;
      bucket.opp++; if (found) bucket.found++; else bucket.lost += lost;
      if (kind !== 'a') continue;
      const ts = tags ? tags.split(',') : [];
      for (const t of ts) {
        if (!MOTIF_KEYS.includes(t)) continue;
        const m = (P.motif[t] ||= { opp: 0, found: 0, lost: 0 });
        m.opp++; if (found) m.found++; else m.lost += lost;
      }
    }
    for (const [ply, k, et, allowed] of g.err) {
      const wb = winPct(g.ev[ply]), wa = winPct(g.ev[ply + 1]);
      const lost = Math.max(0, g.c === 'w' ? wb - wa : wa - wb) / 100;
      P.etype[et] = (P.etype[et] || 0) + 1;
      P.etypeLost[et] = (P.etypeLost[et] || 0) + lost;
      if (['hung', 'tactic_allowed', 'mate_allowed'].includes(et)) {
        for (const t of (allowed ? allowed.split(',') : [])) {
          if (!MOTIF_KEYS.includes(t) || t === 'sacrifice' || t === 'quietMove') continue;
          P.allowed[t] = (P.allowed[t] || 0) + 1;
          P.allowedLost[t] = (P.allowedLost[t] || 0) + lost;
        }
      }
    }
  }
  P.score = P.n ? (P.W + P.D / 2) / P.n : 0;
  P.avgAcc = P.accs.length ? P.accs.reduce((a, b) => a + b, 0) / P.accs.length : null;
  P.weak = weaknesses(P);
  return P;
}

// Beta-smoothed miss rate (prior = the average)
const smooth = (miss, n, prior, k = 6) => (miss + prior * k) / (n + k);

export function weaknesses(P) {
  const out = [];
  const perGame = (x) => P.n ? x / P.n : 0;
  const attMiss = P.attack.opp ? 1 - P.attack.found / P.attack.opp : 0.3;
  // 1. tactical motifs you miss
  for (const [k, m] of Object.entries(P.motif)) {
    if (m.opp < 4 || k === 'quietMove' || k === 'sacrifice') continue;
    const miss = m.opp - m.found;
    const rate = smooth(miss, m.opp, attMiss);
    out.push({
      key: 'motif:' + k, theme: k, kind: 'missed', cost: m.lost, rate,
      title: MISS_TITLE[k] || `Missing: ${THEME[k].toLowerCase()}`,
      text: `You found ${m.found} of ${m.opp} chances for ${phrase(k)} (${Math.round(m.found / m.opp * 100)}%). That cost you about ${fmtPts(m.lost)}.`,
      meter: 1 - m.found / m.opp,
    });
  }
  // 2. defending
  if (P.defense.opp >= 6) {
    out.push({
      key: 'defense', theme: 'defensiveMove', kind: 'defense', cost: P.defense.lost,
      title: 'Defending under pressure',
      text: `When only one defensive move held, you found it ${P.defense.found} of ${P.defense.opp} times (${Math.round(P.defense.found / P.defense.opp * 100)}%).`,
      meter: 1 - P.defense.found / P.defense.opp,
    });
  }
  // 3. error types
  const et = P.etype, el = P.etypeLost;
  if (et.hung) out.push({ key: 'hung', theme: 'hangingPiece', kind: 'allowed', cost: el.hung, title: 'Hanging pieces', text: `${et.hung}× you left a piece unprotected, ${(perGame(et.hung) * 10).toFixed(1)} times per 10 games on average. Cost: ${fmtPts(el.hung)}.`, meter: Math.min(1, perGame(et.hung)) });
  if (et.mate_allowed) out.push({ key: 'mate_allowed', theme: 'mate', kind: 'allowed', cost: el.mate_allowed, title: 'Overlooking mate threats', text: `${et.mate_allowed}× you allowed a mating combination. Cost: ${fmtPts(el.mate_allowed)}.`, meter: Math.min(1, perGame(et.mate_allowed) * 4) });
  if (et.missed_mate) out.push({ key: 'missed_mate', theme: 'mate', kind: 'missed', cost: el.missed_mate, title: 'Missing forced mates', text: `${et.missed_mate}× there was a forced mate on the board that you didn't play.`, meter: Math.min(1, perGame(et.missed_mate) * 4) });
  for (const [k, n] of Object.entries(P.allowed)) {
    if (n < 4 || ['hangingPiece', 'mate', 'sacrifice', 'quietMove', 'advancedPawn', 'promotion'].includes(k)) continue;
    out.push({ key: 'allowed:' + k, theme: k, kind: 'allowed', cost: P.allowedLost[k] * 0.8, title: `Walking into ${phrase(k)}`, text: `${n}× you gave your opponent ${phrase(k)}. Cost: ${fmtPts(P.allowedLost[k])}.`, meter: Math.min(1, n / Math.max(10, P.n / 4)) });
  }
  // 4. endgame
  const ph = P.phase;
  if (ph.e.m >= 60) {
    const accE = ph.e.acc / ph.e.m, accM = ph.m.m ? ph.m.acc / ph.m.m : accE;
    if (accE < accM - 2) out.push({ key: 'endgame', theme: 'endgame', kind: null, cost: ph.e.lost * 0.6, title: 'Endgame technique', text: `Your move accuracy in endgames is ${Math.round(accE)}%, against ${Math.round(accM)}% in the middlegame.`, meter: Math.min(1, (accM - accE) / 20) });
  }
  // 5. time trouble and fast moves
  const cf = P.clockFrac, hi = cf[0].m ? cf[0].err / cf[0].m : 0, lo = cf[3].m ? cf[3].err / cf[3].m : 0;
  if (cf[3].m >= 40 && hi > 0 && lo / hi >= 1.5) out.push({ key: 'time', theme: null, kind: null, cost: (lo - hi) * cf[3].m * 0.25, title: 'Time trouble', text: `With less than 10% of your time left, ${Math.round(lo * 100)}% of your moves are mistakes, against ${Math.round(hi * 100)}% with plenty of time. Avoid long thinks early in the game.`, meter: Math.min(1, lo / Math.max(hi, 0.01) / 5) });
  const sp = P.spent, fast = sp[0].m ? sp[0].err / sp[0].m : 0, slow = (sp[2].m + sp[3].m) ? (sp[2].err + sp[3].err) / (sp[2].m + sp[3].m) : 0;
  if (sp[0].m >= 80 && slow > 0 && fast / slow >= 1.3) out.push({ key: 'fast', theme: null, kind: null, cost: (fast - slow) * sp[0].m * 0.25, title: 'Playing too fast', text: `Moves made within 2 seconds go wrong ${(fast / slow).toFixed(1)}× as often as moves you think about for 5–45 seconds.`, meter: Math.min(1, fast / slow / 4) });
  // 6. converting won positions
  if (P.conv.n >= 10 && P.conv.won / P.conv.n < 0.8) out.push({ key: 'convert', theme: 'crushing', kind: 'missed', cost: (P.conv.n - P.conv.won) * 0.35, title: 'Converting won positions', text: `Of the ${P.conv.n} games where you were clearly winning, you won ${P.conv.won} (${Math.round(P.conv.won / P.conv.n * 100)}%).`, meter: 1 - P.conv.won / P.conv.n });
  out.sort((a, b) => b.cost - a.cost);
  return out;
}

const PHRASE = {
  fork: 'a fork', pin: 'a pin', skewer: 'a skewer', discoveredAttack: 'a discovered attack', doubleCheck: 'a double check',
  hangingPiece: 'free material', trappedPiece: 'a trapped piece', capturingDefender: 'capturing the defender', mate: 'mate',
  backRankMate: 'a back-rank mate', smotheredMate: 'a smothered mate', promotion: 'a promotion', advancedPawn: 'an advanced pawn',
  sacrifice: 'a sacrifice', quietMove: 'a quiet move',
};
const phrase = (k) => PHRASE[k] || (THEME[k] || k).toLowerCase();
const MISS_TITLE = {
  fork: 'Missing forks', pin: 'Missing pins', skewer: 'Missing skewers', discoveredAttack: 'Missing discovered attacks',
  doubleCheck: 'Missing double checks', hangingPiece: 'Leaving free material', trappedPiece: 'Missing trapped pieces',
  capturingDefender: 'Not capturing the defender', mate: 'Missing mating attacks', backRankMate: 'Missing back-rank mates',
  smotheredMate: 'Missing smothered mates', promotion: 'Missing promotions', advancedPawn: 'Underrating passed pawns',
};
export const fmtPts = (x) => `${x.toFixed(1)} game point${Math.abs(x - 1) < 0.05 ? '' : 's'}`;

// Weight per theme for puzzle selection (higher = train more). Keys: 'theme' and 'kind:theme'.
export function themeWeights(P) {
  const w = {}, why = {};
  const items = P.weak.filter((x) => x.theme);
  const tot = items.reduce((a, x) => a + Math.max(0, x.cost), 0) || 1;
  for (const x of items) {
    const v = Math.max(0.02, x.cost / tot);
    const keys = [x.theme, x.kind ? x.kind + ':' + x.theme : null].filter(Boolean);
    for (const k of keys) {
      if (!w[k] || v > w[k]) { w[k] = v; why[k] = x.title; }
    }
  }
  return { w, why };
}

export { ETYPE };
