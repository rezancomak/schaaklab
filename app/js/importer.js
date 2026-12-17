// Importing games: read PGN, analyse with Stockfish in the browser (like pipeline/analyze.py), process them
// (build.py), build puzzles (puzzles.py) and store each game privately for the person who imported it.
import { splitPgn, readGame } from './pgn.js';
import { Board, START_FEN } from './mini.js';
import { processGame, terminalInfo, buildBook, gameId, puzzleCandidates, boardAt, sha1Hex, solvePuzzle, assemblePuzzle } from './analysis.js';
import { UciWorker, startWorkers, workerCount, ENGINES, DEFAULT_ENGINE } from './enginepool.js';
import { cloud, store } from './store.js';
import { DESK } from './platform.js';

// Search budget per position. 'normal' was measured against the pipeline (Stockfish 18, 100k nodes): on the web
// (asm.js, 20k nodes) 68% of the moves get the same class and accuracy is within about 2 points on average; in the
// desktop app (lite WebAssembly, 50k nodes, four times as fast) 71% and 2.5 points.
export const BUDGET = DESK ? {
  normal: { nodes: 50000, solver: 300000, reply: 100000, secPerPos: 0.08, secPerPuzzle: 1 },
  fast: { nodes: 25000, solver: 150000, reply: 50000, secPerPos: 0.04, secPerPuzzle: 0.5 },
} : {
  normal: { nodes: 20000, solver: 150000, reply: 60000, secPerPos: 0.3, secPerPuzzle: 4 },
  fast: { nodes: 10000, solver: 80000, reply: 30000, secPerPos: 0.16, secPerPuzzle: 2.2 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ storage
// Cloud: one document per game in data/users/<id>/lists/games/<game id> (only that person can read it).
// A document holds `json`: one record {id, g, p, eng, nodes, at}, or an array of them (games brought in in bulk).
// This browser: one localStorage key per game, used when there is no cloud storage, and for games whose
// upload failed (they are uploaded again on the next start).
// Desktop app ('disk'): one file per game in the app's folder on the computer, through the preload bridge.
const LKEY = 'schaaklab.g.';
const localKeys = () => {
  try { return Object.keys(localStorage).filter((k) => k.startsWith(LKEY)); } catch { return []; }
};
const readLocalAll = () => {
  const out = [];
  for (const k of localKeys()) {
    try { const r = JSON.parse(localStorage.getItem(k)); if (r && r.g) out.push(r); } catch { /* skip */ }
  }
  return out;
};
const writeLocal = (rec, json) => { try { localStorage.setItem(LKEY + rec.id, json); return true; } catch { return false; } };
const dropLocal = (id) => { try { localStorage.removeItem(LKEY + id); } catch { /* */ } };
const docOf = (rec, json) => ({ k: rec.id, d: rec.g.d, v: 1, n: 1, json });
const WHY_LOCAL = {
  signedout: 'You are not signed in to Claude (or Schaaklab was not shared with you by invitation), so your games are kept in this browser only.',
  readonly: 'You can only view this app, so your games are kept in this browser only. Ask the person who shared Schaaklab to give you Contributor access to keep them in your account.',
  timeout: 'Your account storage did not answer, so your games are kept in this browser for now.',
};

export const games = {
  mode: null, // 'cloud' | 'local' | 'disk'
  why: null,  // why local: 'signedout' | 'readonly' | 'timeout'
  // One sentence on where games are kept, for the import screen and settings.
  note() {
    if (this.mode === 'disk') return 'Your games and progress are stored on this computer, in your own user folder.';
    return this.mode === 'cloud'
      ? 'Your games and progress are stored privately in your account: only you can see them, on any device.'
      : WHY_LOCAL[this.why] || WHY_LOCAL.signedout;
  },
  async col() {
    const c = await cloud();
    return c && c.canWrite ? c.db.collection(`data/users/${c.uid}/lists/games`) : null;
  },
  // Which storage to use. Waits at most `ms` for the cloud to answer.
  async detect(ms = 10000) {
    if (DESK) { this.mode = 'disk'; this.why = null; return this.mode; }
    const c = await Promise.race([cloud(), sleep(ms).then(() => undefined)]);
    this.mode = c && c.canWrite ? 'cloud' : 'local';
    this.why = c === undefined ? 'timeout' : !c ? 'signedout' : !c.canWrite ? 'readonly' : null;
    return this.mode;
  },
  async loadRemote(onCount) {
    const col = await this.col();
    if (!col) return null;
    const out = [];
    let last = null;
    for (let page = 0; page < 100; page++) {
      let q = col.orderBy('k');
      if (last !== null) q = q.where('k', '>', last);
      const snap = await q.limit(500).get();
      for (const d of snap.docs) {
        const x = d.data();
        if (!x) continue;
        last = x.k;
        if (typeof x.json !== 'string') continue;
        try {
          const v = JSON.parse(x.json);
          if (Array.isArray(v)) out.push(...v); else out.push(v);
        } catch { /* damaged document: skip */ }
      }
      if (onCount) onCount(out.length);
      if (snap.size < 500) break;
    }
    return out;
  },
  // Everything this person has stored. In cloud mode, games still waiting in this browser are uploaded.
  async loadAll(onCount) {
    if (this.mode === 'disk') {
      const out = [];
      for (const json of await DESK.games.list()) {
        try { const r = JSON.parse(json); if (r && r.g) out.push(r); } catch { /* damaged file: skip */ }
      }
      if (onCount) onCount(out.length);
      return out;
    }
    const local = readLocalAll();
    if (this.mode !== 'cloud') return local;
    const remote = await this.loadRemote(onCount);
    if (!remote) return local;
    const have = new Set(remote.map((r) => r.id));
    const pending = local.filter((r) => !have.has(r.id));
    for (const r of local) if (have.has(r.id)) dropLocal(r.id);
    if (pending.length) this.uploadPending(pending);
    return remote.concat(pending);
  },
  async uploadPending(recs) {
    const col = await this.col();
    if (!col) return;
    for (const r of recs) {
      try { await col.doc(r.id).set(docOf(r, JSON.stringify(r))); dropLocal(r.id); } catch { break; }
    }
  },
  // Serialise first (before the record joins the app), then store. Returns 'cloud', 'local' or 'none'.
  async save(rec) {
    const json = JSON.stringify(rec);
    if (this.mode === 'disk') {
      try { await DESK.games.save(rec.id, json); return 'disk'; } catch (e) {
        if (/ENOSPC|full/i.test(String(e && e.message))) throw new Error('Storage is full: no more games can be saved.');
        return 'none';
      }
    }
    if (this.mode === 'cloud') {
      const col = await this.col().catch(() => null);
      if (col) {
        const put = async () => { await col.doc(rec.id).set(docOf(rec, json)); dropLocal(rec.id); return 'cloud'; };
        try { return await put(); } catch (e) {
          if (e && e.code === 'unavailable') {
            await sleep(800 + Math.random() * 1200);
            try { return await put(); } catch { /* keep it in this browser */ }
          }
          if (e && e.code === 'quota_exceeded') throw new Error('Storage is full: no more games can be saved.');
        }
      }
    }
    return writeLocal(rec, json) ? 'local' : 'none';
  },
  // Delete every stored game (cloud and this browser).
  async removeAll() {
    if (this.mode === 'disk') { await DESK.games.clear(); return; }
    for (const k of localKeys()) { try { localStorage.removeItem(k); } catch { /* */ } }
    const col = await this.col().catch(() => null);
    if (!col) return;
    for (let round = 0; round < 100; round++) {
      const snap = await col.orderBy('k').limit(500).get();
      if (!snap.size) break;
      let gone = 0;
      for (const d of snap.docs) { try { await col.doc(d.id).delete(); gone++; } catch { /* next */ } }
      if (!gone || snap.size < 500) break;
    }
  },
};

// Put stored records into the app, in date order. Copies, so the stored record stays clean. Returns how many were new.
export function mergeRecords(ctx, recs) {
  const have = new Set(ctx.games.map((g) => g.id));
  const havePz = new Set(ctx.puzzles.map((p) => p.id));
  let added = 0;
  for (const r of recs) {
    if (!r || !r.g || !r.g.id || have.has(r.g.id)) continue;
    const g = { ...r.g, eng: r.eng || null, nodes: r.nodes || null };
    ctx.games.push(g);
    have.add(g.id);
    added++;
    for (const p0 of r.p || []) {
      if (!p0 || havePz.has(p0.id)) continue;
      ctx.puzzles.push({ ...p0, game: g });
      havePz.add(p0.id);
    }
  }
  if (added) {
    ctx.games.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
    ctx.games.forEach((g, i) => { g.i = i; });
  }
  return added;
}

// ------------------------------------------------------------------ reading PGN files
export const ownName = (g) => (g.c === 'w' ? g.w : g.b);

// Your own player names: the ones you confirmed, plus those in games already in the app.
export function knownNames(ctx) {
  const s = new Set((store.st.names || []).map((x) => x.toLowerCase()));
  for (const g of ctx.games) s.add(ownName(g).toLowerCase());
  s.delete('');
  return s;
}

// Go through the files: which games are new, already there, not yours, or unusable?
// `extra`: names that count as yours for this scan only (the username the games were downloaded for).
export async function scanPgn(texts, ctx, extra = []) {
  const known = knownNames(ctx);
  for (const n of extra) if (n) known.add(String(n).toLowerCase());
  const have = new Set(ctx.games.map((g) => g.id));
  const parsed = [];
  const out = { total: 0, fresh: [], dup: 0, notMine: 0, skipped: 0, errors: 0, positions: 0, ask: null, suggest: null, auto: null };
  for (const text of texts) {
    for (const chunk of splitPgn(text)) {
      out.total++;
      let game;
      try { game = readGame(chunk); } catch { out.errors++; continue; }
      const h = game.headers;
      if ((h.Variant && !/^(standard|chess)$/i.test(h.Variant.trim())) || game.fen) { out.skipped++; continue; }
      if (game.error) { out.errors++; continue; }
      if (!game.moves.length || !['1-0', '0-1', '1/2-1/2'].includes((h.Result || '').trim())) { out.skipped++; continue; }
      parsed.push(game);
    }
  }
  // Nobody known yet (first import): the name in (nearly) every game is yours; otherwise ask.
  if (!known.size && parsed.length) {
    const cnt = new Map();
    for (const g of parsed) {
      for (const n of new Set([(g.headers.White || '').toLowerCase(), (g.headers.Black || '').toLowerCase()])) if (n) cnt.set(n, (cnt.get(n) || 0) + 1);
    }
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
    out.candidates = top.slice(0, 6).map(([n, c]) => ({ name: n, label: displayName(parsed, n), n: c }));
    if (top.length && top[0][1] >= Math.max(2, parsed.length * 0.6) && (!top[1] || top[1][1] < top[0][1])) {
      known.add(top[0][0]);
      out.auto = displayName(parsed, top[0][0]);
      out.autoKey = top[0][0];
    } else {
      out.ask = out.candidates;
      return out;
    }
  }
  const seen = new Set(), others = new Map();
  for (const game of parsed) {
    const h = game.headers;
    const w = (h.White || '').toLowerCase(), b = (h.Black || '').toLowerCase();
    const me = known.has(w) ? w : known.has(b) ? b : null;
    if (!me) {
      out.notMine++;
      for (const n of [w, b]) if (n) others.set(n, (others.get(n) || 0) + 1);
      continue;
    }
    const id = await gameId(h, game.moves.map((m) => m.uci()).join(' '));
    if (have.has(id) || seen.has(id)) { out.dup++; continue; }
    seen.add(id);
    const when = ((h.UTCDate ?? h.Date ?? '') + ' ' + (h.UTCTime || '')).replace(/\./g, '-');
    out.fresh.push({ id, game, when, me, opp: me === w ? h.Black : h.White });
    out.positions += game.moves.length + 1;
  }
  // Games without any of your names: is one name in most of them (another account of yours)?
  if (out.notMine >= 2) {
    const best = [...others.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= out.notMine * 0.6) out.suggest = { name: best[0], label: displayName(parsed, best[0]), n: best[1] };
  }
  out.fresh.sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : 0));
  if (!out.auto && out.fresh.length) {
    const c = new Map();
    for (const it of out.fresh) c.set(it.me, (c.get(it.me) || 0) + 1);
    out.me = displayName(parsed, [...c.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  }
  return out;
}
// The name as written in the files (first spelling found).
function displayName(parsed, lower) {
  for (const g of parsed) for (const n of [g.headers.White, g.headers.Black]) if (n && n.toLowerCase() === lower) return n;
  return lower;
}

let bookP = null;
function loadBook() {
  if (!bookP) {
    bookP = fetch('data/book.json').then((r) => { if (!r.ok) throw new Error('book ' + r.status); return r.json(); }).then(buildBook)
      .catch((e) => { bookP = null; throw e; });
  }
  return bookP;
}

// ------------------------------------------------------------------ one game
async function analyseOne(w, item, book, budget, known, job) {
  const { game, id } = item;
  const b = new Board(START_FEN);
  const fens = [b.fen()], terms = [terminalInfo(b)];
  for (const m of game.moves) { b.push(m); fens.push(b.fen()); terms.push(terminalInfo(b)); }
  await w.newgame();
  const ana = new Array(fens.length);
  for (let i = fens.length - 1; i >= 0; i--) {
    if (job.stopped) return null;
    if (terms[i]) { ana[i] = terms[i]; continue; }
    const r = await w.analyse(fens[i], budget.nodes, 2);
    ana[i] = { pvs: r.lines.map((x) => ({ s: x.s, pv: x.pv.slice(0, 14) })), d: r.lines.reduce((m, x) => Math.max(m, x.d), 0) };
    job.posDone++;
    job.tick();
  }
  const g = processGame(game, ana, book, item.me, id);
  if (!g) return null;
  const puzzles = [];
  const mv = g.mv.split(' ');
  const nodes = { NODES_SOLVER: budget.solver, NODES_REPLY: budget.reply, MAX_SOLVER_MOVES: 6 };
  for (const [, ply, ptype] of puzzleCandidates([g])) {
    if (job.stopped) return null;
    const pb = boardAt(mv, ply);
    if (pb.isGameOver()) continue;
    const fen = pb.fen();
    const key = (await sha1Hex(fen + ptype)).slice(0, 12);
    if (known.has(key)) continue;
    known.add(key);
    const res = await solvePuzzle(w, fen, ptype, nodes);
    const p = assemblePuzzle(g, ply, ptype, key, res, 1, fen);
    if (p) puzzles.push(p);
  }
  return { id, g, p: puzzles, eng: w.name, nodes: budget.nodes, at: Date.now() };
}

// ------------------------------------------------------------------ the import job (one at a time, independent of screens)
export const job = {
  state: 'idle', // idle | starting | running | done | stopped | error
  listeners: new Set(),
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit() { for (const f of this.listeners) { try { f(this); } catch { /* */ } } },
  tick() { const t = Date.now(); if (t - (this._lastEmit || 0) > 400) { this._lastEmit = t; this.emit(); } },
  get busy() { return this.state === 'starting' || this.state === 'running'; },

  // Expected seconds left: the measured pace once enough is done, an estimate before that.
  eta() {
    if (!this.busy || !this.total) return null;
    const left = this.posTotal - this.posDone;
    const el = (Date.now() - this.t0) / 1000;
    if (this.posDone > 40 && el > 15) {
      const rate = this.posDone / el; // positions per second, puzzles included
      return Math.max(5, left / rate);
    }
    const b = BUDGET[this.budgetKey];
    return (left * b.secPerPos + (this.total - this.done) * 1.2 * b.secPerPuzzle) / Math.max(1, this.nWorkers || workerCount());
  },

  async start(ctx, items, { budgetKey = 'normal', engineKind = DEFAULT_ENGINE } = {}) {
    if (this.busy) return;
    Object.assign(this, {
      state: 'starting', stopped: false, error: null, items, total: items.length, done: 0, failed: 0, saved: { cloud: 0, local: 0, disk: 0, none: 0 },
      puzzles: 0, posDone: 0, posTotal: items.reduce((s, it) => s + it.game.moves.length + 1, 0), t0: Date.now(), tEnd: null,
      budgetKey, engineKind, engineName: ENGINES[engineKind].name, current: new Set(), finished: [], nWorkers: 0,
    });
    for (const it of items) store.addName(it.me);
    this.emit();
    let book, workers;
    try { book = await loadBook(); } catch {
      return this.fail(DESK ? 'The opening book could not be read. Close Schaaklab, open it again and try once more.'
        : 'The opening book could not be loaded. Check your connection and try again.');
    }
    try { workers = await startWorkers(engineKind, workerCount()); } catch {
      return this.fail(engineKind === 'sf19' ? 'sf19' : engineKind === 'lite' ? 'Stockfish could not be started. Close Schaaklab, open it again and try once more.'
        : 'Stockfish could not be loaded. Check your connection and try again.');
    }
    if (this.stopped) { workers.forEach((w) => w.kill()); this.state = 'stopped'; this.tEnd = Date.now(); this.emit(); return; }
    this.workers = workers;
    this.nWorkers = workers.length;
    this.state = 'running';
    this.t0 = Date.now();
    this.emit();
    const known = new Set(ctx.puzzles.map((p) => p.id));
    const queue = items.slice();
    const budget = BUDGET[budgetKey];
    let fatal = null;
    const run = async (w) => {
      while (!this.stopped && !fatal && queue.length) {
        const it = queue.shift();
        this.current.add(it);
        this.emit();
        try {
          const rec = await analyseOne(w, it, book, budget, known, this);
          if (rec) {
            const where = await games.save(rec);
            this.saved[where] = (this.saved[where] || 0) + 1;
            mergeRecords(ctx, [rec]);
            this.done++;
            this.puzzles += rec.p.length;
            this.finished.push({ id: rec.id, opp: it.opp, d: rec.g.d, o: rec.g.o, acc: rec.g.c === 'w' ? rec.g.acc[0] : rec.g.acc[1], p: rec.p.length });
          }
        } catch (e) {
          if (this.stopped) break;
          if (e && /Storage is full/.test(e.message)) { fatal = e.message; break; }
          this.failed++;
          if (w.dead) {
            try { w = await new UciWorker(engineKind).start(); this.workers.push(w); } catch { break; }
          }
        } finally {
          this.current.delete(it);
          this.emit();
        }
      }
    };
    await Promise.all(workers.map(run));
    for (const w of this.workers) w.kill();
    this.workers = [];
    if (fatal) return this.fail(fatal);
    this.state = this.stopped ? 'stopped' : 'done';
    this.tEnd = Date.now();
    this.emit();
  },

  fail(msg) {
    for (const w of this.workers || []) w.kill();
    this.workers = [];
    this.state = 'error';
    this.error = msg;
    this.tEnd = Date.now();
    this.emit();
  },

  stop() {
    if (!this.busy) return;
    this.stopped = true;
    for (const w of this.workers || []) w.kill();
    this.emit();
  },

  reset() { if (!this.busy) { this.state = 'idle'; this.emit(); } },
};
