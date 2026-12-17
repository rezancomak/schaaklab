// Puzzle trainer: puzzles from your own games, chosen by your weaknesses, with a rating and spaced review.
import { Chess } from './chesslib.js';
import { Board, destsFrom } from './board.js';
import { $, esc, ICON, okIcon, sanHtml, sfx, THEME, PTYPE, PAL, fmtDate, fitBoard } from './util.js';
import { themeWeights, oppName } from './profile.js';
import { sanOf } from './v_review.js';

const DAY = 864e5;
const INTERVAL = [15 * 60e3, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY];
const SHOW_THEMES = ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece', 'trappedPiece', 'capturingDefender',
  'winMaterial', 'sacrifice', 'quietMove', 'defensiveMove', 'promotion', 'advancedPawn', 'mate', 'mateIn1', 'mateIn2', 'mateIn3', 'backRankMate',
  'smotheredMate', 'opening', 'middlegame', 'endgame', 'rookEndgame', 'pawnEndgame', 'crushing', 'equality', 'oneMove', 'short', 'long', 'veryLong'];

// 'Hanging pieces' also trains the puzzles that come from your own hanging pieces
const hasTheme = (p, t) => p.themes.includes(t) || p.motif === t || (t === 'hangingPiece' && p.et === 'hung');

function pick(ctx, sel) {
  const st = ctx.store.st, now = Date.now();
  const { w, why } = ctx._tw || (ctx._tw = themeWeights(ctx.profile));
  const bias = st.settings.bias ?? 0.75;
  const recent = new Set(st.hist.slice(-40).map((h) => h[0]));
  let pool = ctx.puzzles;
  if (sel.theme) pool = pool.filter((p) => hasTheme(p, sel.theme));
  if (sel.type) { const q = pool.filter((p) => p.type === sel.type); if (q.length >= 5 || !sel.theme) pool = q; }
  if (sel.mode === 'review') pool = pool.filter((p) => st.box[p.id] && st.box[p.id][2] > 0 && st.box[p.id][1] <= now);
  const cand = [];
  for (const p of pool) {
    const e = st.box[p.id];
    if (recent.has(p.id) && pool.length > 60) continue;
    if (e && e[1] > now && sel.mode !== 'review' && !sel.theme) continue;
    let tw = 0, reason = null;
    for (const t of p.themes.concat(p.motif, p.et === 'hung' ? ['hangingPiece'] : [])) {
      const a = (w[p.type + ':' + t] || 0), b = (w[t] || 0) * 0.6;
      if (a > tw) { tw = a; reason = why[p.type + ':' + t]; }
      if (b > tw) { tw = b; reason = why[t]; }
    }
    let x = (1 - bias) + bias * Math.min(3, tw * 8);
    const d = (p.rating - st.rating) / 320;
    x *= Math.exp(-d * d) + 0.04;
    if (e && e[2] > 0 && e[1] <= now) x *= 3;
    if (e && e[3] > 0) x *= 0.15;
    if (p.type === 'allowed') x *= 0.85;
    x *= 1 + 0.25 * (p.n - 1);
    cand.push([p, x, reason]);
  }
  if (!cand.length) return null;
  const tot = cand.reduce((a, c) => a + c[1], 0);
  let r = Math.random() * tot;
  for (const c of cand) { r -= c[1]; if (r <= 0) return { p: c[0], reason: c[2] }; }
  const c = cand[cand.length - 1];
  return { p: c[0], reason: c[2] };
}

export function renderPuzzles(el, ctx, opts = {}) {
  const st = ctx.store.st;
  ctx.setTitle('Puzzles');
  const sel = ctx.state.puzzleSel || (ctx.state.puzzleSel = { mode: 'smart', theme: null, type: null });
  if (opts.theme !== undefined) { sel.theme = opts.theme; sel.type = opts.type || null; sel.mode = opts.theme ? 'theme' : 'smart'; }
  const dueCount = () => ctx.puzzles.filter((p) => st.box[p.id] && st.box[p.id][2] > 0 && st.box[p.id][1] <= Date.now()).length;

  el.innerHTML = `<div class="stage">
    <div class="bcol">
      <div class="chips" id="pz-modes"></div>
      <div class="pbar" id="pz-bar"></div>
      <div id="pz-board"></div>
    </div>
    <div class="side">
      <div id="pz-status"></div>
      <div class="navbar" id="pz-acts"></div>
      <div class="pinfo" id="pz-info"></div>
    </div>
  </div>`;
  const board = new Board($('#pz-board', el), { orientation: 'w', coords: st.settings.coords, onMove });
  const unfit = fitBoard($('#pz-board', el), () => ['#pz-modes', '#pz-bar', '#pz-status', '#pz-acts'].map((q) => $(q, el)), 280);
  let cur = null; // {p, chess, step, failed, outcome, hint, reason}

  function modes() {
    const n = dueCount();
    $('#pz-modes', el).innerHTML = [
      ['smart', 'For you'], ['review', `Review${n ? ' (' + n + ')' : ''}`], ['theme', sel.theme ? (THEME[sel.theme] || sel.theme) + (sel.type ? ' · ' + PTYPE[sel.type] : '') : 'Themes'],
    ].map(([k, l]) => `<button type="button" class="chip" data-mode="${k}" aria-pressed="${sel.mode === k}">${esc(l)}</button>`).join('') +
      ['missed', 'defense', 'allowed'].map((t) => `<button type="button" class="chip" data-type="${t}" aria-pressed="${sel.type === t && sel.mode !== 'theme'}">${PTYPE[t]}</button>`).join('');
  }

  function bar() {
    if (!cur) return;
    const c = cur.p.c;
    const last = st.hist[st.hist.length - 1];
    const d = cur.outcome !== undefined && last && last[0] === cur.p.id ? last[3] : null;
    $('#pz-bar', el).innerHTML = `<div class="turn ${c}"></div><h2>${cur.outcome === 1 ? 'Solved!' : cur.outcome === 0 ? (cur.done ? 'Puzzle finished' : 'Incorrect') : (c === 'w' ? 'White' : 'Black') + ' to move'}</h2>
      <div class="rt" title="Puzzle rating">${ICON.puzzle.replace('width="24" height="24"', 'width="20" height="20"')}${st.rating}${d !== null ? ` <small class="${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '+' : ''}${d}</small>` : ''}</div>`;
  }

  function status(kind, title, sub) {
    const cls = kind === 'ok' ? 'ok' : kind === 'bad' ? 'bad' : '';
    const icon = kind === 'ok' ? okIcon(true) : kind === 'bad' ? okIcon(false) : '';
    $('#pz-status', el).innerHTML = `<div class="pstat ${cls}">${icon}<div><b>${title}</b>${sub ? `<span class="small">${sub}</span>` : ''}</div></div>`;
  }

  function acts() {
    const a = [];
    if (!cur) return;
    const tb = (act, icon, label) => `<button type="button" class="tb" data-a="${act}">${icon}<span>${label}</span></button>`;
    if (cur.outcome === undefined || (!cur.done && cur.wrong)) {
      if (cur.wrong) a.push(tb('retry', ICON.retry, 'Retry'));
      a.push(tb('hint', ICON.bulb, 'Hint'));
      a.push(tb('solution', ICON.eye, 'Solution'));
      a.push(cur.wrong ? `<button type="button" class="btn primary" data-a="next">Skip</button>` : `<button type="button" class="btn primary" data-a="skip" style="visibility:hidden" tabindex="-1" aria-hidden="true">Next</button>`);
    } else {
      a.push(tb('again', ICON.retry, 'Again'));
      a.push(tb('game', ICON.list, 'In game'));
      a.push(tb('analyse', ICON.scope, 'Analyse'));
      a.push(`<button type="button" class="btn primary" data-a="next">Next</button>`);
    }
    $('#pz-acts', el).innerHTML = a.join('');
  }

  function info() {
    if (!cur) return;
    const p = cur.p, g = p.game;
    const mv = Math.floor(p.ply / 2) + 1;
    const revealed = cur.outcome !== undefined;
    let h = `<p><b>${PTYPE[p.type]}</b> · from your game against <b>${esc(p.opp)}</b> (${fmtDate(p.d)}), move ${mv}.`;
    if (p.type === 'allowed') h += ' You had just made a mistake: find what your opponent could do.';
    else if (p.type === 'defense') h += ' Only one move held the position.';
    else h += ' There was a winning continuation here.';
    h += `</p>`;
    if (cur.reason && !revealed) h += `<p class="small">Picked for: <b>${esc(cur.reason)}</b></p>`;
    if (revealed) {
      const pre = new Chess(p.fen); pre.move(uciObj(p.setup));
      const played = p.played ? sanOf(pre.fen(), p.played) : null;
      if (played) h += `<p>${p.type === 'allowed' ? 'In the game your opponent played' : 'In the game you played'} ${sanHtml(played, p.c)}${p.played === p.sol[0] ? ' (found it!)' : ''}.</p>`;
      h += `<p class="tags">${p.themes.filter((t) => THEME[t] && !['oneMove', 'short', 'long', 'veryLong'].includes(t)).map((t) => `<span class="tag">${THEME[t]}</span>`).join('')} <span class="tag">Rating ${p.rating}</span></p>`;
    } else h += `<p class="small faint">Puzzle rating ${p.rating >= st.rating + 150 ? 'above' : p.rating <= st.rating - 150 ? 'below' : 'around'} your level</p>`;
    $('#pz-info', el).innerHTML = h;
  }

  const uciObj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  const checkSq = (c) => {
    if (!c.inCheck()) return null;
    for (const row of c.board()) for (const x of row) if (x && x.type === 'k' && x.color === c.turn()) return x.square;
    return null;
  };

  function next() {
    const r = pick(ctx, sel);
    if (!r) {
      cur = null;
      $('#pz-bar', el).innerHTML = '';
      status('', sel.mode === 'review' ? 'Nothing to review yet' : 'No puzzles found', sel.mode === 'review' ? 'Puzzles you miss come back here at the right moment.' : 'Choose another theme.');
      $('#pz-acts', el).innerHTML = `<button type="button" class="btn primary" data-mode="smart">Train for you</button>`;
      $('#pz-info', el).innerHTML = '';
      board.premovable(null); board.cancelPremove();
      board.set('8/8/8/8/8/8/8/8 w - - 0 1', { animate: false });
      return;
    }
    start(r.p, r.reason);
  }

  function start(p, reason) {
    const chess = new Chess(p.fen);
    cur = { p, chess, step: 0, failed: false, reason, hint: 0 };
    board.orient(p.c);
    board.clearBadges(); board.arrows([]); board.marks([]);
    board.cancelPremove();
    board.set(p.fen, { animate: false });
    board.movable(null);
    board.premovable(p.c);   // you may premove while the opponent's move comes
    bar(); status('', 'Watch the last move…', ''); acts(); info();
    setTimeout(() => {
      if (!cur || cur.p !== p) return;
      const m = chess.move(uciObj(p.setup));
      board.set(chess.fen(), { lastMove: [m.from, m.to], check: checkSq(chess) });
      (m.captured ? sfx.capture : sfx.move)();
      ready();
    }, 650);
    ctx.state.puzzle = p.id;
  }

  function ready() {
    const c = cur.chess;
    board.premovable(cur.p.c);
    board.movable(cur.p.c, (sq) => destsFrom(c, sq));
    const sub = { allowed: 'Play as your opponent: punish your own mistake', missed: 'You let this chance slip in your game', defense: 'One move keeps the position together' }[cur.p.type];
    if (cur.outcome === undefined) status('', `Find the best move for ${cur.p.c === 'w' ? 'White' : 'Black'}`, sub);
    bar(); acts();
  }

  function record(ok) {
    if (cur.outcome !== undefined) return;
    cur.outcome = ok ? 1 : 0;
    const p = cur.p;
    const exp = 1 / (1 + Math.pow(10, (p.rating - st.rating) / 400));
    const K = st.played < 30 ? 32 : 20;
    const delta = Math.round(K * ((ok ? 1 : 0) - exp)) || (ok ? 1 : -1);
    st.rating = Math.max(100, st.rating + delta);
    st.played++; if (ok) { st.solved++; st.streak++; st.best = Math.max(st.best, st.streak); } else st.streak = 0;
    st.hist.push([p.id, ok ? 1 : 0, Date.now(), delta, st.rating]);
    if (st.hist.length > 400) st.hist.splice(0, st.hist.length - 400);
    const e = st.box[p.id] || [0, 0, 0, 0, 0];
    const box = ok ? Math.min(5, e[0] + 1) : 0;
    st.box[p.id] = [box, Date.now() + INTERVAL[box], e[2] + (ok ? 0 : 1), e[3] + (ok ? 1 : 0), Date.now()];
    ctx.store.save();
  }

  function onMove(from, to, promo) {
    if (!cur || cur.busy) return;
    const p = cur.p, c = cur.chess;
    const expected = p.sol[cur.step];
    let m;
    try { m = c.move({ from, to, promotion: promo || 'q' }); } catch { return; }
    const uci = m.from + m.to + (m.promotion || '');
    const last = cur.step >= p.sol.length - 1;
    const ok = uci === expected || (last && c.isCheckmate());
    board.set(c.fen(), { lastMove: [m.from, m.to], check: checkSq(c) });
    board.arrows([]); board.marks([]);
    if (ok) {
      cur.wrong = false;
      (m.captured ? sfx.capture : c.inCheck() ? sfx.check : sfx.move)();
      board.badge(m.to, okIcon(true));
      cur.step++;
      if (cur.step >= p.sol.length) return solved();
      status('ok', 'Best move!', 'Keep going…');
      board.movable(null);
      cur.busy = true;
      setTimeout(() => {
        cur.busy = false;
        if (!cur || cur.p !== p) return;
        board.clearBadges();
        const r = c.move(uciObj(p.sol[cur.step]));
        cur.step++;
        board.set(c.fen(), { lastMove: [r.from, r.to], check: checkSq(c) });
        (r.captured ? sfx.capture : c.inCheck() ? sfx.check : sfx.move)();
        ready();
        status('ok', 'Best move!', 'What comes next?');
      }, 500);
      return;
    }
    // also wins (a slower mate)?
    const alt = (p.alts && p.alts[cur.step]) || [];
    board.badge(m.to, okIcon(false));
    if (alt.includes(uci)) {
      status('', 'Good idea, but there is a faster way', 'This move wins too; look for the quickest route.');
    } else {
      sfx.bad();
      cur.wrong = true;
      if (!cur.failed) { cur.failed = true; record(false); }
      status('bad', 'Incorrect', 'That is not the best move. Try again.');
    }
    board.premovable(null); board.cancelPremove();
    board.movable(null);
    cur.busy = true;
    setTimeout(() => {
      cur.busy = false;
      if (!cur || cur.p !== p) return;
      c.undo();
      board.clearBadges();
      const hist = c.history({ verbose: true });
      const lm = hist.length ? [hist[hist.length - 1].from, hist[hist.length - 1].to] : null;
      board.set(c.fen(), { lastMove: lm, check: checkSq(c) });
      ready();
      bar(); acts();
    }, 800);
  }

  function solved() {
    board.premovable(null); board.cancelPremove();
    board.movable(null);
    if (!cur.failed) { record(true); sfx.done(); status('ok', 'Puzzle solved!', cur.hintUsed ? '' : 'Nicely found.'); }
    else if (cur.replay) { sfx.done(); status('ok', 'Solved', 'Replays do not count towards your rating.'); }
    else { status('', 'Puzzle finished', 'It will come back later in Review.'); }
    cur.done = true;
    bar(); acts(); info(); modes();
  }

  async function showSolution() {
    if (!cur) return;
    const p = cur.p, c = cur.chess;
    if (!cur.failed) { cur.failed = true; record(false); }
    cur.done = true;
    board.premovable(null); board.cancelPremove();
    board.movable(null);
    cur.busy = true;
    while (cur && cur.p === p && cur.step < p.sol.length) {
      const m = c.move(uciObj(p.sol[cur.step]));
      cur.step++;
      board.set(c.fen(), { lastMove: [m.from, m.to], check: checkSq(c) });
      (m.captured ? sfx.capture : sfx.move)();
      await new Promise((r) => setTimeout(r, 700));
    }
    if (cur && cur.p === p) { cur.busy = false; status('', 'Solution shown', 'This puzzle will come back later in Review.'); bar(); acts(); info(); modes(); }
  }

  function hint() {
    const p = cur.p, mv = p.sol[cur.step];
    if (!mv) return;
    cur.hint++;
    if (!cur.failed) { cur.failed = true; cur.hintUsed = true; record(false); }
    if (cur.hint === 1) { board.marks([{ sq: mv.slice(0, 2), color: 'rgba(37,125,224,.5)' }]); status('', 'Hint', 'This piece has to move.'); }
    else { board.arrows([{ from: mv.slice(0, 2), to: mv.slice(2, 4), color: PAL.accent }]); status('', 'Hint', 'Play this move.'); }
    bar();
  }

  function themeSheet() {
    const m = document.getElementById('modal');
    const count = {};
    for (const p of ctx.puzzles) for (const t of SHOW_THEMES) if (hasTheme(p, t)) count[t] = (count[t] || 0) + 1;
    const typeChips = ['missed', 'defense', 'allowed'].map((t) => `<button type="button" class="chip" data-type="${t}" aria-pressed="${sel.type === t}">${PTYPE[t]} · ${ctx.puzzles.filter((p) => p.type === t).length}</button>`).join('');
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="th-h">
      <div class="sheet-h"><h2 id="th-h">Choose a theme</h2><button type="button" class="ib" id="th-x" aria-label="Close">${ICON.close}</button></div>
      <h3 class="sub">Kind of puzzle</h3><div class="chips wrap">${typeChips}</div>
      <h3 class="sub">Motif</h3>
      <div class="chips wrap">${SHOW_THEMES.filter((t) => count[t]).map((t) => `<button type="button" class="chip" data-theme="${t}" aria-pressed="${sel.theme === t}">${THEME[t]} · ${count[t]}</button>`).join('')}</div>
      <div class="row sheet-f"><button type="button" class="btn sm" data-theme="">Clear</button><button type="button" class="btn primary sm" id="th-go" style="margin-left:auto">Start</button></div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; m.replaceChildren(); };
    m.onclick = (e) => {
      if (e.target === m) return close();
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'th-x') return close();
      if (b.dataset.type) { sel.type = sel.type === b.dataset.type ? null : b.dataset.type; m.querySelectorAll('[data-type]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.type === sel.type)); }
      else if (b.dataset.theme !== undefined) {
        sel.theme = b.dataset.theme || null; if (!b.dataset.theme) sel.type = null;
        m.querySelectorAll('[data-theme],[data-type]').forEach((x) => x.setAttribute('aria-pressed', (x.dataset.theme && x.dataset.theme === sel.theme) || (x.dataset.type && x.dataset.type === sel.type)));
      } else if (b.id === 'th-go') { sel.mode = sel.theme || sel.type ? 'theme' : 'smart'; close(); modes(); next(); }
    };
    m.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.mode) {
      if (b.dataset.mode === 'theme') return themeSheet();
      sel.mode = b.dataset.mode; sel.theme = null; sel.type = null; modes(); next(); return;
    }
    if (b.dataset.type && b.closest('#pz-modes')) { sel.type = sel.type === b.dataset.type && sel.mode !== 'theme' ? null : b.dataset.type; sel.theme = null; sel.mode = 'smart'; modes(); next(); return; }
    const a = b.dataset.a;
    if (!a || !cur) return;
    if (a === 'next') next();
    else if (a === 'hint') hint();
    else if (a === 'solution') showSolution();
    else if (a === 'retry') { cur.wrong = false; ready(); }
    else if (a === 'again') { const p = cur.p; start(p, null); cur.failed = true; cur.replay = true; }
    else if (a === 'game') ctx.go('review-' + cur.p.game.id, { ply: cur.p.ply, backTo: 'puzzles' });
    else if (a === 'analyse') {
      const c = new Chess(cur.p.fen); c.move(uciObj(cur.p.setup));
      ctx.go('analysis', { fen: c.fen(), orientation: cur.p.c });
    }
  });
  const onKey = (e) => { if (e.key === 'Enter' && cur && cur.done && !e.target.closest('input,textarea,select,button')) next(); };
  document.addEventListener('keydown', onKey);

  modes();
  const want = opts.id && ctx.puzzles.find((p) => p.id === opts.id);
  const keep = ctx.state.puzzle && ctx.puzzles.find((p) => p.id === ctx.state.puzzle);
  if (want) start(want, null);
  else if (keep && !opts.theme && !(st.box[keep.id] && st.box[keep.id][4] && st.hist.length && st.hist[st.hist.length - 1][0] === keep.id)) start(keep, null); else next();
  return () => { document.removeEventListener('keydown', onKey); unfit(); board.destroy(); };
}
