// Progress (puzzle rating, spaced repetition, settings): localStorage plus private sync through db.
// In the desktop app there is no db: localStorage lives in the app's folder on the computer.
import { DESK } from './platform.js';

const KEY = 'schaaklab.v1';

// Private cloud storage (db + this person's id), resolved once.
// Returns { db, uid, canWrite } or null (signed out, not a member, or no viewer answered within the time limit).
let cloudP = null;
export function cloud() {
  if (!cloudP) {
    cloudP = (async () => {
      try {
        if (!window.claude || typeof window.claude.use !== 'function') return null;
        const db = await window.claude.use('db');
        if (!db) return null;
        const user = await window.claude.use('user');
        const uid = user ? await user.id() : null;
        if (!uid) return null;
        let canWrite = null;
        try { canWrite = typeof user.can === 'function' ? await user.can('data.write') : null; } catch { canWrite = null; }
        return { db, uid, canWrite: canWrite !== false };
      } catch { return null; }
    })();
  }
  return cloudP;
}
// The same, but give up after `ms` (the promise can take a minute to answer null when no viewer is there).
export function cloudWithin(ms = 10000) {
  return Promise.race([cloud(), new Promise((r) => setTimeout(() => r(undefined), ms))]);
}
const now = () => Date.now();

function fresh() {
  return {
    v: 1, rating: null, played: 0, solved: 0, streak: 0, best: 0,
    hist: [],   // [id, ok 0/1, ts, delta, ratingAfter]
    box: {},    // id -> [box, dueTs, misses, hits, lastTs]
    names: [],  // your own player names (chess.com, lichess…), lower case
    settings: { board: 'blue', pieces: 'staunty', coords: true, sound: true, bias: 0.75, showArrows: true },
    updated: 0,
  };
}

function readLocal() {
  try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch { return null; }
}
function writeLocal(st) {
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* no storage */ }
}

function merge(a, b) {
  if (!a) return b; if (!b) return a;
  const [n, o] = (a.updated || 0) >= (b.updated || 0) ? [a, b] : [b, a];
  const out = { ...fresh(), ...o, ...n, settings: { ...fresh().settings, ...o.settings, ...n.settings } };
  out.box = { ...o.box };
  for (const [id, e] of Object.entries(n.box || {})) if (!out.box[id] || (e[4] || 0) >= (out.box[id][4] || 0)) out.box[id] = e;
  const seen = new Set(); const hist = [];
  for (const h of [...(o.hist || []), ...(n.hist || [])].sort((x, y) => x[2] - y[2])) {
    const k = h[0] + ':' + h[2]; if (!seen.has(k)) { seen.add(k); hist.push(h); }
  }
  out.hist = hist.slice(-400);
  out.names = [...new Set([...(o.names || []), ...(n.names || [])])];
  return out;
}

export const store = {
  st: fresh(),
  sync: DESK ? 'saved on this computer' : 'this browser only',
  listeners: new Set(),
  load() {
    const l = readLocal();
    if (l && l.v === 1) this.st = merge(fresh(), l);
    return this.st;
  },
  save() {
    this.st.updated = now();
    writeLocal(this.st);
    clearTimeout(this._t);
    this._t = setTimeout(() => this.push(), 1500);
  },
  onChange(fn) { this.listeners.add(fn); },
  emit() { for (const f of this.listeners) f(this.st); },
  addName(name) {
    const n = String(name || '').trim().toLowerCase();
    if (!n || this.st.names.includes(n)) return;
    this.st.names = [...this.st.names, n];
    this.save();
  },

  // ---------------------------------------------------- private sync
  // One private document per person: data/users/<id>/progress (only they can read it).
  // Nothing is written until the confirmed (not cached) state has arrived.
  async connect() {
    if (DESK) return;
    try {
      const c = await cloud();
      if (!c) return;
      const { db, uid: id } = c;
      this.doc = db.doc(`data/users/${id}/progress`);
      this.sync = 'connecting…';
      const timer = setTimeout(() => { if (!this.online) this.sync = 'this browser only (cloud not reachable yet)'; }, 10000);
      const sig = (x) => x ? [x.rating, x.played, x.solved, x.streak, x.best, (x.hist || []).length,
        (x.hist || []).length ? x.hist[x.hist.length - 1][2] : 0, Object.keys(x.box || {}).length,
        JSON.stringify(x.settings || {}), (x.names || []).join(',')].join('|') : '';
      this.unsub = this.doc.onSnapshot((snap) => {
        if (snap.metadata && snap.metadata.fromCache) return;   // wait for the confirmed state
        clearTimeout(timer);
        const remote = snap.exists ? JSON.parse(JSON.stringify(snap.data())) : null;
        const before = sig(this.st);
        if (remote && remote.v === 1) this.st = merge(this.st, remote);
        if (sig(this.st) !== before) { writeLocal(this.st); this.emit(); }
        const first = !this.online;
        this.online = true;
        this.sync = c.canWrite ? 'synced to your account' : 'read only';
        // once: take progress that only existed in this browser to the cloud
        if (first && c.canWrite && (this.st.updated || 0) > 0 && sig(this.st) !== sig(remote)) setTimeout(() => this.push(), 0);
      }, () => { clearTimeout(timer); this.online = false; this.sync = 'this browser only'; });
    } catch {
      this.sync = 'this browser only';
    }
  },
  async push() {
    if (!this.online || !this.doc) return;
    if (this._pushing) { this._again = true; return; }
    this._pushing = true;
    const body = JSON.parse(JSON.stringify(this.st));
    try {
      await this.doc.set(body);
      this.sync = 'synced to your account';
    } catch (e) {
      if (e && e.code === 'unavailable') {
        await new Promise((r) => setTimeout(r, 800 + Math.random() * 1200));
        try { await this.doc.set(body); this.sync = 'synced to your account'; } catch { this.sync = 'not synced'; }
      } else if (e && (e.code === 'invalid_argument' || e.code === 'revoked' || e.code === 'not_granted' || e.code === 'permission_denied')) {
        this.online = false; this.sync = 'this browser only';
      } else this.sync = 'not synced';
    }
    this._pushing = false;
    if (this._again) { this._again = false; this.push(); }
  },
  reset() {
    const s = this.st.settings, names = this.st.names;
    this.st = fresh(); this.st.settings = s; this.st.names = names;
    this.save(); this.emit();
  },
};
