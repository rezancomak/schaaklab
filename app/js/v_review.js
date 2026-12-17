// Game review: eval bar, coach with move classification, board with badges, move list, graph.
import { Chess } from './chesslib.js';
import { Board, destsFrom } from './board.js';
import { $, esc, CLS, CLS_ORDER, clsIcon, okIcon, ICON, COACH, sanHtml, fmtEval, barPct, winPct, fmtClock, fmtDate, THEME, PIECE_NAME, TERM, PAL, sfx, num, paintEval, fitBoard, fmtTc } from './util.js';
import { oppName, myRating, oppRating } from './profile.js';

const NOTABLE = new Set(['B', 'G', 'I', 'M', 'X', 'U']);
const MOTIF_PHRASE = { fork: 'a fork', pin: 'a pin', skewer: 'a skewer', discoveredAttack: 'a discovered attack', doubleCheck: 'a double check', capturingDefender: 'a chance to remove the defender', trappedPiece: 'a trapped piece' };
const GRAPH_DARK = '#2a2f36';
const siteName = (url) => { try { const h = new URL(url).hostname.replace(/^www\./, ''); return /chess\.com$/.test(h) ? 'chess.com' : /lichess\.org$/.test(h) ? 'lichess' : h; } catch { return ''; } };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function prepGame(g) {
  if (g._prep) return g._prep;
  const c = new Chess();
  const ucis = g.mv ? g.mv.split(' ') : [];
  const fens = [c.fen()], sans = [], moves = [];
  for (const u of ucis) {
    const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    sans.push(m.san); moves.push(m); fens.push(c.fen());
  }
  g._prep = { ucis, fens, sans, moves };
  return g._prep;
}

export function sanOf(fen, uci) {
  try { const c = new Chess(fen); return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return uci; }
}
export function lineSans(fen, ucis, max = 8) {
  const c = new Chess(fen); const out = [];
  for (const u of ucis.slice(0, max)) {
    try { const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); out.push([m.san, m.color]); } catch { break; }
  }
  return out;
}
function material(fen) {
  let w = 0, b = 0;
  for (const ch of fen.split(' ')[0]) { const v = VAL[ch.toLowerCase()]; if (v === undefined) continue; if (ch === ch.toUpperCase()) w += v; else b += v; }
  return w - b;
}
const checkSq = (c) => {
  if (!c.inCheck()) return null;
  const t = c.turn();
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === t) return p.square;
  return null;
};

export function renderReview(el, ctx, idx, opts = {}) {
  const g = ctx.games[idx];
  if (!g) { el.innerHTML = '<div class="empty">Game not found.</div>'; return null; }
  const P = prepGame(g);
  const N = P.ucis.length;
  const me = g.c;
  const S = ctx.store.st.settings;
  ctx.setTitle('Game review', opts.backTo || 'games');
  let cur = Math.max(0, Math.min(N, opts.ply ?? 0));
  let showBest = S.showArrows;
  let mode = null; // null | {kind:'retry'|'line', ...}
  const errAt = new Map(g.err.map((e) => [e[0], e]));
  const critAt = new Map(g.crit.map((c) => [c[0], c]));
  const base = +(g.tc || '0').split('+')[0];

  el.innerHTML = `<div class="stage">
    <div class="bcol">
      <div class="evalh mob" id="rv-evh"><i></i><b></b></div>
      <div class="coach mob-coach" id="rv-coach-m"></div>
      <div class="plr" id="rv-top"></div>
      <div class="bwrap"><div class="evalv" id="rv-evv"><i></i><b class="top"></b><b class="bot"></b></div><div id="rv-board" style="flex:1"></div></div>
      <div class="plr" id="rv-bot"></div>
    </div>
    <div class="side">
      <div class="coach desk-coach" id="rv-coach-d"></div>
      <div class="mlist" id="rv-moves" role="list"></div>
      <svg id="rv-graph" role="img" aria-label="Evaluation over the game"></svg>
      <div class="navbar" id="rv-nav">
        <button type="button" class="tb" data-a="sum">${ICON.sum}<span>Summary</span></button>
        <button type="button" class="tb" data-a="show" aria-pressed="${showBest}">${ICON.eye}<span>Show</span></button>
        <button type="button" class="tb" data-a="best">${ICON.star}<span>Best</span></button>
        <button type="button" class="tb" data-a="prev" aria-label="Previous move">${ICON.prev}<span>Back</span></button>
        <button type="button" class="btn primary" data-a="next">Next</button>
      </div>
    </div>
  </div>`;
  // the coach sits above the board on phones and in the side panel on desktop
  const mq = window.matchMedia('(min-width: 900px)');
  const coachEl = () => (mq.matches ? $('#rv-coach-d', el) : $('#rv-coach-m', el));
  const syncCoachSlots = () => { $('#rv-coach-m', el).style.display = mq.matches ? 'none' : ''; $('#rv-coach-d', el).style.display = mq.matches ? '' : 'none'; };
  syncCoachSlots();

  const board = new Board($('#rv-board', el), { orientation: me, coords: S.coords, onMove: userMove });
  const unfit = fitBoard($('.bwrap', el), () => ['#rv-evh', '#rv-coach-m', '#rv-top', '#rv-bot', '#rv-moves', '#rv-nav'].map((s) => $(s, el)));

  // ------------------------------------------------------------ move list
  const ml = $('#rv-moves', el);
  ml.innerHTML = `<button type="button" data-p="0" aria-label="Starting position" class="m0">Start</button>` + P.sans.map((s, i) => {
    const col = i % 2 === 0 ? 'w' : 'b';
    const k = g.cls[i];
    return (i % 2 === 0 ? `<span class="no">${i / 2 + 1}.</span>` : '') +
      `<button type="button" data-p="${i + 1}" role="listitem">${NOTABLE.has(k) && ((i % 2 === 0) === (me === 'w') || k !== 'I') ? clsIcon(k) : ''}${sanHtml(s, col)}</button>`;
  }).join('');
  ml.addEventListener('click', (e) => { const b = e.target.closest('button[data-p]'); if (b) { mode = null; setPly(+b.dataset.p); } });

  // ------------------------------------------------------------ graph
  const svg = $('#rv-graph', el);
  function graphInner(w, h) {
    const x = (i) => (i / N) * w, y = (ev) => h - (barPct(ev) / 100) * h;
    let d = `M0,${h} `;
    for (let i = 0; i <= N; i++) d += `L${x(i).toFixed(1)},${y(g.ev[i]).toFixed(1)} `;
    d += `L${w},${h} Z`;
    const dots = g.err.map(([ply, k]) => `<circle cx="${x(ply + 1).toFixed(1)}" cy="${y(g.ev[ply + 1]).toFixed(1)}" r="3.6" fill="${CLS[k].col}" stroke="#fff" stroke-width="1.2"/>`).join('');
    return `<rect width="${w}" height="${h}" fill="${GRAPH_DARK}" rx="6"/><path d="${d}" fill="#fff" opacity=".94"/><line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="#8a9099" stroke-width=".6" stroke-dasharray="3 3"/>${dots}<line class="gcur" x1="${x(cur)}" x2="${x(cur)}" y1="0" y2="${h}" stroke="${PAL.accent}" stroke-width="2"/>`;
  }
  function drawGraph() {
    const w = svg.clientWidth || 300, h = 70;
    if (!N || !svg.clientWidth) { svg.innerHTML = ''; return; }
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = graphInner(w, h);
  }
  const ro = new ResizeObserver(drawGraph);
  ro.observe(svg);
  svg.addEventListener('click', (e) => { const r = svg.getBoundingClientRect(); mode = null; setPly(Math.round(((e.clientX - r.left) / r.width) * N)); });

  // ------------------------------------------------------------ players
  function plr(color) {
    const name = color === 'w' ? g.w : g.b, rating = color === 'w' ? g.we : g.be;
    let clk = null;
    for (let i = cur - 1; i >= 0; i--) if ((i % 2 === 0) === (color === 'w')) { clk = g.cl[i]; break; }
    if (clk === null && base) clk = base;
    const mat = material(mode && mode.fen ? mode.fen : P.fens[cur]) * (color === 'w' ? 1 : -1);
    return `<div class="av ${color}">${esc(name[0] || '?').toUpperCase()}</div><div class="nm">${esc(name)} <span class="rt">(${rating})</span>${mat > 0 ? ` <span class="mat">+${mat}</span>` : ''}</div>${clk !== null ? `<div class="clk${clk < 20 ? ' low' : ''}">${fmtClock(clk)}</div>` : ''}`;
  }

  // ------------------------------------------------------------ coach text
  function coachHtml() {
    if (mode && mode.kind === 'retry') {
      const st = mode.state;
      const hd = st === 'ok' ? `${okIcon(true)}<h3>${esc(mode.msg)}</h3>` : st === 'bad' ? `${okIcon(false)}<h3>${esc(mode.msg)}</h3>` : `${clsIcon(g.cls[mode.ply])}<h3>Find a better move</h3>`;
      return `<div class="hd">${hd}</div><p>${st === 'ok' ? 'Exactly. See the whole line with <b>Best</b>, or carry on.' : st === 'bad' ? 'Try again, or ask for the solution.' : `In the game you played ${sanHtml(P.sans[mode.ply], me)}. What was better?`}</p>
        <div class="acts">${st !== 'ok' ? `<button type="button" class="btn sm" data-a="sol">${ICON.bulb} Solution</button>` : ''}<button type="button" class="btn sm light" data-a="exit">Back to game</button></div>`;
    }
    if (mode && mode.kind === 'line') {
      const items = mode.sans.map(([s, c], i) => `${i === mode.i - 1 ? '<b style="text-decoration:underline">' : ''}${sanHtml(s, c)}${i === mode.i - 1 ? '</b>' : ''}`).join(' ');
      return `<div class="hd">${clsIcon('S')}<h3>${esc(mode.title)}</h3><span class="ev">${fmtEval(mode.ev)}</span></div><p>${items}</p>
        <div class="acts"><button type="button" class="btn sm lnav" data-a="lprev" aria-label="Previous move in line">${ICON.prev}</button><button type="button" class="btn sm lnav" data-a="lnext" aria-label="Next move in line">${ICON.next}</button><button type="button" class="btn sm light" data-a="exit">Back to game</button></div>`;
    }
    if (cur === 0) {
      const aw = g.acc[0], ab = g.acc[1];
      return `<div class="hd"><h3>${esc(g.w)} – ${esc(g.b)}</h3><span class="ev">${esc(g.r)}</span></div>
        <p class="intro">Accuracy: White <b>${num(aw)}</b>, Black <b>${num(ab)}</b> · ${esc(g.op || 'Opening')}.<span class="dsk"> Press <b>Next</b> to step through the game.</span></p>
        <div class="acts"><button type="button" class="btn sm" data-a="sum">${ICON.sum} Summary</button><button type="button" class="btn sm" data-a="key">First mistake</button></div>`;
    }
    const i = cur - 1, k = g.cls[i], mover = i % 2 === 0 ? 'w' : 'b';
    const san = P.sans[i];
    const best = g.bm[i];
    const bestSan = best && best !== P.ucis[i] ? sanOf(P.fens[i], best) : null;
    const isMe = mover === me;
    let txt = '';
    const e = errAt.get(i);
    if (k === 'K') txt = esc(g.op || 'Opening theory');
    else if (k === 'B') txt = 'A strong sacrifice, and the engine approves.';
    else if (k === 'G') txt = 'The only move that held the position or seized the chance.';
    else if (k === 'F') txt = 'There was only one legal move.';
    else if (k === 'S') txt = 'Exactly what Stockfish would play.';
    if (e) {
      const ref = g.bm[i + 1];
      const refSan = ref ? sanOf(P.fens[i + 1], ref) : null;
      const allowed = e[3] ? e[3].split(',') : [];
      const motif = ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'capturingDefender', 'trappedPiece'].find((t) => allowed.includes(t));
      const et = e[2];
      const oc = mover === 'w' ? 'b' : 'w';
      const cap = refSan && /x/.test(refSan) ? pieceOn(P.fens[i + 1], ref.slice(2, 4)) : null;
      const motifTxt = motif ? MOTIF_PHRASE[motif] : 'a combination';
      if (et === 'hung') txt = `After this ${isMe ? 'your opponent wins' : 'you win'} material with ${sanHtml(refSan, oc)}${cap ? ` (${isMe ? 'your' : 'the'} ${PIECE_NAME[cap]} is hanging)` : ''}.`;
      else if (et === 'tactic_allowed') txt = `This gives ${isMe ? 'your opponent' : 'you'} ${motifTxt}: ${sanHtml(refSan, oc)}.`;
      else if (et === 'mate_allowed') txt = `After this ${isMe ? 'your opponent has' : 'you have'} a forced mate, starting with ${sanHtml(refSan, oc)}.`;
      else if (et === 'missed_mate') txt = 'There was a forced mate on the board.';
      else if (et === 'missed_win') txt = 'There was a winning move here.';
      else if (et === 'endgame') txt = 'An endgame mistake: the position gets much worse.';
      else txt = 'The position gets much worse.';
      if (bestSan) txt += ` Better was ${sanHtml(bestSan, mover)}.`;
    } else if (bestSan && ['E', 'O', 'I'].includes(k)) txt += ` Best was ${sanHtml(bestSan, mover)}.`;
    const c = critAt.get(i);
    if (c && c[2] && isMe && (k === 'S' || k === 'G' || k === 'B') && c[3]) {
      const t = c[3].split(',').find((x) => ['fork', 'pin', 'skewer', 'discoveredAttack', 'mate', 'hangingPiece', 'defensiveMove', 'capturingDefender'].includes(x));
      if (t) txt += ` Motif: ${THEME[t].toLowerCase()}.`;
    }
    // thinking time
    if (g.cl[i] != null) {
      const prev = i >= 2 && g.cl[i - 2] != null ? g.cl[i - 2] : base;
      const inc = +((g.tc || '').split('+')[1] || 0);
      const spent = Math.max(0, prev - g.cl[i] + inc);
      if (spent >= 0) txt += ` <span class="tt">· ${num(spent, spent < 10 ? 1 : 0)} s thinking time</span>`;
    }
    const canRetry = isMe && ['I', 'M', 'X', 'U'].includes(k) && best;
    return `<div class="hd">${clsIcon(k)}<h3>${sanHtml(san, mover)} ${esc(CLS[k].phrase)}</h3><span class="ev">${fmtEval(g.ev[cur])}</span></div>
      ${txt ? `<p>${txt}</p>` : ''}
      <div class="acts">${canRetry ? `<button type="button" class="btn sm" data-a="retry">${ICON.retry} Retry</button>` : ''}<button type="button" class="btn sm light" data-a="analyse">${ICON.scope} Analyse</button></div>`;
  }
  function pieceOn(fen, sq) {
    try { const c = new Chess(fen); const p = c.get(sq); return p ? p.type : null; } catch { return null; }
  }

  // ------------------------------------------------------------ drawing
  function setPly(p) {
    cur = Math.max(0, Math.min(N, p));
    draw(true);
  }
  function draw(animate = true) {
    const fen = mode && mode.fen ? mode.fen : P.fens[cur];
    const c = new Chess(fen);
    let last = null, lastColor = null;
    if (mode && mode.last) { last = mode.last; lastColor = mode.lastColor || null; }
    else if (mode && mode.kind === 'retry') { const u = P.ucis[mode.ply - 1]; if (u) last = [u.slice(0, 2), u.slice(2, 4)]; }
    else if (cur > 0) { last = [P.ucis[cur - 1].slice(0, 2), P.ucis[cur - 1].slice(2, 4)]; lastColor = CLS[g.cls[cur - 1]].col + '99'; }
    board.set(fen, { lastMove: last, lastColor, check: checkSq(c), animate });
    board.clearBadges();
    const arrows = [];
    if (!mode && cur > 0) {
      board.badge(P.ucis[cur - 1].slice(2, 4), clsIcon(g.cls[cur - 1]));
      const best = g.bm[cur - 1];
      if (showBest && best && best !== P.ucis[cur - 1] && g.cls[cur - 1] !== 'K') arrows.push({ from: best.slice(0, 2), to: best.slice(2, 4), color: CLS.S.col, opacity: 0.7 });
    }
    if (mode && mode.badge) board.badge(mode.badge.sq, mode.badge.html);
    if (mode && mode.arrow) arrows.push(mode.arrow);
    board.arrows(arrows);
    board.movable(mode && mode.kind === 'retry' && mode.state !== 'ok' ? me : (mode ? null : c.turn()), (sq) => destsFrom(c, sq));
    // evaluation
    const ev = mode && mode.ev !== undefined ? mode.ev : g.ev[cur];
    paintEval($('#rv-evh', el), $('#rv-evv', el), ev, me);
    // players
    const opp = me === 'w' ? 'b' : 'w';
    $('#rv-top', el).innerHTML = plr(opp);
    $('#rv-bot', el).innerHTML = plr(me);
    // coach
    const ce = coachEl();
    ce.innerHTML = `<div class="who">${COACH}</div><div class="bubble">${coachHtml()}</div>`;
    // move list
    for (const b of ml.querySelectorAll('button[data-p]')) b.setAttribute('aria-current', +b.dataset.p === cur ? 'true' : 'false');
    const act = ml.querySelector(`button[data-p="${cur}"]`);
    if (act) {
      const r = act.getBoundingClientRect(), mr = ml.getBoundingClientRect();
      const wrap = getComputedStyle(ml).flexWrap === 'wrap';
      ml.scrollBy({ left: wrap ? 0 : r.left - mr.left - mr.width / 2 + r.width / 2, top: wrap ? r.top - mr.top - mr.height / 2 + r.height / 2 : 0, behavior: animate ? 'smooth' : 'auto' });
    }
    const cl = svg.querySelector('.gcur');
    if (cl) { const w = svg.clientWidth || 300; const x = (cur / Math.max(1, N)) * w; cl.setAttribute('x1', x); cl.setAttribute('x2', x); }
    $('#rv-nav [data-a="next"]', el).disabled = !mode && cur >= N;
    ctx.state.review = { id: g.id, ply: cur };
  }

  // ------------------------------------------------------------ moves on the board
  async function userMove(from, to, promo) {
    const fen = mode && mode.fen ? mode.fen : P.fens[cur];
    const c = new Chess(fen);
    let m;
    try { m = c.move({ from, to, promotion: promo || 'q' }); } catch { draw(false); return; }
    const uci = m.from + m.to + (m.promotion || '');
    (m.captured ? sfx.capture : c.inCheck() ? sfx.check : sfx.move)();
    if (mode && mode.kind === 'retry') {
      const best = g.bm[mode.ply];
      mode.fen = c.fen(); mode.last = [m.from, m.to];
      if (uci === best) {
        Object.assign(mode, { state: 'ok', msg: 'Best move found!', badge: { sq: m.to, html: okIcon(true) }, ev: g.ev[mode.ply] });
        sfx.good(); draw(true); return;
      }
      mode.state = 'thinking'; draw(true);
      const target = winPct(g.ev[mode.ply]);
      const r = ctx.engine.ready ? await ctx.engine.analyze(c.fen(), { depth: 13 }) : null;
      if (!mode || mode.kind !== 'retry') return;
      let ok = false, evAfter = null;
      if (r && r.lines[0]) {
        const s = r.lines[0].score;
        evAfter = s.mate !== undefined ? (s.mate > 0 ? '#' + s.mate : '#-' + Math.abs(s.mate)) : s.cp;
        const wAfter = winPct(evAfter);
        const mine = me === 'w' ? wAfter : 100 - wAfter, tgt = me === 'w' ? target : 100 - target;
        ok = mine >= tgt - 3;
      }
      if (ok) { Object.assign(mode, { state: 'ok', msg: 'Also a good move!', badge: { sq: m.to, html: okIcon(true) }, ev: evAfter }); sfx.good(); draw(true); }
      else {
        Object.assign(mode, { state: 'bad', msg: r ? 'That is not better' : 'Not the best move', badge: { sq: m.to, html: okIcon(false) } });
        sfx.bad(); draw(true);
        setTimeout(() => { if (mode && mode.kind === 'retry' && mode.state === 'bad') { mode.fen = P.fens[mode.ply]; mode.last = null; mode.badge = null; draw(true); } }, 900);
      }
      return;
    }
    // free exploration from the game position
    const base = mode && mode.kind === 'line' ? mode : null;
    mode = { kind: 'line', title: 'Your line', start: base ? base.start : fen, ucis: base ? [...base.ucis.slice(0, base.i), uci] : [uci] };
    mode.sans = lineSans(mode.start, mode.ucis, 30);
    mode.i = mode.ucis.length; mode.fen = c.fen(); mode.last = [m.from, m.to]; mode.ev = null;
    draw(true);
    evalLive(c.fen());
  }
  async function evalLive(fen) {
    if (!ctx.engine.ready) return;
    const r = await ctx.engine.analyze(fen, { depth: 16 });
    if (!r || !mode || mode.fen !== fen || !r.lines[0]) return;
    const s = r.lines[0].score;
    mode.ev = s.mate !== undefined ? (s.mate > 0 ? '#' + s.mate : '#-' + Math.abs(s.mate)) : s.cp;
    draw(false);
  }

  function lineGo(i) {
    const c = new Chess(mode.start);
    let last = null;
    for (const u of mode.ucis.slice(0, i)) { const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); last = [m.from, m.to]; }
    mode.i = i; mode.fen = c.fen(); mode.last = last; mode.ev = mode.evs ? mode.evs : null;
    draw(true);
    if (!mode.evs) evalLive(mode.fen);
  }

  function showBestLine() {
    const i = mode && mode.kind === 'retry' ? mode.ply : cur - 1;
    if (i < 0) return;
    const pv = (g.pv[i] || g.bm[i] || '').split(' ').filter(Boolean);
    if (!pv.length) return;
    mode = { kind: 'line', title: 'Best line', start: P.fens[i], ucis: pv, i: 0, evs: g.ev[i] };
    mode.sans = lineSans(mode.start, pv, 10);
    lineGo(1);
  }

  // ------------------------------------------------------------ buttons
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'next') { if (mode && mode.kind === 'line') { if (mode.i < mode.ucis.length) lineGo(mode.i + 1); else { mode = null; draw(); } } else if (mode) { mode = null; setPly(cur); } else setPly(cur + 1); }
    else if (a === 'prev') { if (mode && mode.kind === 'line' && mode.i > 1) lineGo(mode.i - 1); else if (mode) { mode = null; draw(); } else setPly(cur - 1); }
    else if (a === 'show') { showBest = !showBest; b.setAttribute('aria-pressed', showBest); draw(false); }
    else if (a === 'best') showBestLine();
    else if (a === 'lnext' && mode) { if (mode.i < mode.ucis.length) lineGo(mode.i + 1); }
    else if (a === 'lprev' && mode) { if (mode.i > 1) lineGo(mode.i - 1); }
    else if (a === 'exit') { mode = null; draw(); }
    else if (a === 'retry') { const i = cur - 1; mode = { kind: 'retry', ply: i, fen: P.fens[i], state: 'try' }; draw(true); }
    else if (a === 'sol') {
      if (!mode) return;
      const i = mode.ply, best = g.bm[i];
      const c = new Chess(P.fens[i]);
      const m = c.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] });
      Object.assign(mode, { fen: c.fen(), last: [m.from, m.to], state: 'ok', msg: `The solution: ${m.san}`, badge: { sq: m.to, html: clsIcon('S') } });
      draw(true);
    }
    else if (a === 'key') { const f = g.err.find((x) => (x[0] % 2 === 0) === (me === 'w')) || g.err[0]; if (f) setPly(f[0] + 1); else setPly(1); }
    else if (a === 'sum') openSummary();
    else if (a === 'analyse') ctx.go('analysis', { fen: mode && mode.fen ? mode.fen : P.fens[cur], orientation: me, from: { id: g.id, ply: cur } });
  });
  const onKey = (e) => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); $('#rv-nav [data-a="next"]', el).click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); $('#rv-nav [data-a="prev"]', el).click(); }
    else if (e.key === 'Home') setPly(0); else if (e.key === 'End') setPly(N);
  };
  document.addEventListener('keydown', onKey);
  const onMq = () => { syncCoachSlots(); draw(false); };
  mq.addEventListener('change', onMq);

  // ------------------------------------------------------------ summary
  function openSummary() {
    const cnt = { w: {}, b: {} };
    for (let i = 0; i < N; i++) { const c = i % 2 === 0 ? 'w' : 'b'; cnt[c][g.cls[i]] = (cnt[c][g.cls[i]] || 0) + 1; }
    const m = document.getElementById('modal');
    const rows = CLS_ORDER.map((k) => `<tr><td>${CLS[k].name}</td><td class="c">${cnt.w[k] || 0}</td><td class="c">${clsIcon(k)}</td><td class="c">${cnt.b[k] || 0}</td></tr>`).join('');
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sm-h">
      <div class="sheet-h"><h2 id="sm-h">Game summary</h2><button type="button" class="ib" id="sm-x" aria-label="Close">${ICON.close}</button></div>
      <div class="accs"><div class="box"><span class="small">${esc(g.w)}</span><b>${num(g.acc[0])}</b><span class="small">accuracy</span></div><div class="faint">vs</div><div class="box bk"><span class="small">${esc(g.b)}</span><b>${num(g.acc[1])}</b><span class="small">accuracy</span></div></div>
      ${N ? `<svg id="sm-graph" viewBox="0 0 600 84" preserveAspectRatio="none" style="width:100%;height:84px;margin:4px 0 12px;cursor:pointer" role="img" aria-label="Evaluation over the game; tap to jump to that move">${graphInner(600, 84)}</svg>` : ''}
      <table class="sumtbl"><tr><th></th><th>White</th><th></th><th>Black</th></tr>${rows}</table>
      <p class="small muted" style="margin-top:12px">${esc(g.op)} · ${esc(fmtTc(g.tc))} · ${fmtDate(g.d)} · ${esc(g.r)} (${esc((TERM[g.term] || g.term).toLowerCase())})</p>
      ${g.link && siteName(g.link) ? `<p class="small"><a class="ext" href="${esc(g.link)}" target="_blank" rel="noopener">Open on ${esc(siteName(g.link))} ${ICON.ext}</a></p>` : ''}
      <div class="row" style="margin-top:12px"><button type="button" class="btn primary" id="sm-go" style="margin-left:auto">Start review</button></div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; m.replaceChildren(); };
    m.onclick = (e) => {
      const gr = e.target.closest('#sm-graph');
      if (gr) { const r = gr.getBoundingClientRect(); close(); mode = null; setPly(Math.round(((e.clientX - r.left) / r.width) * N)); return; }
      if (e.target.closest('#sm-x')) { close(); return; }
      if (e.target === m || e.target.id === 'sm-go') { close(); if (e.target.id === 'sm-go' && cur === 0) setPly(1); }
    };
    m.onkeydown = (e) => { if (e.key === 'Escape') close(); };
    $('#sm-go').focus({ preventScroll: true });
  }

  draw(false);
  if (opts.summary) openSummary();
  return () => { document.removeEventListener('keydown', onKey); mq.removeEventListener('change', onMq); ro.disconnect(); unfit(); board.destroy(); };
}
