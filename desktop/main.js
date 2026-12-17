// Schaaklab for Windows: an Electron window around the same app as the claude.ai artifact (../app, copied to web/
// by scripts/build-web.mjs). This process serves those files under app://schaaklab, keeps every game as a file in
// the user's own folder (%APPDATA%\Schaaklab\games), and downloads games from chess.com and lichess for the page:
// the page itself cannot reach other sites (its Content-Security-Policy only allows its own files).
'use strict';
const { app, BrowserWindow, protocol, net, ipcMain, shell, session, Notification, nativeTheme, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const SCHEME = 'app';
const HOST = 'schaaklab';
const ORIGIN = `${SCHEME}://${HOST}`;
const WEB = path.join(__dirname, 'web');
const AUMID = 'app.schaaklab.desktop';
const ICON = path.join(__dirname, 'build', 'icon.png');

// Test runs (SCHAAKLAB_TEST=1) may use their own data folder and a local stand-in for the two sites.
const TEST = process.env.SCHAAKLAB_TEST === '1';
const local = (u) => { try { return ['127.0.0.1', 'localhost'].includes(new URL(u).hostname) ? u.replace(/\/+$/, '') : null; } catch { return null; } };
const API = {
  chesscom: (TEST && local(process.env.SCHAAKLAB_CHESSCOM_API || '')) || 'https://api.chess.com',
  lichess: (TEST && local(process.env.SCHAAKLAB_LICHESS_API || '')) || 'https://lichess.org',
};
// New versions are the releases of the GitHub repository named in package.json (see "updates" below).
const UPDATE_REPO = (() => {
  try { const r = String(require('./package.json').updateRepo || ''); return /^[\w.-]+\/[\w.-]+$/.test(r) ? r : null; } catch { return null; }
})();
const GITHUB = {
  api: (TEST && local(process.env.SCHAAKLAB_GITHUB || '')) || 'https://api.github.com',
  web: (TEST && local(process.env.SCHAAKLAB_GITHUB || '')) || 'https://github.com',
};
if (TEST && process.env.SCHAAKLAB_USERDATA) app.setPath('userData', path.resolve(process.env.SCHAAKLAB_USERDATA));

// No spell checking (the app has no text to check): without this Chromium downloads dictionaries from Google.
app.on('session-created', (ses) => {
  try { ses.setSpellCheckerEnabled(false); } catch { /* */ }
  try { if (process.platform !== 'darwin') ses.setSpellCheckerLanguages([]); } catch { /* */ }
});

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true },
}]);

// ------------------------------------------------------------------ the page's files
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
// Only the app's own files; WebAssembly for Stockfish; inline styles because the app sets style attributes.
const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'", "media-src 'self' data: blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
].join('; ');

async function serve(req) {
  let u;
  try { u = new URL(req.url); } catch { return new Response('Bad request', { status: 400 }); }
  if (u.host !== HOST) return new Response('Not found', { status: 404 });
  let rel;
  try { rel = decodeURIComponent(u.pathname); } catch { return new Response('Bad request', { status: 400 }); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(WEB, rel));
  if (!file.startsWith(WEB + path.sep)) return new Response('Forbidden', { status: 403 });
  try {
    const body = await fsp.readFile(file);
    const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (rel.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
    return new Response(body, { status: 200, headers });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// Calls must come from the app's own page.
const fromApp = (e) => {
  try { return !!e.senderFrame && e.senderFrame.url.startsWith(ORIGIN + '/'); } catch { return false; }
};

// ------------------------------------------------------------------ games as files
const gamesDir = () => path.join(app.getPath('userData'), 'games');
const fileOf = (id) => {
  const s = String(id);
  return (/^[A-Za-z0-9_-]{1,100}$/.test(s) ? s : crypto.createHash('sha1').update(s).digest('hex')) + '.json';
};

ipcMain.handle('games:list', async (e) => {
  if (!fromApp(e)) return [];
  let names;
  try { names = (await fsp.readdir(gamesDir())).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out = [];
  for (let i = 0; i < names.length; i += 64) {
    const part = await Promise.all(names.slice(i, i + 64).map((n) => fsp.readFile(path.join(gamesDir(), n), 'utf8').catch(() => null)));
    for (const t of part) if (t) out.push(t);
  }
  return out;
});

ipcMain.handle('games:save', async (e, id, json) => {
  if (!fromApp(e)) throw new Error('not allowed');
  if (typeof json !== 'string' || !json.startsWith('{') || json.length > 8e6) throw new Error('not a game');
  await fsp.mkdir(gamesDir(), { recursive: true });
  const file = path.join(gamesDir(), fileOf(id));
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, json, 'utf8');   // a full disk throws ENOSPC, which the page reports
  await fsp.rename(tmp, file);
  return true;
});

ipcMain.handle('games:clear', async (e) => {
  if (!fromApp(e)) return false;
  let names;
  try { names = await fsp.readdir(gamesDir()); } catch { return true; }
  await Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => fsp.rm(path.join(gamesDir(), n), { force: true })));
  return true;
});

// ------------------------------------------------------------------ downloading games
// chess.com: GET /pub/player/{name}/games/archives lists the months with games, then each month's PGN from
// /pub/player/{name}/games/{yyyy}/{mm}/pgn. lichess: GET /api/games/user/{name}?since=…&clocks=true streams PGN.
// No account or key is needed; the User-Agent names the app (chess.com asks clients to send one).
const UA = `Schaaklab/${app.getVersion()} (desktop app)`;
const fail = (code, status) => Object.assign(new Error(code), { code, status });
const countGames = (t) => (t.match(/^\[Event /gm) || []).length;
const pause = (ms, signal) => new Promise((res, rej) => {
  if (signal.aborted) return rej(fail('cancelled'));
  const t = setTimeout(res, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); rej(fail('cancelled')); }, { once: true });
});

// o: { accept, signal, send, site }. A 429 is retried three times: after Retry-After when the site sends one
// (up to two minutes), else after a full minute for lichess (its documented rule) and a few seconds for chess.com.
async function get(url, o, tries = 0) {
  const { accept, signal, send, site } = o;
  let r;
  try {
    r = await net.fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal });
  } catch (err) {
    if (signal.aborted) throw fail('cancelled');
    throw fail('network');
  }
  if (r.status === 429 && tries < 3) {
    const after = Number(r.headers.get('retry-after'));
    const wait = after >= 1 && after <= 120 ? Math.ceil(after) : site === 'lichess' ? 61 : 4 * (tries + 1);
    for (let s = wait; s > 0; s--) { send({ phase: 'wait', seconds: s }); await pause(1000, signal); }
    return get(url, o, tries + 1);
  }
  if (r.status === 404 || r.status === 410) throw fail('notfound');
  if (r.status === 429) throw fail('ratelimit');
  if (!r.ok) throw fail('http', r.status);
  return r;
}

async function chesscom(user, since, signal, send) {
  const base = `${API.chesscom}/pub/player/${user.toLowerCase()}/games`;
  send({ phase: 'list' });
  const r = await get(`${base}/archives`, { accept: 'application/json', signal, send, site: 'chesscom' });
  let list;
  try { list = (await r.json()).archives; } catch { throw fail('http', r.status); }
  const months = new Set();
  for (const u of Array.isArray(list) ? list : []) {
    const m = /\/(\d{4})\/(\d{2})\/?$/.exec(String(u));
    if (m) months.add(`${m[1]}-${m[2]}`);
  }
  // The URLs are built here from the name and the month, never taken over from the answer.
  const from = since ? new Date(since).toISOString().slice(0, 7) : '';
  const want = [...months].sort().filter((ym) => ym >= from);
  const texts = [];
  let games = 0;
  for (let i = 0; i < want.length; i++) {
    const [y, m] = want[i].split('-');
    send({ phase: 'month', i, n: want.length, y, m, games });
    const t = await (await get(`${base}/${y}/${m}/pgn`, { accept: 'application/x-chess-pgn', signal, send, site: 'chesscom' })).text();
    games += countGames(t);
    if (t.trim()) texts.push(t);
  }
  return { texts, games, months: want.length };
}

async function lichess(user, since, signal, send) {
  const q = new URLSearchParams({ clocks: 'true', opening: 'false' });
  if (since) q.set('since', String(since));
  send({ phase: 'games', games: 0 });
  const r = await get(`${API.lichess}/api/games/user/${encodeURIComponent(user)}?${q}`, { accept: 'application/x-chess-pgn', signal, send, site: 'lichess' });
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let text = '', counted = 0, games = 0, shown = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      const nl = text.lastIndexOf('\n');
      if (nl >= counted) { games += countGames(text.slice(counted, nl + 1)); counted = nl + 1; }
      if (Date.now() - shown > 250) { shown = Date.now(); send({ phase: 'games', games }); }
    }
  } catch {
    throw fail(signal.aborted ? 'cancelled' : 'network');
  }
  text += dec.decode();
  return { texts: text.trim() ? [text] : [], games: countGames(text) };
}

let current = null; // the running download's AbortController
ipcMain.handle('dl:start', async (e, o) => {
  if (!fromApp(e)) return { error: 'http' };
  const site = o && (o.site === 'chesscom' || o.site === 'lichess') ? o.site : null;
  const user = o && typeof o.user === 'string' ? o.user : '';
  if (!site || !/^[A-Za-z0-9_-]{2,30}$/.test(user)) return { error: 'notfound' };
  const since = o && Number.isFinite(o.since) && o.since > 1356998400070 && o.since < Date.now() + 864e5 ? Math.floor(o.since) : null;
  if (current) current.abort();
  const ac = new AbortController();
  current = ac;
  const send = (p) => { if (!e.sender.isDestroyed()) e.sender.send('dl:progress', p); };
  try {
    return site === 'chesscom' ? await chesscom(user, since, ac.signal, send) : await lichess(user, since, ac.signal, send);
  } catch (err) {
    if (ac.signal.aborted) return { error: 'cancelled' };
    return { error: err && err.code ? err.code : 'network', status: err && err.status };
  } finally {
    if (current === ac) current = null;
  }
});
ipcMain.on('dl:cancel', (e) => { if (fromApp(e) && current) current.abort(); });

// ------------------------------------------------------------------ updates
// A new version is a GitHub release of UPDATE_REPO, tagged v1.2.3, with the setup Schaaklab-Setup-1.2.3.exe
// as its file. The page asks for the newest release when the app starts (and from Settings). Only when the user
// clicks Update is the setup downloaded; it must have exactly the size and SHA-256 that GitHub reports for that
// file (or that the release notes give). Then the setup runs silently with /UPDATE: it waits until this app has
// closed, installs over it (games and progress stay in %APPDATA%\Schaaklab) and opens the new version.
const vparse = (s) => { const m = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(s || '').trim()); return m ? m.slice(1, 4).map(Number) : null; };
const vnewer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };
const updatesDir = () => path.join(app.getPath('userData'), 'updates');
const upd = { release: null, checked: 0, file: null, busy: null };

async function latestRelease() {
  if (!UPDATE_REPO) return null;
  let r;
  try {
    r = await net.fetch(`${GITHUB.api}/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      cache: 'no-store',
    });
  } catch { throw fail('network'); }
  if (r.status === 404) return null;   // nothing published yet
  if (r.status === 403 || r.status === 429) throw fail('ratelimit', r.status);
  if (!r.ok) throw fail('http', r.status);
  let j;
  try { j = await r.json(); } catch { throw fail('http', r.status); }
  const v = vparse(j && j.tag_name);
  if (!v || j.draft || j.prerelease) return null;
  const version = v.join('.');
  const name = `Schaaklab-Setup-${version}.exe`;
  const a = (Array.isArray(j.assets) ? j.assets : []).find((x) => x && x.name === name && (!x.state || x.state === 'uploaded'));
  const body = String(j.body || '');
  const sha = ((/^sha256:([0-9a-f]{64})$/i.exec(String((a && a.digest) || '')) || /SHA-?256:?\s*([0-9a-f]{64})/i.exec(body) || [])[1] || '').toLowerCase();
  const url = a ? String(a.browser_download_url || '') : '';
  const fine = !!a && !!sha && url.startsWith(`${GITHUB.web}/${UPDATE_REPO}/releases/download/`)
    && Number.isInteger(a.size) && a.size > 1e6 && a.size < 1e9;
  return {
    version,
    newer: vnewer(v, vparse(app.getVersion()) || [0, 0, 0]),
    notes: body.replace(/^.*SHA-?256.*$/gim, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500),
    page: `${GITHUB.web}/${UPDATE_REPO}/releases/tag/${encodeURIComponent(String(j.tag_name))}`,
    setup: fine ? { name, url, size: a.size, sha256: sha } : null,
  };
}

async function sha256Of(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

async function fetchSetup(s, send, signal) {
  await fsp.rm(updatesDir(), { recursive: true, force: true }).catch(() => {});
  await fsp.mkdir(updatesDir(), { recursive: true });
  const file = path.join(updatesDir(), s.name);
  const part = `${file}.part`;
  let r;
  try {
    r = await net.fetch(s.url, { headers: { 'User-Agent': UA, Accept: 'application/octet-stream' }, signal, cache: 'no-store' });
  } catch { throw fail(signal.aborted ? 'cancelled' : 'network'); }
  if (!r.ok || !r.body) throw fail('http', r.status);
  const hash = crypto.createHash('sha256');
  let got = 0, shown = 0;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length;
      if (got > s.size) return cb(fail('corrupt'));
      hash.update(chunk);
      if (Date.now() - shown > 200) { shown = Date.now(); send({ got, size: s.size }); }
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(r.body), meter, fs.createWriteStream(part), { signal });
  } catch (err) {
    await fsp.rm(part, { force: true }).catch(() => {});
    if (signal.aborted) throw fail('cancelled');
    throw err && err.code === 'corrupt' ? err : fail(err && err.code === 'ENOSPC' ? 'disk' : 'network');
  }
  if (got !== s.size || hash.digest('hex') !== s.sha256) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw fail('corrupt');
  }
  await fsp.rename(part, file);
  send({ got, size: s.size });
  return file;
}

const updInfo = () => {
  const rel = upd.release;
  if (!rel) return { version: null, current: app.getVersion() };
  return {
    version: rel.version, current: app.getVersion(), newer: rel.newer, notes: rel.notes,
    canInstall: !!rel.setup && (process.platform === 'win32' || TEST),
    ready: !!(upd.file && upd.file.version === rel.version),
  };
};

// force: from the button in Settings; otherwise an answer from the last hour is good enough.
ipcMain.handle('upd:check', async (e, force) => {
  if (!fromApp(e)) return { error: 'http' };
  if (upd.busy || (!force && upd.checked && Date.now() - upd.checked < 3600e3)) return updInfo();
  try {
    upd.release = await latestRelease();
    upd.checked = Date.now();
    return updInfo();
  } catch (err) {
    return { error: err && err.code ? err.code : 'network', status: err && err.status };
  }
});

ipcMain.handle('upd:download', async (e) => {
  if (!fromApp(e)) return { error: 'http' };
  const rel = upd.release;
  if (!rel || !rel.newer || !rel.setup) return { error: 'none' };
  if (upd.file && upd.file.version === rel.version) return { ok: true };
  if (upd.busy) return { error: 'busy' };
  const ac = new AbortController();
  upd.busy = ac;
  const send = (p) => { if (!e.sender.isDestroyed()) e.sender.send('upd:progress', p); };
  try {
    upd.file = { version: rel.version, path: await fetchSetup(rel.setup, send, ac.signal), sha256: rel.setup.sha256 };
    return { ok: true };
  } catch (err) {
    return { error: ac.signal.aborted ? 'cancelled' : err && err.code ? err.code : 'network', status: err && err.status };
  } finally {
    upd.busy = null;
  }
});
ipcMain.on('upd:cancel', (e) => { if (fromApp(e) && upd.busy) upd.busy.abort(); });

ipcMain.handle('upd:install', async (e) => {
  if (!fromApp(e)) return { error: 'http' };
  const f = upd.file;
  if (!f) return { error: 'none' };
  try {
    if ((await sha256Of(f.path)) !== f.sha256) { upd.file = null; return { error: 'corrupt' }; }
  } catch { upd.file = null; return { error: 'corrupt' }; }
  const args = ['/S', '/UPDATE'];
  try {
    if (TEST && process.env.SCHAAKLAB_TEST_SETUP_LOG) {
      fs.writeFileSync(path.resolve(process.env.SCHAAKLAB_TEST_SETUP_LOG), JSON.stringify({ file: f.path, args, version: f.version }));
    } else if (process.platform === 'win32') {
      const child = spawn(f.path, args, { detached: true, stdio: 'ignore' });
      await new Promise((res, rej) => { child.once('spawn', res); child.once('error', rej); });
      child.unref();
    } else return { error: 'platform' };
  } catch {
    return { error: 'start' };
  }
  setTimeout(() => app.quit(), 400);   // the setup waits for this app to close
  return { ok: true };
});

ipcMain.on('upd:page', (e) => { if (fromApp(e) && upd.release) openOutside(upd.release.page); });

// A setup that has been run stays in the updates folder: remove it a while after the next start.
function cleanUpdates() {
  setTimeout(() => { if (!upd.busy && !upd.file) fsp.rm(updatesDir(), { recursive: true, force: true }).catch(() => {}); }, 60000);
}

// ------------------------------------------------------------------ the window
ipcMain.on('app:info', (e) => { e.returnValue = { version: app.getVersion(), platform: process.platform }; });

ipcMain.on('win:progress', (e, p) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || !fromApp(e)) return;
  const v = Number(p);
  w.setProgressBar(!Number.isFinite(v) || v < 0 ? -1 : v > 1 ? 2 : v);   // above 1: busy without a number
});

ipcMain.on('win:notify', (e, body) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || !fromApp(e) || w.isFocused()) return;
  w.flashFrame(true);
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: 'Schaaklab', body: String(body).slice(0, 300), icon: ICON });
  n.on('click', () => { if (w.isMinimized()) w.restore(); w.show(); w.focus(); });
  n.show();
});

ipcMain.on('open:data', (e) => { if (fromApp(e)) shell.openPath(app.getPath('userData')); });
ipcMain.on('open:licenses', (e) => {
  if (!fromApp(e)) return;
  const packaged = path.join(process.resourcesPath || '', 'licenses');
  shell.openPath(fs.existsSync(packaged) ? packaged : path.join(__dirname, 'licenses'));
});

const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function loadBounds() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch { return {}; }
  const w = Math.max(380, Math.min(4000, +s.width || 1280)), h = Math.max(560, Math.min(3000, +s.height || 860));
  const out = { width: w, height: h, maximized: !!s.maximized };
  // the old position only if it is still on a screen
  if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
    const onScreen = screen.getAllDisplays().some(({ workArea: a }) =>
      s.x < a.x + a.width - 80 && s.x + w > a.x + 80 && s.y >= a.y - 8 && s.y < a.y + a.height - 80);
    if (onScreen) { out.x = s.x; out.y = s.y; }
  }
  return out;
}
function saveBounds(w) {
  try {
    const b = w.getNormalBounds();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: w.isMaximized() }));
  } catch { /* the next start uses the default size */ }
}

let win = null;
function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    width: b.width || 1280, height: b.height || 860, x: b.x, y: b.y,
    minWidth: 380, minHeight: 560,
    show: false,
    title: 'Schaaklab',
    icon: ICON,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e0f11' : '#f4f5f7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !app.isPackaged || TEST,
    },
  });
  win.removeMenu();
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  win.on('close', () => saveBounds(win));
  win.on('closed', () => { win = null; });
  win.webContents.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && win) win.reload(); });
  win.loadURL(`${ORIGIN}/index.html`);
}

// Links leave the app for the default browser (https only); the window itself never navigates away.
function openOutside(url) {
  try { const u = new URL(url); if (u.protocol === 'https:') shell.openExternal(u.href); } catch { /* ignore */ }
}
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  wc.on('will-navigate', (ev, url) => { if (!url.startsWith(ORIGIN + '/')) { ev.preventDefault(); openOutside(url); } });
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
});

// Windows: notifications and the taskbar button belong to the app's id, which the Start-menu shortcut must carry.
function claimShortcuts() {
  app.setAppUserModelId(AUMID);
  const links = [
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Schaaklab.lnk'),
    path.join(app.getPath('desktop'), 'Schaaklab.lnk'),
  ];
  for (const lnk of links) {
    try {
      if (!fs.existsSync(lnk)) continue;
      const d = shell.readShortcutLink(lnk);
      if (d.appUserModelId !== AUMID && path.resolve(d.target) === path.resolve(process.execPath)) shell.writeShortcutLink(lnk, 'update', { appUserModelId: AUMID });
    } catch { /* leave it as it is */ }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(() => {
    if (process.platform === 'win32') claimShortcuts();
    protocol.handle(SCHEME, serve);
    const ses = session.defaultSession;
    ses.setUserAgent(UA + ' ' + ses.getUserAgent());
    // the page may copy text (Copy progress); nothing else is granted
    ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
    ses.setPermissionCheckHandler((_wc, perm) => perm === 'clipboard-sanitized-write');
    createWindow();
    cleanUpdates();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (current) current.abort(); if (upd.busy) upd.busy.abort(); app.quit(); });
}
