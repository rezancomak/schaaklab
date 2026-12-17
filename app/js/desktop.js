// Desktop app through the Claude desktop app: install button, own icon, Dock badge, menu bar,
// and a notification when an import finishes while you are doing something else.
// In the Schaaklab app for Windows (DESK) the same calls use that app's own window instead: progress on the
// taskbar button, a Windows notification, and an 'About' row in settings.
import { PIECE_SETS } from './pieces.js';
import { DESK } from './platform.js';
import { esc, toast as showToast } from './util.js';

let api = null;
let apiP = null;
// The desktop namespace (or null). Can take long when no viewer answers: never wait for it while loading.
export function desktopApi() {
  if (!apiP) {
    apiP = (async () => {
      try {
        if (!window.claude || typeof window.claude.use !== 'function') return null;
        api = (await window.claude.use('desktop')) || null;
      } catch { api = null; }
      return api;
    })();
  }
  return apiP;
}
const inApp = () => !!(api && api.app);

// 'available' | 'installed' | 'app' (running inside the app itself) | 'unavailable'
export async function installState() {
  const d = await desktopApi();
  if (!d || !d.install) return 'unavailable';
  let st = 'unavailable';
  try { st = await d.install.state(); } catch { /* */ }
  if (d.app && st !== 'available') return 'app';
  return st;
}

// ------------------------------------------------------------------ icon
let iconP = null;
function loadImg(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}
function tile(g, x, y, w, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, w, r);
  else {
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + w, r); g.arcTo(x + w, y + w, x, y + w, r);
    g.arcTo(x, y + w, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
}
// The app icon (256 px, PNG data URL): rounded blue tile, board pattern, white knight and a '!!' badge.
export function appIcon() {
  if (!iconP) {
    iconP = (async () => {
      const S = 256, x0 = 16, w = S - 2 * x0, r = 56;
      const c = document.createElement('canvas');
      c.width = c.height = S;
      const g = c.getContext('2d');
      g.save();
      g.shadowColor = 'rgba(0,0,0,.30)'; g.shadowBlur = 12; g.shadowOffsetY = 5;
      tile(g, x0, x0, w, r);
      const bg = g.createLinearGradient(0, x0, 0, x0 + w);
      bg.addColorStop(0, '#3a8ff0'); bg.addColorStop(1, '#1757ac');
      g.fillStyle = bg; g.fill();
      g.restore();
      g.save();
      tile(g, x0, x0, w, r); g.clip();
      const q = w / 6;
      g.fillStyle = 'rgba(255,255,255,.08)';
      for (let i = 0; i < 6; i++) for (let j = 3; j < 6; j++) if ((i + j) % 2 === 0) g.fillRect(x0 + i * q, x0 + j * q, q, q);
      g.fillStyle = 'rgba(255,255,255,.10)';
      g.fillRect(x0, x0, w, 2);
      g.restore();
      try {
        const im = await loadImg(PIECE_SETS.cburnett.wN);
        g.save();
        g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 8; g.shadowOffsetY = 4;
        g.drawImage(im, 34, 44, 176, 176);
        g.restore();
      } catch { /* without the knight */ }
      // badge top right, in the colour of 'brilliant'
      const bx = 190, by = 66;
      g.beginPath(); g.arc(bx, by, 33, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
      g.beginPath(); g.arc(bx, by, 27, 0, Math.PI * 2); g.fillStyle = '#14ad97'; g.fill();
      try { await document.fonts.load('800 30px Inter'); } catch { /* */ }
      g.fillStyle = '#fff';
      g.font = '800 30px Inter, "Arial Black", system-ui, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('!!', bx + 0.5, by + 2);
      return c.toDataURL('image/png');
    })().catch(() => { iconP = null; return null; });
  }
  return iconP;
}

// ------------------------------------------------------------------ installing
const DISMISS = 'schaaklab.desktop.hide';
const DESC = 'Schaaklab gets its own window and an icon in your Dock or taskbar. Your games and progress stay as they are.';

// The button must make the request inside the click; the namespace is known by then (the button only appears after).
function doInstall(btn, toast, after) {
  if (!api || !api.install) return;
  btn.disabled = true;
  api.install.request().then((res) => {
    btn.disabled = false;
    if (res === 'installed') { toast('Installing Schaaklab as an app'); after && after(); }
    else if (res === 'failed' || res === 'unavailable') toast('Installing did not work');
  }, () => { btn.disabled = false; toast('Installing did not work'); });
}
function doOpen(btn, toast) {
  if (!api || !api.install || !api.install.open) return;
  btn.disabled = true;
  api.install.open().then((res) => {
    btn.disabled = false;
    if (res === 'failed' || res === 'unavailable') toast('The app could not be opened');
  }, () => { btn.disabled = false; });
}

// Card on Insights, only where installing really works (the Claude desktop app) and you have not dismissed it.
export function mountInstallCard(host, toast) {
  if (!host) return;
  let hidden = false;
  try { hidden = localStorage.getItem(DISMISS) === '1'; } catch { /* */ }
  if (hidden) return;
  installState().then(async (st) => {
    if (st !== 'available' || !host.isConnected) return;
    const icon = await appIcon();
    host.innerHTML = `<div class="card dk-card">
      ${icon ? `<img class="dk-ic" src="${icon}" alt="" width="56" height="56">` : ''}
      <div class="dk-t"><b>Put Schaaklab on your desktop</b><p class="small muted">${DESC}</p></div>
      <div class="dk-a"><button type="button" class="btn primary sm" data-dk="install">Install as app</button>
      <button type="button" class="ib dk-x" data-dk="hide" aria-label="Don't show again"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    </div>`;
    host.onclick = (e) => {
      const b = e.target.closest('button[data-dk]');
      if (!b) return;
      if (b.dataset.dk === 'install') doInstall(b, toast, () => { host.innerHTML = ''; });
      else { try { localStorage.setItem(DISMISS, '1'); } catch { /* */ } host.innerHTML = ''; }
    };
  });
}

// Row in settings: install, open, or (inside the app) notifications on/off.
// Phones and tablets: no install button there, but the browser can put Schaaklab on the home screen.
export const onTouchDevice = () => !DESK && matchMedia('(hover: none) and (pointer: coarse)').matches;
function homeScreenText() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return 'To keep Schaaklab on your home screen: open it in Safari, tap the Share button and choose ‘Add to Home Screen’.';
  if (/Android/.test(ua)) return 'To keep Schaaklab on your home screen: open it in Chrome, tap the ⋮ menu and choose ‘Add to Home screen’.';
  return 'To keep Schaaklab on your home screen: open it in your browser and choose ‘Add to Home Screen’ in its menu.';
}

export function mountInstallRow(host, toast) {
  if (!host) return;
  if (DESK) {
    const os = { win32: 'Windows', darwin: 'Mac', linux: 'Linux' }[DESK.platform] || 'your computer';
    const ver = DESK.version ? 'version ' + String(DESK.version).replace(/[^0-9a-z.+-]/gi, '') + ' ' : '';
    host.innerHTML = `<div class="dk-row"><span class="small muted">Schaaklab ${ver}for ${os}. Your games are files in the Schaaklab folder of your user profile: copy that folder to keep a backup.</span>
      <button type="button" class="btn sm" data-dk="data">Open data folder</button>
      <button type="button" class="btn sm ghost" data-dk="lic">Licenses</button></div>`;
    host.onclick = (e) => {
      const b = e.target.closest('button[data-dk]');
      if (!b) return;
      if (b.dataset.dk === 'data') DESK.openData();
      else if (b.dataset.dk === 'lic') DESK.openLicenses();
    };
    mountUpdateRow(host);
    return;
  }
  const show = (html) => { if (host.isConnected) host.innerHTML = html; };
  const first = onTouchDevice() ? homeScreenText()
    : 'You can install Schaaklab as an app from the Claude desktop app on a Mac or Windows PC: open Schaaklab there and choose ‘Install as app’ in the artifact’s menu.';
  show(`<div class="dk-row"><span class="small muted">${first}</span></div>`);
  installState().then(async (st) => {
    if (st === 'available') {
      show(`<div class="dk-row"><span class="small muted">${DESC}</span>
        <button type="button" class="btn primary sm" data-dk="install">Install as app</button></div>`);
    } else if (st === 'installed') {
      show(`<div class="dk-row"><span class="small muted">Schaaklab is installed as an app on this computer.</span>
        ${api.install.open ? '<button type="button" class="btn sm" data-dk="open">Open the app</button>' : ''}</div>`);
    } else if (st === 'app') {
      let ns = 'unavailable';
      try { ns = await api.permissions.state('notifications'); } catch { /* */ }
      const txt = ns === 'granted' ? 'You get a notification when an import has finished.'
        : ns === 'denied' ? 'Notifications are off for Schaaklab.'
        : ns === 'prompt' ? 'Turn on notifications to hear when an import has finished.'
        : 'Notifications are not available here.';
      const btn = ns === 'prompt' ? '<button type="button" class="btn sm" data-dk="notify">Turn on notifications</button>'
        : ns === 'denied' ? '<button type="button" class="btn sm" data-dk="manage">Permissions</button>' : '';
      show(`<div class="dk-row"><span class="small muted">You are using the desktop app. ${txt}</span>${btn}</div>`);
    }
  });
  host.onclick = (e) => {
    const b = e.target.closest('button[data-dk]');
    if (!b || !api) return;
    const k = b.dataset.dk;
    if (k === 'install') doInstall(b, toast, () => mountInstallRow(host, toast));
    else if (k === 'open') doOpen(b, toast);
    else if (k === 'notify') api.permissions.request(['notifications']).then(() => mountInstallRow(host, toast), () => toast('Turning on notifications did not work'));
    else if (k === 'manage') api.permissions.manage().then(() => mountInstallRow(host, toast), () => { /* */ });
  };
}

// ------------------------------------------------------------------ updates (the Windows app)
// main.js asks GitHub for the newest release. Here: a dot on the settings button and a toast when a newer
// version is out, and the Updates row in Settings › About, which downloads it and restarts into it.
let upd = { state: 'idle' };   // idle checking latest none error available downloading ready installing
const updWatch = new Set();
function setUpd(next) {
  upd = next;
  document.getElementById('settings')?.classList.toggle('has-dot', ['available', 'downloading', 'ready'].includes(upd.state));
  for (const f of [...updWatch]) { try { f(); } catch { /* */ } }
}
const fromInfo = (r) => (r.error ? { state: 'error', error: r.error }
  : !r.version ? { state: 'none' }
  : !r.newer ? { state: 'latest', version: r.version }
  : { state: r.ready ? 'ready' : 'available', version: r.version, notes: String(r.notes || ''), canInstall: !!r.canInstall });

export async function checkUpdate(force = false) {
  if (!DESK || !DESK.update || ['checking', 'downloading', 'installing'].includes(upd.state)) return upd;
  const before = upd;
  setUpd({ ...upd, state: 'checking' });
  let r;
  try { r = await DESK.update.check(force); } catch { r = { error: 'network' }; }
  // an automatic check that fails (offline) keeps what was known
  setUpd(r.error && !force && before.state !== 'idle' ? before : fromInfo(r));
  return upd;
}

async function downloadUpdate() {
  if (upd.state !== 'available' || !upd.canInstall) return;
  const base = { ...upd, failed: null };
  setUpd({ ...base, state: 'downloading', got: 0, size: 0 });
  const off = DESK.update.onProgress((p) => { if (upd.state === 'downloading') setUpd({ ...upd, got: +p.got || 0, size: +p.size || 0 }); });
  let r;
  try { r = await DESK.update.download(); } catch { r = { error: 'network' }; }
  off();
  setUpd(r.ok ? { ...base, state: 'ready' } : { ...base, state: 'available', failed: r.error });
}

async function installUpdate() {
  if (upd.state !== 'ready') return;
  const base = { ...upd, failed: null };
  setUpd({ ...base, state: 'installing' });
  let r;
  try { r = await DESK.update.install(); } catch { r = { error: 'start' }; }
  if (!r.ok) setUpd({ ...base, state: r.error === 'corrupt' ? 'available' : 'ready', failed: r.error });
}

const UPD_ERR = {
  network: 'Could not reach GitHub. Are you online?',
  ratelimit: 'GitHub is busy right now. Try again later.',
  http: 'GitHub did not answer as expected. Try again later.',
  corrupt: 'The download was damaged. Try again.',
  disk: 'There is not enough free disk space for the update.',
  start: 'The update could not start. Try again, or use the download page.',
  cancelled: 'Download stopped.',
};

// The release notes as short lines ("• …"), cut between lines (never inside a word) at about 800 characters.
function notesText(s) {
  const lines = String(s).replace(/\*\*|__|`/g, '').split('\n').map((l) => l.trim().replace(/^[-*•]\s+/, '• ')).filter(Boolean);
  let out = '';
  for (const l of lines) {
    if (out && out.length + l.length > 800) return `${out}\n…`;
    out += (out ? '\n' : '') + (l.length > 800 ? `${l.slice(0, 800).replace(/\s+\S*$/, '')}…` : l);
  }
  return out;
}

function mountUpdateRow(host) {
  if (!DESK.update) return;
  const row = document.createElement('div');
  row.className = 'dk-row upd-row';
  row.innerHTML = '<span class="small muted upd-t" aria-live="polite"></span><span class="upd-b"></span><span class="small faint upd-notes"></span>';
  host.appendChild(row);
  const t = row.querySelector('.upd-t'), b = row.querySelector('.upd-b'), n = row.querySelector('.upd-notes');
  const btn = (k, label, cls = '') => `<button type="button" class="btn sm ${cls}" data-up="${k}">${label}</button>`;
  let lastBtn = null;
  const draw = () => {
    if (!row.isConnected) { updWatch.delete(draw); return; }
    const v = esc(upd.version || '');
    const failed = upd.failed && UPD_ERR[upd.failed] ? ` ${UPD_ERR[upd.failed]}` : '';
    let text = '', buttons = '';
    if (upd.state === 'idle' || upd.state === 'checking') text = 'Checking for updates…';
    else if (upd.state === 'latest') { text = 'You have the newest version.'; buttons = btn('check', 'Check for updates'); }
    else if (upd.state === 'none') { text = 'No updates have been published yet.'; buttons = btn('check', 'Check for updates'); }
    else if (upd.state === 'error') { text = UPD_ERR[upd.error] || 'Could not check for updates.'; buttons = btn('check', 'Try again'); }
    else if (upd.state === 'available') {
      text = `Version ${v} is available.${failed}`;
      buttons = upd.canInstall ? btn('get', 'Update', 'primary') : btn('page', 'Download page');
    } else if (upd.state === 'downloading') {
      text = `Downloading version ${v}… ${upd.size ? Math.floor((upd.got / upd.size) * 100) : 0}%`;
      buttons = btn('cancel', 'Cancel', 'ghost');
    } else if (upd.state === 'ready') {
      text = `Version ${v} is ready. Schaaklab closes and opens again by itself.${failed}`;
      buttons = btn('install', 'Restart and update', 'primary');
    } else if (upd.state === 'installing') text = 'Closing Schaaklab to update…';
    t.textContent = text;
    if (buttons !== lastBtn) { lastBtn = buttons; b.innerHTML = buttons; }   // keep the button under the pointer while the percentage changes
    const notes = ['available', 'downloading', 'ready'].includes(upd.state) ? notesText(upd.notes) : '';
    n.textContent = notes ? `What’s new:\n${notes}` : '';
    n.hidden = !notes;
  };
  updWatch.add(draw);
  draw();
  row.addEventListener('click', (e) => {
    const k = e.target.closest('button[data-up]')?.dataset.up;
    if (k === 'check') checkUpdate(true);
    else if (k === 'get') downloadUpdate();
    else if (k === 'cancel') DESK.update.cancel();
    else if (k === 'install') installUpdate();
    else if (k === 'page') DESK.update.openPage();
  });
  if (upd.state === 'idle' || upd.state === 'error') checkUpdate(upd.state === 'error');
}

function watchUpdates() {
  if (!DESK.update) return;
  setTimeout(async () => {
    const u = await checkUpdate(false);
    if (u.state === 'available' || u.state === 'ready') showToast(`Schaaklab ${u.version} is available. Open Settings to update.`, 7000);
  }, 5000);
  setInterval(() => { if (['latest', 'none', 'error'].includes(upd.state)) checkUpdate(false); }, 6 * 3600e3);
}

// ------------------------------------------------------------------ inside the app itself
// From the click on 'Analyse': ask once for permission to notify (only in the desktop app).
export function desktopNotifyPrepare() {
  if (DESK) return;   // the Windows app needs no permission for its notification
  if (!inApp() || !api.permissions) return;
  api.permissions.state('notifications')
    .then((s) => (s === 'prompt' ? api.permissions.request(['notifications']) : null))
    .catch(() => { /* without notifications */ });
}

// Notify when the window is not focused and permission was given; never ask for permission here.
export async function desktopNotify(body) {
  if (DESK) { try { DESK.notify(String(body).slice(0, 300)); return true; } catch { return false; } }
  if (!inApp() || !api.notification) return false;
  try {
    if (document.hasFocus()) return false;
    if ((await api.permissions.state('notifications')) !== 'granted') return false;
    await api.notification.show({ body: String(body).slice(0, 300) });
    return true;
  } catch { return false; }
}

let badgeFn = null;
export function refreshBadge() { if (badgeFn) badgeFn(); }

// On load: icon, badge (puzzles due for review, or the progress of an import) and the menu bar.
export async function initDesktop(ctx, job) {
  if (DESK) {
    // the import's progress on the taskbar button (cleared when it ends)
    let last = null;
    const show = () => {
      const p = job.busy ? (job.posTotal ? Math.min(1, job.posDone / job.posTotal) : 2) : -1;   // 2: busy, no number yet
      const key = p < 0 ? -1 : Math.round(p * 200);
      if (key !== last) { last = key; try { DESK.progress(p); } catch { /* */ } }
    };
    job.on(show);
    show();
    watchUpdates();
    return;
  }
  const d = await desktopApi();
  if (!d || !d.app) return;
  appIcon().then((url) => (url ? d.app.dock.setIcon(url) : null)).catch(() => { /* default icon */ });
  let last = null;
  badgeFn = () => {
    let t = '';
    if (job.busy) t = job.posTotal ? Math.floor(Math.min(1, job.posDone / job.posTotal) * 100) + '%' : '…';
    else {
      const st = ctx.store.st, now = Date.now();
      let n = 0;
      for (const p of ctx.puzzles) { const e = st.box[p.id]; if (e && e[2] > 0 && e[1] <= now) n++; }
      t = n ? String(n) : '';
    }
    if (t !== last) { last = t; d.app.dock.setBadge(t).catch(() => { /* */ }); }
  };
  badgeFn();
  job.on(badgeFn);
  ctx.store.onChange(badgeFn);
  setInterval(badgeFn, 60000);
  const item = (label, route, accelerator) => ({ label, accelerator, click: () => ctx.go(route) });
  d.Menu.setApplicationMenu([
    { role: 'editMenu' },
    {
      label: 'Go',
      submenu: [
        item('Insights', 'insights', 'CmdOrCtrl+1'),
        item('Puzzles', 'puzzles', 'CmdOrCtrl+2'),
        item('Games', 'games', 'CmdOrCtrl+3'),
        item('Analysis', 'analysis', 'CmdOrCtrl+4'),
        { type: 'separator' },
        item('Import games…', 'import', 'CmdOrCtrl+I'),
      ],
    },
  ]).catch(() => { /* default menu */ });
}
