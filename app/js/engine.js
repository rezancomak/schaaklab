// Stockfish in een Web Worker, met een eenvoudige wachtrij. Op het web komt het engine-script van een publieke
// npm-CDN (de asm.js-build van stockfish.js: gewoon JavaScript, geen WebAssembly of extra downloads). Lukt de eerste
// bron niet, dan wordt de volgende geprobeerd. jsDelivr levert niets uit het pakket stockfish@19 (groter dan zijn
// limiet van 150 MB), dus Stockfish 19 komt van unpkg. In de desktopapp zit de 'lite' WebAssembly-build in de app.
// Scores worden teruggegeven vanuit wit gezien: {cp} of {mate}.
import { DESK } from './platform.js';
import { ENGINES } from './enginepool.js';

const SOURCES = [
  ['Stockfish 19', 'https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-asm.js'],
  ['Stockfish 10', 'https://cdn.jsdelivr.net/npm/stockfish@10.0.2/src/stockfish.asm.js'],
  ['Stockfish 10', 'https://unpkg.com/stockfish@10.0.2/src/stockfish.asm.js'],
];
const BOOT = `const S=${JSON.stringify(SOURCES)};let ok=0;
for(const [n,u] of S){try{importScripts(u);ok=1;postMessage('__engine '+n);break}catch(e){}}
if(!ok)postMessage('__engine_failed');`;

export class Engine {
  constructor() {
    this.name = 'Stockfish';
    this.maxDepth = 20;
    this.ready = false;
    this.failed = false;
    this.busy = false;
    this.job = null;      // lopende zoektocht
    this.pending = null;  // volgende zoektocht (vervangt elkaar)
    this.waiters = [];
    this.multipv = 1;
    this.listeners = new Set();
  }

  init() {
    if (this._init) return this._init;
    this._init = new Promise((resolve) => {
      try {
        if (DESK) { this.w = new Worker(ENGINES.lite.file); this.name = 'Stockfish 19'; this.maxDepth = 24; }
        else this.w = new Worker(URL.createObjectURL(new Blob([BOOT], { type: 'text/javascript' })));
      } catch (e) {
        this.failed = true; resolve(false); return;
      }
      const fail = () => { if (!this.ready) { this.failed = true; clearTimeout(t); resolve(false); } };
      const t = setTimeout(fail, 60000);
      this.w.onerror = fail;
      this.w.onmessage = (e) => {
        if (typeof e.data !== 'string') return;   // the WebAssembly build also reports its download progress
        const l = e.data;
        if (l.startsWith('__engine_failed')) return fail();
        if (l.startsWith('__engine ')) { this.name = l.slice(9); this.maxDepth = /10$/.test(this.name) ? 22 : 20; return; }
        this.line(l);
      };
      this.waitFor('uciok').then(() => {
        this.send('setoption name Hash value 32');
        this.send('setoption name UCI_ShowWDL value false');
        this.send('isready');
        return this.waitFor('readyok');
      }).then(() => { this.ready = true; clearTimeout(t); resolve(true); });
      this.send('uci');
    });
    return this._init;
  }

  send(cmd) { this.w && this.w.postMessage(cmd); }
  waitFor(token) { return new Promise((res) => this.waiters.push({ token, res })); }

  line(l) {
    for (let i = 0; i < this.waiters.length; i++) {
      if (l.startsWith(this.waiters[i].token)) { const w = this.waiters.splice(i, 1)[0]; w.res(l); i--; }
    }
    const j = this.job;
    if (!j) return;
    if (l.startsWith('info') && l.includes(' pv ') && l.includes(' score ')) {
      const t = l.split(' ');
      const k = t.includes('multipv') ? +t[t.indexOf('multipv') + 1] : 1;
      const d = +t[t.indexOf('depth') + 1];
      const si = t.indexOf('score');
      const kind = t[si + 1], val = +t[si + 2];
      if (t[si + 3] === 'lowerbound' || t[si + 3] === 'upperbound') return;
      const pv = t.slice(t.indexOf('pv') + 1);
      const sgn = j.white ? 1 : -1;
      const score = kind === 'mate' ? { mate: val * sgn } : { cp: val * sgn };
      j.lines[k - 1] = { depth: d, score, pv };
      if (k === 1) j.cur = d;
      if (k === Math.min(j.multipv, j.legal || 99) && j.onInfo && !j.stopped) j.onInfo(j.lines.filter(Boolean), d);
    } else if (l.startsWith('bestmove')) {
      const best = l.split(' ')[1];
      this.job = null;
      this.busy = false;
      if (!j.stopped && j.onDone) j.onDone(best, j.lines.filter(Boolean));
      if (j.resolve) j.resolve({ best, lines: j.lines.filter(Boolean) });
      this.next();
    }
  }

  next() {
    if (this.busy || !this.pending) return;
    const j = this.pending;
    this.pending = null;
    this.job = j;
    this.busy = true;
    if (j.multipv !== this.multipv) { this.send(`setoption name MultiPV value ${j.multipv}`); this.multipv = j.multipv; }
    if (j.skill !== undefined) this.send(`setoption name Skill Level value ${j.skill}`);
    else if (this.skillSet) this.send('setoption name Skill Level value 20');
    this.skillSet = j.skill !== undefined;
    this.send(`position fen ${j.fen}`);
    const lim = j.movetime ? `movetime ${j.movetime}` : j.depth ? `depth ${j.depth}` : 'infinite';
    this.send(`go ${lim}`);
  }

  // Start een analyse (vervangt een lopende). Retourneert een Promise met {best, lines}.
  analyze(fen, o = {}) {
    if (!this.ready) return Promise.resolve(null);
    const job = {
      fen, white: fen.split(' ')[1] === 'w', lines: [], cur: 0,
      multipv: o.multipv || 1, depth: o.depth, movetime: o.movetime, skill: o.skill, legal: o.legal,
      onInfo: o.onInfo, onDone: o.onDone,
    };
    const p = new Promise((res) => { job.resolve = res; });
    if (this.pending && this.pending.resolve) { this.pending.stopped = true; this.pending.resolve(null); }
    this.pending = job;
    if (this.busy && this.job) { this.job.stopped = true; this.send('stop'); } else this.next();
    return p;
  }

  stop() {
    if (this.pending) { this.pending.stopped = true; this.pending.resolve && this.pending.resolve(null); this.pending = null; }
    if (this.busy && this.job) { this.job.stopped = true; this.send('stop'); }
  }
}

export const engine = new Engine();
