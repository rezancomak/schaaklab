// Stockfish-werkers voor het importeren van partijen. Elke werker is een eigen Web Worker en spreekt UCI zoals
// pipeline/analyze.py: MultiPV 2, een vast aantal nodes per stelling. Op het web is dat de asm.js-build van
// stockfish.js van een publieke CDN; in de desktopapp de 'lite' WebAssembly-build die in de app zelf zit
// (ruim vier keer zo snel, en dichter bij de pipeline: gemeten 71% gelijke klassen bij 50k nodes, tegen 68%).
import { DESK } from './platform.js';

export const ENGINES = {
  lite: { name: 'Stockfish 19 lite', file: new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url).href },
  sf19: { name: 'Stockfish 19', urls: ['https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-asm.js'] },
  sf10: { name: 'Stockfish 10', urls: ['https://cdn.jsdelivr.net/npm/stockfish@10.0.2/src/stockfish.asm.js', 'https://unpkg.com/stockfish@10.0.2/src/stockfish.asm.js'] },
};
// the engine an import uses unless you choose another
export const DEFAULT_ENGINE = DESK ? 'lite' : 'sf19';
const UCI_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const boot = (urls) => `const S=${JSON.stringify(urls)};let ok=0;
for(const u of S){try{importScripts(u);ok=1;postMessage('__engine_ok');break}catch(e){}}
if(!ok)postMessage('__engine_failed');`;

// Uitvoer van één zoektocht omzetten zoals UCI.analyse in de pipeline: per multipv-lijn telt de laatste regel,
// `hist` bewaart (diepte, beste zet) van elke voltooide iteratie van lijn 1.
export function parseSearch(out) {
  const lines = {}, hist = [];
  for (const l of out) {
    if (!l.startsWith('info') || !l.includes(' pv ') || !l.includes(' score ')) continue;
    const t = l.trim().split(/\s+/);
    const k = t.includes('multipv') ? +t[t.indexOf('multipv') + 1] : 1;
    const si = t.indexOf('score');
    const kind = t[si + 1], val = parseInt(t[si + 2], 10);
    const d = +t[t.indexOf('depth') + 1];
    const pv = [];
    for (const x of t.slice(t.indexOf('pv') + 1)) { if (!UCI_MOVE.test(x)) break; pv.push(x); }
    lines[k] = { s: kind === 'mate' ? { mate: val } : { cp: val }, pv, d };
    if (k === 1 && pv.length && !l.includes('bound')) hist.push([d, pv[0]]);
  }
  return { lines: Object.keys(lines).map(Number).sort((a, b) => a - b).map((k) => lines[k]), hist };
}

export class UciWorker {
  constructor(kind = DEFAULT_ENGINE) {
    this.kind = kind;
    this.name = ENGINES[kind].name;
    this.waiter = null;
    this.dead = false;
    this.mpv = null;
  }

  start(timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      const eng = ENGINES[this.kind];
      try {
        this.w = eng.file ? new Worker(eng.file) : new Worker(URL.createObjectURL(new Blob([boot(eng.urls)], { type: 'text/javascript' })));
      } catch (e) { reject(e); return; }
      let settled = false;
      const fail = (msg) => { if (!settled) { settled = true; clearTimeout(t); this.kill(); reject(new Error(msg)); } };
      const t = setTimeout(() => fail('timeout'), timeoutMs);
      this.w.onerror = (e) => { e.preventDefault?.(); this.dead = true; fail('worker'); this._abort(); };
      this.w.onmessage = (e) => {
        if (typeof e.data !== 'string') return;   // the WebAssembly build also reports its download progress
        for (const l of e.data.split('\n')) {
          if (l === '__engine_failed') return fail('load');
          if (l === '__engine_ok' || !l) continue;
          if (this.waiter) this.waiter(l);
        }
      };
      this.until((l) => l.startsWith('uciok'))
        .then(() => { this.send('setoption name Hash value 32'); return this.ready(); })
        .then(() => { if (!settled) { settled = true; clearTimeout(t); resolve(this); } }, (e) => fail(e.message));
      this.send('uci');
    });
  }

  send(cmd) { if (!this.dead && this.w) this.w.postMessage(cmd); }

  until(pred) {
    return new Promise((res, rej) => {
      const acc = [];
      this._rej = rej;
      this.waiter = (l) => { acc.push(l); if (pred(l)) { this.waiter = null; this._rej = null; res(acc); } };
    });
  }

  _abort() { if (this._rej) { const r = this._rej; this._rej = null; this.waiter = null; r(new Error('engine stopped')); } }

  async ready() { this.send('isready'); await this.until((l) => l.startsWith('readyok')); }
  async newgame() { this.send('ucinewgame'); await this.ready(); }

  async analyse(fen, nodes, multipv) {
    if (this.dead) throw new Error('engine stopped');
    if (multipv !== this.mpv) { this.send('setoption name MultiPV value ' + multipv); this.mpv = multipv; }
    this.send('position fen ' + fen);
    this.send('go nodes ' + nodes);
    const out = await this.until((l) => l.startsWith('bestmove'));
    return parseSearch(out);
  }

  kill() {
    this.dead = true;
    try { this.w && this.w.terminate(); } catch { /* */ }
    this._abort();
  }
}

// Een aantal werkers starten: de eerste haalt het script op, de rest komt daarna uit de cache.
export async function startWorkers(kind, n) {
  const first = await new UciWorker(kind).start();
  const rest = await Promise.allSettled(Array.from({ length: Math.max(0, n - 1) }, () => new UciWorker(kind).start()));
  return [first, ...rest.filter((r) => r.status === 'fulfilled').map((r) => r.value)];
}

export function workerCount() {
  const cores = navigator.hardwareConcurrency || 4;
  const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  return Math.max(1, Math.min(mobile ? 2 : 6, cores - 1));
}
