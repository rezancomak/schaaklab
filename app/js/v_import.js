// 'Import games': choose or paste PGN, check it, analyse with progress. With no games yet it is the welcome screen.
import { $, esc, ICON, toast, fmtDate, num, plural, fmtMin, clsIcon, PAL, monthName } from './util.js';
import { job, scanPgn, BUDGET, games } from './importer.js';
import { workerCount, DEFAULT_ENGINE } from './enginepool.js';
import { store } from './store.js';
import { desktopNotifyPrepare } from './desktop.js';
import { DESK } from './platform.js';
import { splitPgn, parseHeaders } from './pgn.js';

const RES = { W: 'won', L: 'lost', D: 'draw' };
const OK = `<svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="${PAL.good}"/><path d="M5.6 10.4l3 3 5.8-6.2" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SUBSETS = [50, 100, 250];

// ------------------------------------------------------------------ step 1: the site's own download link
// chess.com: one PGN file per month (https://api.chess.com/pub/player/{name}/games/{yyyy}/{mm}/pgn, saved as
// ChessCom_{name}_{yyyymm}.pgn). lichess: all games since a moment (https://lichess.org/api/games/user/{name},
// saved as lichess_{name}_{date}.pgn). The page only links there: the browser downloads the file itself.
const NAME_RE = /^[A-Za-z0-9_-]{2,30}$/;
// a bare name, '@name' or a pasted profile link (chess.com/member/name, lichess.org/@/name)
export function cleanName(raw) {
  let t = String(raw || '').trim();
  const m = t.match(/chess\.com\/(?:member|players?)\/([A-Za-z0-9_-]+)/i) || t.match(/lichess\.org\/@\/([A-Za-z0-9_-]+)/i);
  if (m) t = m[1];
  return t.replace(/^@/, '');
}
const pad2 = (n) => String(n).padStart(2, '0');
const ymOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
const ymLabel = (v) => `${monthName(+v.slice(5, 7))} ${v.slice(0, 4)}`;
function monthsBack(n = 12) {
  const d = new Date(); d.setDate(1);
  const out = [];
  for (let i = 0; i < n; i++) { out.push(ymOf(d)); d.setMonth(d.getMonth() - 1); }
  return out;
}
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
// your most recent game from a site, and your name in it
function lastOn(games, host) {
  let best = null;
  for (const g of games) if (g.link && g.link.includes(host) && (!best || g.d + (g.t || '') > best.d + (best.t || ''))) best = g;
  return best;
}
const myName = (g) => (g ? (g.c === 'w' ? g.w : g.b) : '');
const SINCE = [['1m', 'Last month', 1], ['3m', 'Last 3 months', 3], ['12m', 'Last 12 months', 12], ['all', 'All games', 0]];
function sinceMs(key, last) {
  if (key === 'last' && last) return Date.UTC(+last.d.slice(0, 4), +last.d.slice(5, 7) - 1, +last.d.slice(8, 10));
  const row = SINCE.find((x) => x[0] === key);
  if (!row || !row[2]) return null;
  const d = new Date(); d.setMonth(d.getMonth() - row[2]);
  return d.getTime();
}
// what the button links to, or null while the name is not usable
function downloadLink(G, games) {
  const name = cleanName(G.user[G.src]);
  if (!NAME_RE.test(name)) return null;
  if (G.src === 'chesscom') {
    const lc = name.toLowerCase(), y = G.month.slice(0, 4), m = G.month.slice(5, 7);
    return { url: `https://api.chess.com/pub/player/${lc}/games/${y}/${m}/pgn`, file: `ChessCom_${lc}_${y}${m}.pgn` };
  }
  const since = sinceMs(G.since, lastOn(games, 'lichess.org'));
  return { url: `https://lichess.org/api/games/user/${name}?${since ? `since=${since}&` : ''}clocks=true`, file: `lichess_${name}_${todayStr()}.pgn` };
}

// ------------------------------------------------------------------ desktop app: Schaaklab downloads the games itself
// The app's main process fetches them (chess.com: the month archives in the period; lichess: everything since a
// moment) and reports progress; the texts then go through the same check as chosen files. One download at a time,
// independent of screens: a screen that opens later picks up the result.
const SITE = { chesscom: 'chess.com', lichess: 'lichess' };
const HOST = { chesscom: 'chess.com', lichess: 'lichess.org' };
const DL_ERR = {
  notfound: (o) => `${SITE[o.site]} has no player called “${o.user}”. Check the spelling.`,
  network: (o) => `${SITE[o.site]} could not be reached. Check your internet connection and try again.`,
  ratelimit: (o) => `${SITE[o.site]} is busy right now. Wait a minute and try again.`,
  http: (o, st) => `${SITE[o.site]} answered with an error${st ? ` (${st})` : ''}. Try again later.`,
};
const PERIOD = { last: 'since your last game here', '1m': 'in the last month', '3m': 'in the last 3 months', '12m': 'in the last 12 months', all: '' };
// chess.com sends whole months: keep the games played on or after the day `since` falls on (UTC)
function fromDay(text, since) {
  if (!since) return text;
  const day = new Date(since).toISOString().slice(0, 10).replace(/-/g, '.');
  return splitPgn(text).filter((c) => {
    const h = parseHeaders(c).headers;
    return (h.UTCDate || h.Date || '9999') >= day;
  }).join('\n\n');
}
export const dl = {
  state: 'idle', // idle | run | done (texts waiting for a screen) | error | empty
  o: null, p: {}, msg: '', texts: null,
  listeners: new Set(),
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit() { for (const f of this.listeners) { try { f(this); } catch { /* */ } } },
  async start(o) {
    if (this.state === 'run' || !DESK) return;
    Object.assign(this, { state: 'run', o, p: {}, msg: '', texts: null });
    this.emit();
    const off = DESK.onDownload((p) => { if (this.state === 'run') { this.p = p || {}; this.emit(); } });
    let res;
    try { res = await DESK.download({ site: o.site, user: o.user, since: o.since }); } catch { res = { error: 'network' }; }
    off();
    if (!res || res.error) {
      this.state = res && res.error === 'cancelled' ? 'idle' : 'error';
      this.msg = this.state === 'error' ? (DL_ERR[res && res.error] || DL_ERR.http)(o, res && res.status) : '';
    } else {
      const texts = (res.texts || []).map((t) => (o.site === 'chesscom' ? fromDay(t, o.since) : t)).filter((t) => t.trim());
      if (!texts.length) {
        this.state = 'empty';
        this.msg = `No ${SITE[o.site]} games found for ${o.user}${PERIOD[o.key] ? ' ' + PERIOD[o.key] : ''}.`;
      } else { this.state = 'done'; this.texts = texts; }
    }
    if (this.state === 'done' && !this.listeners.size) toast('Your games are downloaded: open Import games to analyse them.');
    this.emit();
  },
  stop() { if (this.state === 'run') DESK.cancelDownload(); },
  // the screen took the texts
  take() { const t = this.texts; this.texts = null; this.state = 'idle'; return t; },
};

// A small board with classified moves: the picture of the welcome screen.
const HERO = (() => {
  const sq = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) sq.push(`<rect x="${c * 40}" y="${r * 40}" width="40" height="40" fill="${(r + c) % 2 ? 'var(--sq-d)' : 'var(--sq-l)'}"/>`);
  const badge = (x, y, code) => `<g transform="translate(${x} ${y})">${clsIcon(code).replace('<svg class="ci"', '<svg width="30" height="30"')}</g>`;
  return `<svg class="hero-board" viewBox="0 0 240 200" role="img" aria-label="A board with moves rated from brilliant to blunder">
    <defs><clipPath id="hb"><rect width="240" height="200" rx="14"/></clipPath></defs>
    <g clip-path="url(#hb)">${sq.join('')}</g>
    <path d="M60 140 L60 60 L140 60" stroke="var(--accent)" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>
    <path d="M128 46 L148 60 L128 74 Z" fill="var(--accent)" opacity=".85"/>
    ${badge(150, 26, 'B')}${badge(186, 106, 'U')}${badge(30, 146, 'I')}${badge(96, 106, 'S')}
  </svg>`;
})();

export function renderImport(el, ctx, opts = {}) {
  const welcome = !!opts.welcome || !ctx.games.length;
  ctx.setTitle(welcome ? 'Welcome' : 'Import games', welcome ? null : 'games');
  const S = ctx.state.imp || (ctx.state.imp = { scan: null, texts: null, files: 0, budget: 'normal', take: null });
  if (!S.get) {
    const lc = lastOn(ctx.games, 'chess.com'), ll = lastOn(ctx.games, 'lichess.org');
    S.get = {
      src: ll && (!lc || ll.d > lc.d) ? 'lichess' : 'chesscom',
      user: { chesscom: myName(lc) || (ll ? '' : store.st.names[0] || ''), lichess: myName(ll) },
      month: ymOf(new Date()),
      since: ll ? 'last' : '3m',
    };
    // the desktop app has 'since your last game here' for chess.com too
    if (DESK) S.get.since = (S.get.src === 'lichess' ? ll : lc) ? 'last' : '3m';
  }
  if (!monthsBack().includes(S.get.month)) S.get.month = ymOf(new Date());

  el.innerHTML = `<div class="pad wrap imp${welcome ? ' welcome' : ''}">
    ${welcome ? `<section class="hero">
      <div class="hero-t">
        <h1>Train on the mistakes you actually make</h1>
        <p class="lead">Schaaklab analyses your own games with Stockfish, rates every move from brilliant to blunder, shows where you lose points, and turns your mistakes into puzzles.</p>
        <p class="lead2">${DESK ? 'Fill in your chess.com or lichess username: Schaaklab downloads your games and analyses them on this computer.'
    : 'Getting your games in takes two steps: download them from chess.com or lichess, then choose the file here.'}</p>
      </div>
      <div class="hero-p">${HERO}</div>
    </section>` : ''}
    <section class="card get" id="imp-get" aria-labelledby="get-h"></section>
    ${DESK ? `<section id="imp-body"></section>
    <section class="card pick" id="imp-pick" aria-labelledby="pick-h"></section>` : `<section class="card pick" id="imp-pick" aria-labelledby="pick-h"></section>
    <section id="imp-body"></section>`}
    <p class="small muted store-note" id="imp-note"></p>
  </div>`;

  const pick = () => {
    const busy = job.busy;
    $('#imp-pick', el).innerHTML = `
      ${DESK ? `<h2 class="step-h" id="pick-h">Or import a PGN file</h2>
      <p class="muted">Already have a PGN file, from chess.com, lichess or another site? Choose it here; several at once is fine.</p>`
    : `<h2 class="step-h" id="pick-h"><span class="n" aria-hidden="true">2</span>Choose the file</h2>
      <p class="muted">Pick the PGN file you downloaded; several at once is fine. Stockfish then analyses every new game in your browser and turns your mistakes into puzzles. Keep this window open while it runs.</p>`}
      <label class="drop${busy ? ' off' : ''}" id="imp-drop">
        <input type="file" id="imp-file" accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain" multiple${busy ? ' disabled' : ''}>
        <span class="dz-i" aria-hidden="true">${ICON.upload}</span>
        <b>${busy ? 'An analysis is running' : 'Choose PGN files'}</b>
        <span class="small muted">${busy ? 'You can add more files when it has finished.' : 'or drop them here'}</span>
      </label>
      <details class="paste"${busy ? ' hidden' : ''}><summary>Or paste PGN text</summary>
        <textarea id="imp-text" rows="6" spellcheck="false" placeholder="[Event &quot;Live Chess&quot;]&#10;[White &quot;…&quot;]&#10;…&#10;&#10;1. e4 e5 2. Nf3 …"></textarea>
        <button type="button" class="btn sm" id="imp-paste-go">Check games</button>
      </details>`;
  };

  const note = () => { $('#imp-note', el).textContent = games.note(); $('#imp-note', el).classList.toggle('warn', games.mode !== 'cloud'); };

  // ---------------------------------------------------------------- step 1: download your games
  // Drawn once (and when you switch site); typing only updates the link, so the field keeps its focus.
  const renderGet = () => {
    const G = S.get, isC = G.src === 'chesscom', site = isC ? 'chess.com' : 'lichess';
    const lastL = lastOn(ctx.games, 'lichess.org'), last = isC ? lastOn(ctx.games, 'chess.com') : lastL;
    if (G.since === 'last' && !lastL) G.since = '3m';
    const since = (lastL ? [['last', `Since your last game here (${fmtDate(lastL.d)})`]] : []).concat(SINCE.map(([k, l]) => [k, l]));
    $('#imp-get', el).innerHTML = `
      <h2 class="step-h" id="get-h"><span class="n" aria-hidden="true">1</span>${welcome ? 'Download your games' : 'Download new games'}</h2>
      <p class="muted">Fill in your username and your browser downloads your games as a PGN file, straight from ${site}.</p>
      <div class="seg get-src" role="radiogroup" aria-label="Where you play">
        <button type="button" role="radio" data-src="chesscom" aria-checked="${isC}" aria-pressed="${isC}">chess.com</button>
        <button type="button" role="radio" data-src="lichess" aria-checked="${!isC}" aria-pressed="${!isC}">lichess</button>
      </div>
      <div class="get-f">
        <label class="fld"><span>Your ${site} username</span>
          <input id="get-user" type="text" value="${esc(G.user[G.src] || '')}" placeholder="username" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="get-err"></label>
        ${isC ? `<label class="fld"><span>Month</span><select id="get-month">${monthsBack().map((v) => `<option value="${v}"${v === G.month ? ' selected' : ''}>${ymLabel(v)}</option>`).join('')}</select></label>`
    : `<label class="fld"><span>Games</span><select id="get-since">${since.map(([k, l]) => `<option value="${k}"${k === G.since ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`}
      </div>
      <p class="small warn" id="get-err" hidden>A username has only letters, digits, - and _.</p>
      <div class="row wrap gap get-a">
        <a class="btn primary" id="get-go" target="_blank" rel="noopener"></a>
        <button type="button" class="btn sm ghost" id="get-copy">${ICON.copy}Copy link</button>
      </div>
      <p class="small get-next" id="get-next" role="status"${S.opened ? '' : ' hidden'}>When the download has finished, choose the file in step 2 below.</p>
      <p class="small muted get-u" id="get-u"></p>
      <ul class="small muted get-tips">
        ${isC ? '<li>chess.com gives one file per month: download each month you want. Games that are already in Schaaklab are skipped.</li>'
    : '<li>lichess sends about 25 games a second, so a long history takes a little while.</li>'}
        <li>The file goes to your Downloads folder; on an iPhone or iPad to the Files app, under Downloads.</li>
        ${last ? `<li>Your latest ${site} game in Schaaklab is from ${fmtDate(last.d)}.</li>` : ''}
      </ul>`;
    syncGet();
  };
  // Desktop app: the same fields, and Schaaklab downloads the games itself.
  const renderGetDesk = () => {
    const G = S.get, isC = G.src === 'chesscom', site = SITE[G.src];
    const last = lastOn(ctx.games, HOST[G.src]);
    if (G.since === 'last' && !last) G.since = '3m';
    const since = (last ? [['last', `New games since your last one here (${fmtDate(last.d)})`]] : []).concat(SINCE.map(([k, l]) => [k, l]));
    const run = dl.state === 'run', dis = run ? ' disabled' : '';
    $('#imp-get', el).innerHTML = `
      <h2 class="step-h" id="get-h">${welcome ? 'Get your games' : 'Get new games'}</h2>
      <p class="muted">Fill in your username and Schaaklab downloads your games from ${site} itself.</p>
      <div class="seg get-src" role="radiogroup" aria-label="Where you play">
        <button type="button" role="radio" data-src="chesscom" aria-checked="${isC}" aria-pressed="${isC}"${dis}>chess.com</button>
        <button type="button" role="radio" data-src="lichess" aria-checked="${!isC}" aria-pressed="${!isC}"${dis}>lichess</button>
      </div>
      <div class="get-f">
        <label class="fld"><span>Your ${site} username</span>
          <input id="get-user" type="text" value="${esc(G.user[G.src] || '')}" placeholder="username" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-describedby="get-err"${dis}></label>
        <label class="fld"><span>Games</span><select id="get-since"${dis}>${since.map(([k, l]) => `<option value="${k}"${k === G.since ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      </div>
      <p class="small warn" id="get-err" hidden></p>
      <div class="row wrap gap get-a">
        ${run ? '<button type="button" class="btn" id="get-stop">Stop</button>'
    : `<button type="button" class="btn primary" id="get-dl"${job.busy ? ' disabled' : ''}>${ICON.download}<span>Get my games</span></button>`}
      </div>
      <div class="get-st" id="get-st" role="status" aria-live="polite"></div>
      <ul class="small muted get-tips">
        ${isC ? '<li>chess.com keeps your games per month; Schaaklab fetches each month of the period.</li>'
    : '<li>lichess sends about 25 games a second, so a long history takes a little while.</li>'}
        <li>Games that are already in Schaaklab are skipped, so you can do this again whenever you have played more.</li>
        ${last ? `<li>Your latest ${site} game in Schaaklab is from ${fmtDate(last.d)}.</li>` : ''}
      </ul>`;
    syncGetDesk();
  };
  const syncGetDesk = () => {
    const G = S.get, st = $('#get-st', el);
    if (!st) return;
    const err = $('#get-err', el);
    const typed = (G.user[G.src] || '').trim();
    if (typed && !NAME_RE.test(cleanName(typed))) { err.textContent = 'A username has only letters, digits, - and _.'; err.hidden = false; }
    else if (err.dataset.why !== 'empty' || typed) { err.hidden = true; err.dataset.why = ''; }
    if (dl.state === 'run') {
      const p = dl.p || {}, o = dl.o;
      let txt, pct = null;
      if (p.phase === 'wait') txt = `${SITE[o.site]} asked Schaaklab to slow down; continuing in ${p.seconds} seconds…`;
      else if (o.site === 'chesscom') {
        if (!p.n) txt = `Looking up ${o.user} on chess.com…`;
        else { pct = (p.i + (p.part || 0)) / p.n; txt = `Downloading ${ymLabel(p.y + '-' + p.m)} · month ${p.i + 1} of ${p.n}${p.games ? ` · ${plural(p.games, 'game')} so far` : ''}`; }
      } else txt = p.games ? `Downloading from lichess · ${plural(p.games, 'game')} so far` : `Asking lichess for the games of ${o.user}…`;
      st.innerHTML = `<div class="bar-l${pct === null ? ' ind' : ''}" role="progressbar" aria-label="Download"${pct === null ? '' : ` aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct * 100)}"`}><i${pct === null ? '' : ` style="width:${(pct * 100).toFixed(1)}%"`}></i></div><p class="small">${esc(txt)}</p>`;
    } else if (dl.state === 'error' || dl.state === 'empty') st.innerHTML = `<p class="small ${dl.state === 'error' ? 'warn' : 'muted'}">${esc(dl.msg)}</p>`;
    else st.innerHTML = '';
  };
  const startDl = () => {
    const G = S.get, name = cleanName(G.user[G.src]);
    const err = $('#get-err', el);
    if (!NAME_RE.test(name)) {
      err.textContent = name ? 'A username has only letters, digits, - and _.' : `Fill in your ${SITE[G.src]} username first.`;
      err.hidden = false; err.dataset.why = name ? '' : 'empty';
      $('#get-user', el).focus();
      return;
    }
    if (job.busy) { toast('Wait until the analysis has finished'); return; }
    S.scan = null; S.texts = null;
    body();
    dl.start({ site: G.src, user: name, key: G.since, since: sinceMs(G.since, lastOn(ctx.games, HOST[G.src])) });
  };
  // a finished download: check the games like chosen files
  const takeDl = () => {
    if (dl.state !== 'done') return;
    const o = dl.o, texts = dl.take();
    scan(texts, texts.length, { names: [o.user], from: SITE[o.site] });
  };

  const SINCE_BTN = { last: 'Download new games', '1m': 'Download last month', '3m': 'Download last 3 months', '12m': 'Download last 12 months', all: 'Download all games' };
  const syncGet = () => {
    const G = S.get, a = $('#get-go', el);
    if (!a) return;
    const isC = G.src === 'chesscom';
    const link = downloadLink(G, ctx.games);
    a.innerHTML = `${ICON.download}<span>${isC ? `Download ${ymLabel(G.month)}` : SINCE_BTN[G.since] || 'Download games'}</span>`;
    if (link) { a.href = link.url; a.removeAttribute('aria-disabled'); } else { a.removeAttribute('href'); a.setAttribute('aria-disabled', 'true'); }
    $('#get-copy', el).disabled = !link;
    $('#get-err', el).hidden = !(G.user[G.src] || '').trim() || !!link;
    $('#get-u', el).innerHTML = link
      ? `Opens <span class="u">${esc(link.url.replace(/^https:\/\//, ''))}</span>; your browser saves it as ${isC ? '' : 'a file like '}<b class="u">${esc(link.file)}</b>.`
      : `Fill in your ${isC ? 'chess.com' : 'lichess'} username to get the download link.`;
  };

  const body = () => {
    const box = $('#imp-body', el);
    if (job.state !== 'idle') { if (!updateRun()) { box.innerHTML = progressHtml(); updateRun(); } return; }
    const sc = S.scan;
    if (!sc) { box.innerHTML = ''; return; }
    if (sc.ask) {
      box.innerHTML = `<div class="card sec imp-sum">
        <h2>Which player are you?</h2>
        <p class="muted">${plural(sc.total, 'game')} found. Choose your own name so Schaaklab knows which side to analyse for you.</p>
        <div class="chips wrap">${sc.ask.map((a) => `<button type="button" class="chip" data-me="${esc(a.name)}">${esc(a.label)} <span class="faint">${a.n}</span></button>`).join('')}</div>
      </div>`;
      return;
    }
    const all = sc.fresh.length;
    const take = S.take && S.take < all ? S.take : all;
    const items = sc.fresh.slice(all - take);
    const b = BUDGET[S.budget];
    const nw = workerCount();
    const pos = items.reduce((s, it) => s + it.game.moves.length + 1, 0);
    const est = (pos * b.secPerPos + take * 1.2 * b.secPerPuzzle) / nw;
    const first = take ? items[0].when.slice(0, 10) : '', last = take ? items[take - 1].when.slice(0, 10) : '';
    const other = [];
    if (sc.dup) other.push(`${plural(sc.dup, 'game is', 'games are')} already in Schaaklab`);
    if (sc.notMine) other.push(`${plural(sc.notMine, 'game does', 'games do')} not include you`);
    if (sc.skipped) other.push(`${plural(sc.skipped, 'game was', 'games were')} skipped (variant, custom start position, unfinished or no moves)`);
    if (sc.errors) other.push(`${plural(sc.errors, 'game', 'games')} could not be read`);
    const subsets = SUBSETS.filter((n) => n < all);
    box.innerHTML = `<div class="card sec imp-sum">
      <h2>${all ? `${plural(all, 'new game')} found` : 'No new games'}</h2>
      <p class="muted">${sc.total ? `${sc.from ? `Downloaded ${plural(sc.total, 'game')} from ${esc(sc.from)}` : `${sc.files > 1 ? 'These files contain' : 'This file contains'} ${plural(sc.total, 'game')}`}${sc.auto || sc.me ? `, playing as <b>${esc(sc.me || sc.auto)}</b>` : ''}.` : sc.from ? `No games were found on ${esc(sc.from)}.` : 'No games were found. Is it a PGN file?'}
        ${sc.auto ? '<button type="button" class="link" id="imp-notme">Not you?</button>' : ''}</p>
      ${other.length ? `<ul class="small muted imp-other">${other.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
      ${sc.suggest ? `<p class="small">Most of the other games were played by <b>${esc(sc.suggest.label)}</b>. <button type="button" class="link" data-me="${esc(sc.suggest.name)}">That's me too</button></p>` : ''}
      ${all ? `
        ${subsets.length ? `<div class="opt-row"><span class="opt-l">Games</span><div class="seg" role="radiogroup" aria-label="Which games">
          ${subsets.map((n) => `<button type="button" role="radio" data-take="${n}" aria-checked="${take === n}" aria-pressed="${take === n}">Latest ${n}</button>`).join('')}
          <button type="button" role="radio" data-take="0" aria-checked="${take === all}" aria-pressed="${take === all}">All ${all}</button></div></div>` : ''}
        <div class="opt-row"><span class="opt-l">Analysis</span><div class="seg" role="radiogroup" aria-label="Analysis depth">
          <button type="button" role="radio" data-budget="normal" aria-checked="${S.budget === 'normal'}" aria-pressed="${S.budget === 'normal'}">Normal</button>
          <button type="button" role="radio" data-budget="fast" aria-checked="${S.budget === 'fast'}" aria-pressed="${S.budget === 'fast'}">Fast</button></div></div>
        <p class="small muted">${take < all ? `The ${take} most recent games, played` : 'Played'} ${first !== last ? `between ${fmtDate(first)} and ${fmtDate(last)}` : `on ${fmtDate(first)}`}.
          ${S.budget === 'normal' ? 'Normal matches the analysis of your other games best.' : 'Fast takes about half the time, with a slightly shallower analysis.'}
          Takes ${fmtMin(est)} here (${plural(nw, 'engine')} in parallel).</p>
        <button type="button" class="btn primary" id="imp-start">Analyse ${plural(take, 'game')}</button>` : ''}
    </div>`;
  };

  const progressHtml = () => {
    const st = job.state;
    const where = job.saved && job.saved.disk ? 'They are saved on this computer.'
      : job.saved && job.saved.cloud && !job.saved.local ? 'They are saved in your account.'
      : job.saved && job.saved.local ? 'They are saved in this browser.' : '';
    if (st === 'starting' || st === 'running') {
      return `<div class="card sec imp-run" data-st="${st}">
        <h2>${st === 'starting' ? 'Starting Stockfish…' : `Analysing with ${esc(job.engineName)}`}</h2>
        <div class="bar-l" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="imp-bar"><i></i></div>
        <p id="imp-stat" aria-live="polite"></p>
        <p class="small muted" id="imp-cur"></p>
        <ul class="imp-done" id="imp-recent"></ul>
        <p class="small faint">You can keep using Schaaklab meanwhile, but keep this window open. Every game is saved as soon as it is done; if you stop, ${DESK ? 'get your games again later' : 'choose the same file again later'} and the finished games are skipped.</p>
        <button type="button" class="btn sm" id="imp-stop">Stop</button>
      </div>`;
    }
    if (st === 'error' && job.error === 'sf19') {
      return `<div class="card sec imp-run"><h2>Stockfish 19 could not be loaded</h2>
        <p class="muted">Schaaklab loads Stockfish 19 from unpkg, which could not be reached. Try again, or analyse with Stockfish 10 (from jsDelivr). Stockfish 10 judges differently, so the accuracy of those games compares less well with your other games.</p>
        <div class="row wrap gap"><button type="button" class="btn primary sm" id="imp-retry">Try again</button><button type="button" class="btn sm" id="imp-sf10">Analyse with Stockfish 10</button></div></div>`;
    }
    if (st === 'error') {
      return `<div class="card sec imp-run"><h2>The analysis failed</h2><p class="muted">${esc(job.error || 'Unknown error')}</p>
        ${job.done ? `<p class="small muted">${plural(job.done, 'game was', 'games were')} added before that.</p>` : ''}
        <button type="button" class="btn sm" id="imp-again">Back</button></div>`;
    }
    const secs = job.tEnd && job.t0 ? Math.max(1, Math.round((job.tEnd - job.t0) / 1000)) : null;
    const took = secs === null ? '' : secs < 60 ? plural(secs, 'second') : plural(Math.round(secs / 60), 'minute');
    const what = !job.done ? 'No games were added.'
      : `${plural(job.done, 'game')} added${st === 'stopped' ? ` of ${job.total}` : ''}${took && st === 'done' ? ` in ${took}` : ''}. `
        + (job.puzzles ? `Your mistakes in them became <b>${plural(job.puzzles, 'new puzzle')}</b>.` : 'No new puzzles came out of them.');
    return `<div class="card sec imp-run done">
      <h2>${st === 'done' ? 'Done' : 'Stopped'}</h2>
      <p>${what} ${job.done ? where : ''}</p>
      ${job.failed ? `<p class="small muted">${plural(job.failed, 'game', 'games')} could not be analysed.</p>` : ''}
      ${job.saved && job.saved.none ? `<p class="small warn">${plural(job.saved.none, 'game', 'games')} could not be saved${DESK ? ' on this computer' : ": this browser's storage is full"}.</p>` : ''}
      ${st === 'stopped' ? `<p class="small muted">${DESK ? 'Get your games again (or choose the same file) to continue with the rest.' : 'Choose the same file again to continue with the rest.'}</p>` : ''}
      <div class="row wrap gap">
        <button type="button" class="btn primary sm" data-go="insights">View insights</button>
        ${job.puzzles ? '<button type="button" class="btn sm" data-go="puzzles">Play puzzles</button>' : ''}
        <button type="button" class="btn sm" data-go="games">Go to games</button>
        <button type="button" class="btn sm ghost" id="imp-again">Import more</button>
      </div></div>`;
  };

  const updateRun = () => {
    const card = $('.imp-run[data-st]', el);
    if (!card || card.dataset.st !== job.state) return false;
    const pctDone = job.posTotal ? Math.min(100, job.posDone / job.posTotal * 100) : 0;
    const bar = $('#imp-bar', el);
    bar.firstElementChild.style.width = pctDone + '%';
    bar.setAttribute('aria-valuenow', String(Math.round(pctDone)));
    $('#imp-stat', el).innerHTML = `<b>${job.done}</b> of ${job.total} games done · <b>${job.puzzles}</b> new puzzles${job.state === 'running' ? ` · ${fmtMin(job.eta())} left` : ''}`;
    const cur = [...job.current];
    $('#imp-cur', el).textContent = cur.length ? 'Now: ' + cur.map((it) => `vs ${it.opp || '?'} (${fmtDate(it.when.slice(0, 10))})`).join(', ') : '';
    $('#imp-recent', el).innerHTML = job.finished.slice(-5).reverse().map((r) => `<li>${OK}<span>vs ${esc(r.opp || '?')} · ${fmtDate(r.d)} · ${RES[r.o] || ''} · accuracy ${num(r.acc)}${r.p ? ` · ${plural(r.p, 'puzzle')}` : ''}</span></li>`).join('');
    return true;
  };

  const all = () => { pick(); body(); note(); };
  // on a phone the result appears below the file picker: bring it into view
  const reveal = () => {
    const box = $('#imp-body', el);
    if (box && box.firstElementChild) box.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  async function scan(texts, files, from = null) {
    S.texts = texts; S.files = files; S.from = from;
    S.opened = false;
    const nx = $('#get-next', el);
    if (nx) nx.hidden = true;
    $('#imp-body', el).innerHTML = '<div class="card sec"><p class="muted">Checking games…</p></div>';
    reveal();
    try {
      const sc = await scanPgn(texts, ctx, from ? from.names : []);
      sc.files = files;
      sc.from = from ? from.from : null;
      S.scan = sc;
      S.take = sc.fresh.length > 150 ? 100 : null;
    } catch {
      S.scan = null;
      toast('This file could not be read');
    }
    if (job.state !== 'idle' && !job.busy) job.reset();
    all();
    reveal();
  }

  el.addEventListener('input', (e) => {
    if (e.target.id === 'get-user') { S.get.user[S.get.src] = e.target.value; if (DESK) syncGetDesk(); else syncGet(); }
  });
  el.addEventListener('keydown', (e) => {
    if (e.target.id !== 'get-user' || e.key !== 'Enter') return;
    e.preventDefault();
    if (DESK) { startDl(); return; }
    const a = $('#get-go', el);
    if (a && a.getAttribute('href')) a.click();
  });
  el.addEventListener('change', async (e) => {
    if (e.target.id === 'get-month') { S.get.month = e.target.value; syncGet(); return; }
    if (e.target.id === 'get-since') { S.get.since = e.target.value; if (!DESK) syncGet(); return; }
    if (e.target.id !== 'imp-file' || !e.target.files.length) return;
    const files = [...e.target.files];
    const texts = await Promise.all(files.map((f) => f.text()));
    e.target.value = '';
    scan(texts, files.length);
  });
  el.addEventListener('dragover', (e) => { const d = e.target.closest('#imp-drop'); if (!job.busy && d) { e.preventDefault(); d.classList.add('over'); } });
  el.addEventListener('dragleave', (e) => { const d = e.target.closest('#imp-drop'); if (d) d.classList.remove('over'); });
  el.addEventListener('drop', async (e) => {
    const d = e.target.closest('#imp-drop');
    if (!d || job.busy) return;
    e.preventDefault();
    d.classList.remove('over');
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    scan(await Promise.all(files.map((f) => f.text())), files.length);
  });
  el.addEventListener('click', async (e) => {
    const go = e.target.closest('#get-go');
    if (go) {
      if (!go.getAttribute('href')) { e.preventDefault(); return; }
      S.opened = true;
      $('#get-next', el).hidden = false;
      return;
    }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.src) {
      if (b.dataset.src === S.get.src) return;
      S.get.src = b.dataset.src;
      if (dl.state === 'error' || dl.state === 'empty') dl.state = 'idle';
      drawGet();
      $(`[data-src="${S.get.src}"]`, el).focus();
    } else if (b.id === 'get-dl') {
      startDl();
    } else if (b.id === 'get-stop') {
      dl.stop();
    } else if (b.id === 'get-copy') {
      const link = downloadLink(S.get, ctx.games);
      if (link) navigator.clipboard?.writeText(link.url).then(() => toast('Link copied'), () => toast('Copying did not work'));
    } else if (b.id === 'imp-paste-go') {
      const t = $('#imp-text', el).value;
      if (!t.trim()) { toast('Paste the PGN text first'); return; }
      scan([t], 1);
    } else if (b.dataset.me) {
      store.addName(b.dataset.me);
      if (S.texts) scan(S.texts, S.files, S.from);
    } else if (b.id === 'imp-notme') {
      S.scan = { ...S.scan, ask: S.scan.candidates || [] };
      body();
    } else if (b.dataset.take !== undefined) {
      S.take = +b.dataset.take || null; body();
    } else if (b.dataset.budget) {
      S.budget = b.dataset.budget; body();
    } else if (b.id === 'imp-start' || b.id === 'imp-retry' || b.id === 'imp-sf10') {
      let items;
      if (b.id === 'imp-start') {
        const fresh = S.scan.fresh, take = S.take && S.take < fresh.length ? S.take : fresh.length;
        items = fresh.slice(fresh.length - take);
      } else items = job.items;
      if (!items || !items.length) return;
      desktopNotifyPrepare();
      S.scan = null;
      job.start(ctx, items, { budgetKey: S.budget, engineKind: b.id === 'imp-sf10' ? 'sf10' : DEFAULT_ENGINE });
    } else if (b.id === 'imp-stop') {
      job.stop();
    } else if (b.id === 'imp-again') {
      job.reset(); S.scan = null; all();
    } else if (b.dataset.go) {
      job.reset(); ctx.go(b.dataset.go);
    }
  });

  const drawGet = () => (DESK ? renderGetDesk() : renderGet());
  let wasBusy = job.busy;
  const off = job.on(() => {
    body();
    if (wasBusy !== job.busy) { wasBusy = job.busy; pick(); if (DESK) drawGet(); }
  });
  let dlWas = dl.state;
  const offDl = dl.on(() => {
    const focused = document.activeElement && document.activeElement.id;
    if ((dl.state === 'run') !== (dlWas === 'run')) {
      drawGet();   // fields off while it runs; the button becomes Stop
      if (dl.state !== 'run' && focused === 'get-stop') { const g = $('#get-dl', el); if (g) g.focus(); }
      else if (dl.state === 'run') { const s2 = $('#get-stop', el); if (s2) s2.focus(); }
    } else syncGetDesk();
    dlWas = dl.state;
    takeDl();
  });
  drawGet();
  all();
  if (DESK) takeDl();
  return () => { off(); offDl(); };
}
