// Schaaklab — app shell: loading your games, navigation, settings.
import { $, esc, ICON, setPieceSet, setSound, unlockAudio, toast, plural } from './util.js';
import { store } from './store.js';
import { engine } from './engine.js';
import { computeProfile } from './profile.js';
import { Chess, loadChess } from './chesslib.js';
import { renderInsights } from './v_insights.js';
import { renderPuzzles } from './v_puzzles.js';
import { renderGames } from './v_games.js';
import { renderReview } from './v_review.js';
import { renderAnalysis } from './v_analysis.js';
import { renderImport } from './v_import.js';
import { job, games, mergeRecords } from './importer.js';
import { initDesktop, desktopNotify, refreshBadge, mountInstallRow, appIcon, onTouchDevice } from './desktop.js';
import { DESK } from './platform.js';

const ctx = { games: [], puzzles: [], profile: null, store, engine, storage: games, view: null, cleanup: null, state: {} };
ctx.go = (...a) => go(...a);
ctx.setTitle = (...a) => setTitle(...a);
ctx.refresh = () => { ctx.profile = computeProfile(ctx.games); };
window.__schaaklab = ctx; // handy for debugging in the console

const TABS = [
  { id: 'insights', label: 'Insights', icon: ICON.chart },
  { id: 'puzzles', label: 'Puzzles', icon: ICON.puzzle },
  { id: 'games', label: 'Games', icon: ICON.list },
  { id: 'analysis', label: 'Analysis', icon: ICON.scope },
];
// old (Dutch) links keep working
const ALIAS = { inzichten: 'insights', puzzels: 'puzzles', partijen: 'games', analyse: 'analysis', importeer: 'import' };

function shell() {
  $('#back').innerHTML = ICON.back;
  $('#settings').innerHTML = ICON.gear;
  $('#tabs').innerHTML = `<a class="brand" href="#insights" aria-label="Schaaklab home"><img id="brand-ic" alt="" width="30" height="30"><span>Schaaklab</span></a>` +
    TABS.map((t) => `<button type="button" data-tab="${t.id}">${t.icon}<span>${t.label}</span></button>`).join('') +
    `<button type="button" class="side-imp" data-tab="import" title="Import games">${ICON.plus}<span>Import games</span></button>`;
  appIcon().then((url) => { if (url) $('#brand-ic').src = url; });
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });
  $('#back').addEventListener('click', () => { if (ctx.backTo) go(ctx.backTo); else history.back(); });
  $('#settings').addEventListener('click', openSettings);
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });
  // progress of an import, visible on the other screens
  const pill = document.createElement('button');
  pill.type = 'button'; pill.id = 'imp-pill'; pill.hidden = true;
  pill.addEventListener('click', () => go('import'));
  $('#app').appendChild(pill);
}

export function setTitle(title, backTo = null) {
  $('#title').textContent = title;
  ctx.backTo = backTo;
  $('#back').hidden = !backTo;
}

export function go(route, opts = {}) {
  ctx.nav = opts;
  if (location.hash !== '#' + route) location.hash = route;   // hashchange renders
  else render();
}

function render() {
  let route = (location.hash || '#insights').slice(1) || 'insights';
  const head = route.split('-')[0];
  if (ALIAS[head]) { route = ALIAS[head] + route.slice(head.length); history.replaceState(null, '', '#' + route); }
  if (route.startsWith('puzzel-')) route = 'puzzle-' + route.slice(7);
  if (ctx.cleanup) { try { ctx.cleanup(); } catch { /* */ } ctx.cleanup = null; }
  engine.stop();
  const view = $('#view');
  view.scrollTop = 0;
  // Every screen gets its own fresh root (display:contents, so no effect on layout). Click handlers and late
  // callbacks of the previous screen hang on the old, detached root and touch nothing any more.
  const v = document.createElement('div');
  v.className = 'vroot';
  view.replaceChildren(v);
  const empty = !ctx.games.length;
  const tab = route.startsWith('review') ? 'games' : route.startsWith('puzzle') ? 'puzzles' : route.split('-')[0];
  for (const b of document.querySelectorAll('#tabs button[data-tab]')) b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false');
  ctx.route = route;
  ctx.onImport = route === 'import' || (empty && route !== 'analysis');
  document.body.dataset.route = route.split('-')[0];
  const opts = ctx.nav || {}; ctx.nav = null;
  if (route === 'import') ctx.cleanup = renderImport(v, ctx, opts);
  else if (route === 'analysis') ctx.cleanup = renderAnalysis(v, ctx, opts);
  else if (empty) ctx.cleanup = renderImport(v, ctx, { ...opts, welcome: true });
  else if (route.startsWith('review-')) {
    // by game id (stays right when games are added); old links with a sequence number still work
    const key = route.slice(7);
    let idx = ctx.games.findIndex((g) => g.id === key);
    if (idx < 0 && /^\d{1,5}$/.test(key)) idx = +key;
    ctx.cleanup = renderReview(v, ctx, idx, opts);
  } else if (route === 'puzzles') ctx.cleanup = renderPuzzles(v, ctx, opts);
  else if (route.startsWith('puzzle-')) ctx.cleanup = renderPuzzles(v, ctx, { ...opts, id: route.slice(7) });
  else if (route === 'games') ctx.cleanup = renderGames(v, ctx, opts);
  else ctx.cleanup = renderInsights(v, ctx, opts);
  updatePill();
  refreshBadge();
}

// ------------------------------------------------------------------ importing (keeps running on every screen)
function updatePill() {
  const pill = $('#imp-pill');
  if (!pill) return;
  const st = job.state;
  const show = st !== 'idle' && !ctx.onImport;
  pill.hidden = !show;
  document.body.classList.toggle('has-pill', show);
  if (!show) return;
  const pct = job.posTotal ? Math.floor(Math.min(1, job.posDone / job.posTotal) * 100) : 0;
  pill.dataset.st = st;
  pill.style.setProperty('--p', (job.busy ? pct : 100) + '%');
  pill.textContent = st === 'starting' ? 'Starting Stockfish…'
    : st === 'running' ? `Analysing games · ${job.done}/${job.total} · ${pct}%`
    : st === 'done' ? `Done: ${plural(job.done, 'game')} added`
    : st === 'stopped' ? `Stopped after ${job.done} of ${job.total} games`
    : 'Import failed: tap for details';
}

function watchImport() {
  let wasBusy = job.busy, lastDone = job.done, t = null;
  job.on(() => {
    // keep the profile up to date while games come in (at most every few seconds)
    if (job.done !== lastDone) {
      lastDone = job.done;
      clearTimeout(t);
      t = setTimeout(() => ctx.refresh(), job.busy ? 4000 : 0);
    }
    if (wasBusy && !job.busy) {
      clearTimeout(t);
      ctx.refresh();
      if (!store.st.played && ctx.games.length) initRating(true);
      const msg = job.state === 'error' ? 'Importing your games failed.'
        : `${plural(job.done, 'game')} added${job.puzzles ? `, with ${plural(job.puzzles, 'new puzzle')}` : ''}.`;
      desktopNotify('Schaaklab: ' + msg);
      if (!ctx.onImport) toast(msg);
    }
    wasBusy = job.busy;
    updatePill();
  });
}

function initRating(force = false) {
  if (store.st.rating && !force) return;
  const own = ctx.games.filter((g) => g.sp === 'rapid');
  const last = (own.length ? own : ctx.games).slice(-10);
  const r = last.length ? last.reduce((s, g) => s + (g.c === 'w' ? g.we : g.be), 0) / last.length : 1200;
  store.st.rating = Math.round(r / 10) * 10;
}

// ------------------------------------------------------------------ settings
function applySettings() {
  const s = store.st.settings;
  document.documentElement.dataset.board = s.board === 'blue' ? '' : s.board;
  setPieceSet(s.pieces);
  setSound(s.sound);
}

function openSettings() {
  const s = store.st.settings;
  const boards = [['blue', '#dee6ef', '#7a98ba', 'Blue'], ['green', '#ebecd0', '#779556', 'Green'], ['brown', '#f0d9b5', '#b58863', 'Wood'], ['ice', '#e6e9ec', '#9aa6b1', 'Grey']];
  const m = $('#modal');
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="st-h">
    <div class="sheet-h"><h2 id="st-h">Settings</h2><button type="button" class="ib" id="st-x" aria-label="Close">${ICON.close}</button></div>
    <h3 class="sub">Board</h3>
    <div class="opt"><span>Colours</span><div class="swatches">${boards.map(([k, a, b, name]) => `<button type="button" class="swatch" data-board="${k}" aria-pressed="${s.board === k}" aria-label="${name}" title="${name}"><i style="background:${a}"></i><i style="background:${b}"></i><i style="background:${b}"></i><i style="background:${a}"></i></button>`).join('')}</div></div>
    <div class="opt"><span>Pieces</span><div class="seg"><button type="button" data-pieces="staunty" aria-pressed="${s.pieces === 'staunty'}">Modern</button><button type="button" data-pieces="cburnett" aria-pressed="${s.pieces === 'cburnett'}">Classic</button></div></div>
    <div class="opt"><span>Coordinates</span><button type="button" class="sw" role="switch" id="st-coords" aria-checked="${s.coords}" aria-label="Coordinates"></button></div>
    <div class="opt"><span>Sound</span><button type="button" class="sw" role="switch" id="st-sound" aria-checked="${s.sound}" aria-label="Sound"></button></div>
    <div class="opt"><span>Best-move arrow in game review</span><button type="button" class="sw" role="switch" id="st-arrows" aria-checked="${s.showArrows}" aria-label="Best-move arrow"></button></div>
    <div class="opt col"><label for="st-bias">How strongly puzzles target your weaknesses <b id="st-bias-v">${Math.round(s.bias * 100)}%</b></label>
      <input id="st-bias" type="range" min="0" max="100" value="${Math.round(s.bias * 100)}" style="--v:${Math.round(s.bias * 100)}%"></div>
    <h3 class="sub">Your data</h3>
    <div class="opt"><span>Games</span><span class="small muted grow-r">${plural(ctx.games.length, 'game')} · ${plural(ctx.puzzles.length, 'puzzle')}</span><button type="button" class="btn sm" id="st-import">${ICON.plus}Import</button></div>
    <p class="small muted note-row">${esc(games.note())}</p>
    <div class="opt"><span>Puzzle progress</span><span class="small muted grow-r">${plural(store.st.played, 'puzzle')} played · ${esc(store.sync)}</span></div>
    <div class="row wrap gap">
      <button type="button" class="btn sm" id="st-copy">${ICON.copy}Copy progress</button>
      <button type="button" class="btn sm" id="st-reset">Reset progress</button>
      ${ctx.games.length ? '<button type="button" class="btn sm danger" id="st-delg">Delete all games</button>' : ''}
    </div>
    <h3 class="sub">${DESK ? 'About' : onTouchDevice() ? 'On your phone' : 'Desktop app'}</h3>
    <div id="st-desk"></div>
    <p class="small faint credits">${DESK ? 'Stockfish 19 (GPLv3) runs on this computer via stockfish.js (its lite WebAssembly build, included in the app). Chess rules: chess.js (BSD-2). Font: Inter (OFL). App shell: Electron (MIT).'
    : 'Stockfish (GPLv3) runs locally in your browser via stockfish.js (the asm.js build of Stockfish 19 from unpkg, with Stockfish 10 from jsDelivr as a fallback). Chess rules: chess.js (BSD-2) from jsDelivr or unpkg.'} Pieces: “staunty” by sadsnake1 (CC BY-NC-SA 4.0) and “cburnett” by Colin M.L. Burnett (GPLv2+). Opening names: lichess chess-openings (CC0). Move classification and accuracy follow the formulas lichess publishes; puzzles come from your own mistakes.</p>
  </div>`;
  m.hidden = false;
  const close = () => { m.hidden = true; m.replaceChildren(); render(); };
  m.onclick = async (e) => {
    if (e.target === m) return close();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.board) { s.board = b.dataset.board; m.querySelectorAll('[data-board]').forEach((x) => x.setAttribute('aria-pressed', x === b)); }
    else if (b.dataset.pieces) { s.pieces = b.dataset.pieces; m.querySelectorAll('[data-pieces]').forEach((x) => x.setAttribute('aria-pressed', x === b)); }
    else if (b.id === 'st-coords') { s.coords = !s.coords; b.setAttribute('aria-checked', s.coords); }
    else if (b.id === 'st-sound') { s.sound = !s.sound; b.setAttribute('aria-checked', s.sound); }
    else if (b.id === 'st-arrows') { s.showArrows = !s.showArrows; b.setAttribute('aria-checked', s.showArrows); }
    else if (b.id === 'st-copy') {
      navigator.clipboard?.writeText(JSON.stringify(store.st)).then(() => toast('Progress copied'), () => toast('Copying did not work'));
      return;
    } else if (b.id === 'st-reset') {
      if (b.dataset.sure) { store.reset(); toast('Progress reset'); return close(); }
      b.dataset.sure = '1'; b.textContent = 'Sure? Tap again'; return;
    } else if (b.id === 'st-delg') {
      if (job.busy) { toast('Wait until the import has finished'); return; }
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = `Delete ${ctx.games.length} games? Tap again`; return; }
      b.disabled = true; b.textContent = 'Deleting…';
      await games.removeAll().catch(() => { /* */ });
      ctx.games = []; ctx.puzzles = []; ctx.refresh();
      toast('All games deleted');
      m.hidden = true; m.replaceChildren();
      return go('insights');
    } else if (b.id === 'st-close' || b.id === 'st-x') return close();
    else if (b.id === 'st-import') { m.hidden = true; m.replaceChildren(); return go('import'); }
    else if (b.dataset.dk) return;
    store.save(); applySettings();
  };
  mountInstallRow($('#st-desk'), toast);
  $('#st-bias').oninput = (e) => { s.bias = e.target.value / 100; e.target.style.setProperty('--v', e.target.value + '%'); $('#st-bias-v').textContent = e.target.value + '%'; store.save(); };
  m.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  $('#st-x').focus();
}

// ------------------------------------------------------------------ loading
// Without chess.js no screen can do anything: show a clear message with 'Try again'.
function chessGate() {
  return new Promise((resolve) => {
    const show = (busy) => {
      $('#view').innerHTML = `<div class="loading"><div>
        <h2>Chess rules could not be loaded</h2>
        <p class="muted">${DESK ? 'Schaaklab could not read its chess rules (chess.js). Try again; if that does not help, install Schaaklab again.'
    : 'Schaaklab loads its chess rules (chess.js) from jsDelivr or unpkg, but neither could be reached. Check your internet connection or content blocker and try again.'}</p>
        <button type="button" class="btn primary" id="retry"${busy ? ' disabled' : ''}>${busy ? 'Trying…' : 'Try again'}</button>
      </div></div>`;
      $('#retry').addEventListener('click', async () => {
        show(true);
        if (await loadChess('?r=' + Date.now())) resolve(); else show(false);
      });
    };
    show(false);
  });
}

function loadingScreen(text) {
  $('#view').innerHTML = `<div class="loading"><div>
    <img class="load-ic" id="load-ic" alt="" width="64" height="64">
    <h2>Schaaklab</h2>
    <p class="muted" id="load-l">${esc(text)}</p>
    <div class="spinner" aria-hidden="true"></div>
  </div></div>`;
  appIcon().then((url) => { const i = $('#load-ic'); if (i && url) i.src = url; });
}

async function loadGames() {
  for (;;) {
    loadingScreen('Opening your games…');
    await games.detect(10000);
    try {
      const recs = await games.loadAll((n) => { const l = $('#load-l'); if (l) l.textContent = `Loading your games… ${n}`; });
      mergeRecords(ctx, recs);
      return;
    } catch {
      const again = await new Promise((resolve) => {
        $('#view').innerHTML = `<div class="loading"><div>
          <h2>Your games could not be loaded</h2>
          <p class="muted">The connection to your account storage failed. Your games are safe; try again in a moment.</p>
          <button type="button" class="btn primary" id="retry">Try again</button>
        </div></div>`;
        $('#retry').addEventListener('click', () => resolve(true));
      });
      if (!again) return;
    }
  }
}

async function start() {
  shell();
  store.load();
  applySettings();
  if (!Chess) await chessGate();
  await loadGames();
  ctx.refresh();
  initRating();
  window.addEventListener('hashchange', render);
  if (DESK) {
    // keyboard shortcuts of the desktop app: Ctrl+1…4 for the tabs, Ctrl+I to import
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !$('#modal').hidden) return;
      const to = { 1: 'insights', 2: 'puzzles', 3: 'games', 4: 'analysis', i: 'import', I: 'import' }[e.key];
      if (to) { e.preventDefault(); go(to); }
    });
  }
  watchImport();
  render();
  engine.init();
  store.connect();
  initDesktop(ctx, job);
  // progress from another device came in: refresh the dashboard (never interrupt a running puzzle)
  store.onChange(() => { if (ctx.route === 'insights') render(); });
}

// ------------------------------------------------------------------ a new version of the page reloads it: keep what you typed
function restoreTyped(d) {
  if (!d || typeof d !== 'object') return;
  const g = d.get;
  if (g && typeof g === 'object') {
    const imp = ctx.state.imp || (ctx.state.imp = { scan: null, texts: null, files: 0, budget: 'normal', take: null });
    imp.get = {
      src: g.src === 'lichess' ? 'lichess' : 'chesscom',
      user: { chesscom: String((g.user && g.user.chesscom) || '').slice(0, 60), lichess: String((g.user && g.user.lichess) || '').slice(0, 60) },
      month: /^\d{4}-\d{2}$/.test(g.month) ? g.month : '',
      since: ['last', '1m', '3m', '12m', 'all'].includes(g.since) ? g.since : '3m',
    };
  }
  if (typeof d.route === 'string' && /^[a-z0-9-]{1,80}$/i.test(d.route) && !location.hash) history.replaceState(null, '', '#' + d.route);
}
function boot() {
  const hot = window.claude && window.claude.hot;
  try {
    hot && hot.snapshot && hot.snapshot(() => {
      const g = ctx.state.imp && ctx.state.imp.get;
      return { route: ctx.route || '', get: g ? { src: g.src, user: { ...g.user }, month: g.month, since: g.since } : null };
    });
  } catch { /* the page works without it */ }
  let started = false;
  const go1 = (d) => { if (started) return; started = true; try { restoreTyped(d); } catch { /* */ } start(); };
  if (hot && typeof hot.ready === 'function') {
    try { hot.ready(go1); } catch { go1({}); }
    setTimeout(() => go1({}), 1500);   // never wait longer for it
  } else go1((hot && hot.data) || {});
}

boot();
