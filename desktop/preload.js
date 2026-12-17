// The bridge between the page and the app (main.js). The page sees only window.schaaklabDesktop: no Node.js,
// no files, no network; every call is checked again in main.js.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('app:info') || {};

contextBridge.exposeInMainWorld('schaaklabDesktop', {
  v: 1,
  version: String(info.version || ''),
  platform: String(info.platform || ''),
  // {site: 'chesscom' | 'lichess', user, since (ms or null)} → {texts, games} or {error, status}
  download: (o) => ipcRenderer.invoke('dl:start', { site: o && o.site, user: o && o.user, since: o && o.since }),
  cancelDownload: () => ipcRenderer.send('dl:cancel'),
  onDownload: (cb) => {
    const f = (_e, p) => { try { cb(p); } catch { /* the page's problem */ } };
    ipcRenderer.on('dl:progress', f);
    return () => ipcRenderer.removeListener('dl:progress', f);
  },
  games: {
    list: () => ipcRenderer.invoke('games:list'),
    save: (id, json) => ipcRenderer.invoke('games:save', String(id), String(json)),
    clear: () => ipcRenderer.invoke('games:clear'),
  },
  // new versions from GitHub: check(force) → {version, current, newer, notes, canInstall, ready} or {error};
  // download() → {ok} or {error}, with progress events {got, size}; install() closes the app and updates it
  update: {
    check: (force) => ipcRenderer.invoke('upd:check', !!force),
    download: () => ipcRenderer.invoke('upd:download'),
    cancel: () => ipcRenderer.send('upd:cancel'),
    install: () => ipcRenderer.invoke('upd:install'),
    openPage: () => ipcRenderer.send('upd:page'),
    onProgress: (cb) => {
      const f = (_e, p) => { try { cb(p); } catch { /* the page's problem */ } };
      ipcRenderer.on('upd:progress', f);
      return () => ipcRenderer.removeListener('upd:progress', f);
    },
  },
  progress: (p) => ipcRenderer.send('win:progress', Number(p)),
  notify: (body) => ipcRenderer.send('win:notify', String(body)),
  openData: () => ipcRenderer.send('open:data'),
  openLicenses: () => ipcRenderer.send('open:licenses'),
});
