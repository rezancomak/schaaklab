// Analysis board with Stockfish in the browser; you can also play against the computer.
import { Chess } from './chesslib.js';
import { Board, destsFrom } from './board.js';
import { $, esc, ICON, sanHtml, sfx, paintEval, scoreToEv, fmtEval, toast, fitBoard, PAL } from './util.js';
import { lineSans } from './v_review.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function renderAnalysis(el, ctx, opts = {}) {
  const S = ctx.store.st.settings;
  const A = ctx.state.analysis && !opts.fen ? ctx.state.analysis : (ctx.state.analysis = {
    start: opts.fen || START, moves: [], idx: 0, orient: opts.orientation || 'w', engineOn: true, play: false, level: 8, from: opts.from || null,
  });
  ctx.setTitle('Analysis', A.from ? 'review-' + (A.from.id ?? A.from.idx) : null);

  el.innerHTML = `<div class="stage">
    <div class="bcol">
      <div class="evalh mob" id="an-evh"><i style="width:50%"></i><b></b></div>
      <div class="bwrap"><div class="evalv" id="an-evv"><i style="height:50%"></i><b class="top"></b><b class="bot"></b></div><div id="an-board" style="flex:1"></div></div>
    </div>
    <div class="side">
      <div class="eng"><button type="button" class="sw" role="switch" id="an-eng" aria-checked="${A.engineOn}" aria-label="Stockfish on or off"></button><span id="an-st">Stockfish</span></div>
      <div class="lines" id="an-lines"></div>
      <div class="mlist wrapd" id="an-moves"></div>
      <div class="navbar" id="an-nav">
        <button type="button" class="tb" data-a="first" aria-label="Start position">${ICON.first}<span>Start</span></button>
        <button type="button" class="tb" data-a="prev" aria-label="Previous move">${ICON.prev}<span>Back</span></button>
        <button type="button" class="tb" data-a="flip">${ICON.flip}<span>Flip</span></button>
        <button type="button" class="tb" data-a="play" aria-pressed="${A.play}">${ICON.robot}<span>Play</span></button>
        <button type="button" class="tb" data-a="io">${ICON.copy}<span>FEN/PGN</span></button>
        <button type="button" class="btn primary" data-a="next" style="min-width:110px">Forward</button>
      </div>
      <div class="an-x">
        <div class="row" id="an-lvl" ${A.play ? '' : 'hidden'}><label for="an-level" class="small">Computer strength</label><input id="an-level" type="range" min="0" max="20" value="${A.level}" class="grow" style="--v:${A.level * 5}%"><b id="an-lv">${A.level}</b></div>
        ${A.from ? `<button type="button" class="btn sm" data-a="back" style="margin-top:8px">${ICON.back.replace('width="26" height="26"', 'width="20" height="20"')} Back to game</button>` : ''}
      </div>
    </div>
  </div>`;
  const board = new Board($('#an-board', el), { orientation: A.orient, coords: S.coords, onMove });
  const unfit = fitBoard($('.bwrap', el), () => ['#an-evh', '.eng', '#an-lines', '#an-moves', '#an-nav'].map((q) => $(q, el)), 280);
  let token = 0;

  // Early on Stockfish changes its mind several times a second. The arrow only moves to a new best move
  // once that move has stayed on top for HOLD ms and at a deeper depth too (or for LONG ms while one
  // depth takes long), and straight away when the search is finished.
  const HOLD = 700, LONG = 2000;
  let shown = null, cand = null, candAt = 0, candDepth = 0, waitT = 0;
  const showArrow = (b) => {
    clearTimeout(waitT);
    shown = b;
    board.arrows([{ from: b.slice(0, 2), to: b.slice(2, 4), color: PAL.accent, opacity: 0.65 }]);
  };
  function bestArrow(b, depth, my, final = false) {
    if (my !== token || !b || b.length < 4) return;
    if (final) { if (b !== shown) showArrow(b); return; }
    const now = performance.now();
    if (b !== cand) { cand = b; candAt = now; candDepth = depth; }
    clearTimeout(waitT);
    if (b === shown) return;
    const wait = Math.max(0, (depth > candDepth ? HOLD : LONG) - (now - candAt));
    waitT = setTimeout(() => { if (my === token && cand === b) showArrow(b); }, wait);
  }
  function clearArrow() { clearTimeout(waitT); shown = cand = null; board.arrows([]); }

  const fenAt = (i) => (i === 0 ? A.start : A.moves[i - 1].fen);
  function checkSq(c) {
    if (!c.inCheck()) return null;
    for (const row of c.board()) for (const x of row) if (x && x.type === 'k' && x.color === c.turn()) return x.square;
    return null;
  }

  // afterEngine: the position changed because the computer moved, so a premove waiting for that is kept
  function draw(animate = true, afterEngine = false) {
    const fen = fenAt(A.idx);
    const c = new Chess(fen);
    const lm = A.idx > 0 ? [A.moves[A.idx - 1].from, A.moves[A.idx - 1].to] : null;
    board.set(fen, { lastMove: lm, check: checkSq(c), animate });
    const human = !A.play || c.turn() === A.orient;
    if (!afterEngine || c.isGameOver()) board.cancelPremove();
    board.movable(c.isGameOver() || !human ? null : c.turn(), (sq) => destsFrom(c, sq));
    board.premovable(A.play && !human && !c.isGameOver() ? A.orient : null);   // while the computer thinks
    clearArrow();
    // move list
    const ml = $('#an-moves', el);
    const startNo = +(A.start.split(' ')[5] || 1), blackFirst = A.start.split(' ')[1] === 'b';
    ml.innerHTML = A.moves.map((m, i) => {
      const ply = i + (blackFirst ? 1 : 0);
      const no = startNo + Math.floor(ply / 2);
      return (ply % 2 === 0 ? `<span class="no">${no}.</span>` : i === 0 ? `<span class="no">${no}…</span>` : '') + `<button type="button" data-i="${i + 1}" aria-current="${A.idx === i + 1}">${sanHtml(m.san, m.color)}</button>`;
    }).join('') || '<span class="small faint" style="padding:6px 4px">Make a move on the board.</span>';
    if (c.isGameOver()) {
      $('#an-lines', el).innerHTML = `<div class="ln"><span class="s">${c.isCheckmate() ? (c.turn() === 'w' ? '0-1' : '1-0') : '½-½'}</span><span class="p">${c.isCheckmate() ? 'Checkmate' : 'Draw'}</span></div>`;
      paintEval($('#an-evh', el), $('#an-evv', el), c.isCheckmate() ? (c.turn() === 'w' ? '0-1' : '1-0') : 0, A.orient);
      return;
    }
    analyse(fen, c);
  }

  async function analyse(fen, c) {
    const my = ++token;
    const linesEl = $('#an-lines', el);
    if (!A.engineOn) { ctx.engine.stop(); linesEl.innerHTML = ''; $('#an-st', el).textContent = 'Stockfish off'; return; }
    if (!ctx.engine.ready) {
      $('#an-st', el).textContent = ctx.engine.failed ? 'Stockfish could not load in this browser' : 'Loading Stockfish…';
      const ok = await ctx.engine.init();
      if (my !== token) return;
      if (!ok) { $('#an-st', el).textContent = 'Stockfish could not load in this browser'; return; }
    }
    const engineTurn = A.play && c.turn() !== A.orient;
    if (engineTurn) {
      $('#an-st', el).textContent = 'Computer is thinking…';
      const r = await ctx.engine.analyze(fen, { movetime: 350 + A.level * 60, skill: A.level });
      if (my !== token || !r || !r.best || r.best === '(none)') return;
      setTimeout(() => { if (my === token) applyMove(r.best.slice(0, 2), r.best.slice(2, 4), r.best[4], true); }, 150);
      return;
    }
    const legal = c.moves().length;
    $('#an-st', el).textContent = `${ctx.engine.name} · depth 0`;
    ctx.engine.analyze(fen, {
      multipv: Math.min(3, legal), depth: ctx.engine.maxDepth, legal,
      onInfo: (lines, d) => {
        if (my !== token) return;
        $('#an-st', el).textContent = `${ctx.engine.name} · depth ${d}`;
        paintEval($('#an-evh', el), $('#an-evv', el), scoreToEv(lines[0].score), A.orient);
        linesEl.innerHTML = lines.map((l) => {
          const ev = scoreToEv(l.score);
          const neg = typeof ev === 'string' ? ev.startsWith('#-') : ev < 0;
          const sans = lineSans(fen, l.pv, 10).map(([s, col]) => sanHtml(s, col)).join(' ');
          return `<div class="ln"><span class="s${neg ? ' neg' : ''}">${fmtEval(ev)}</span><span class="p">${sans}</span></div>`;
        }).join('');
        bestArrow(lines[0].pv[0], d, my);
      },
      onDone: (best, lines) => bestArrow(lines[0]?.pv[0] || best, 0, my, true),
    });
  }

  function applyMove(from, to, promo, byEngine = false) {
    const c = new Chess(fenAt(A.idx));
    let m;
    try { m = c.move({ from, to, promotion: promo || 'q' }); } catch { draw(false); return; }
    (m.captured ? sfx.capture : c.inCheck() ? sfx.check : sfx.move)();
    A.moves = A.moves.slice(0, A.idx);
    A.moves.push({ san: m.san, from: m.from, to: m.to, uci: m.from + m.to + (m.promotion || ''), fen: c.fen(), color: m.color });
    A.idx++;
    draw(true, byEngine);
  }
  function onMove(from, to, promo) { applyMove(from, to, promo); }

  function io() {
    const c = new Chess(A.start);
    for (const m of A.moves.slice(0, A.idx)) c.move({ from: m.from, to: m.to, promotion: m.uci[4] });
    const m = document.getElementById('modal');
    m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="io-h">
      <div class="sheet-h"><h2 id="io-h">FEN and PGN</h2><button type="button" class="ib" id="io-x" aria-label="Close">${ICON.close}</button></div>
      <label class="small muted" for="io-fen">FEN of this position</label><textarea class="io" id="io-fen" spellcheck="false">${esc(fenAt(A.idx))}</textarea>
      <label class="small muted" for="io-pgn">Moves (PGN)</label><textarea class="io" id="io-pgn" spellcheck="false">${esc(c.pgn())}</textarea>
      <div class="row wrap gap sheet-f"><button type="button" class="btn sm" id="io-copy">${ICON.copy} Copy FEN</button><button type="button" class="btn sm" id="io-load">Load FEN or PGN</button><button type="button" class="btn sm" id="io-new">New board</button><button type="button" class="btn primary sm" id="io-close" style="margin-left:auto">Done</button></div></div>`;
    m.hidden = false;
    const close = () => { m.hidden = true; m.replaceChildren(); };
    m.onclick = (e) => {
      if (e.target === m || e.target.id === 'io-close' || e.target.closest('#io-x')) return close();
      if (e.target.closest('#io-copy')) navigator.clipboard?.writeText(fenAt(A.idx)).then(() => toast('FEN copied'), () => toast('Copying did not work'));
      if (e.target.closest('#io-new')) { Object.assign(A, { start: START, moves: [], idx: 0, from: null }); close(); draw(false); }
      if (e.target.closest('#io-load')) {
        const fen = $('#io-fen').value.trim(), pgn = $('#io-pgn').value.trim();
        try {
          if (pgn && pgn !== c.pgn()) {
            const g = new Chess(); g.loadPgn(pgn);
            const hist = g.history({ verbose: true });
            const s = new Chess(hist.length ? hist[0].before : g.fen());
            A.start = s.fen(); A.moves = hist.map((h) => ({ san: h.san, from: h.from, to: h.to, uci: h.from + h.to + (h.promotion || ''), fen: h.after, color: h.color })); A.idx = A.moves.length;
          } else { new Chess(fen); A.start = fen; A.moves = []; A.idx = 0; }
          A.from = null; close(); draw(false);
        } catch (err) { toast('That FEN or PGN is not valid'); }
      }
    };
    m.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.i) { A.idx = +b.dataset.i; draw(true); return; }
    const a = b.dataset.a;
    if (b.id === 'an-eng') { A.engineOn = !A.engineOn; b.setAttribute('aria-checked', A.engineOn); draw(false); }
    else if (a === 'first') { A.idx = 0; draw(true); }
    else if (a === 'prev') { A.idx = Math.max(0, A.idx - (A.play ? 2 : 1)); draw(true); }
    else if (a === 'next') { A.idx = Math.min(A.moves.length, A.idx + 1); draw(true); }
    else if (a === 'flip') { A.orient = A.orient === 'w' ? 'b' : 'w'; board.orient(A.orient); draw(false); }
    else if (a === 'play') { A.play = !A.play; b.setAttribute('aria-pressed', A.play); $('#an-lvl', el).hidden = !A.play; toast(A.play ? `You play ${A.orient === 'w' ? 'White' : 'Black'} against Stockfish` : 'Analysis mode'); draw(false); }
    else if (a === 'io') io();
    else if (a === 'back' && A.from) ctx.go('review-' + (A.from.id ?? A.from.idx), { ply: A.from.ply });
  });
  $('#an-level', el).addEventListener('input', (e) => { A.level = +e.target.value; e.target.style.setProperty('--v', A.level * 5 + '%'); $('#an-lv', el).textContent = A.level; });
  const onKey = (e) => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') { A.idx = Math.max(0, A.idx - 1); draw(true); }
    else if (e.key === 'ArrowRight') { A.idx = Math.min(A.moves.length, A.idx + 1); draw(true); }
  };
  document.addEventListener('keydown', onKey);
  draw(false);
  return () => { token++; clearTimeout(waitT); document.removeEventListener('keydown', onKey); unfit(); board.destroy(); };
}
