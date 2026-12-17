// Games list with search and filters.
import { $, esc, fmtDate, num, ICON, SPEED } from './util.js';
import { oppName, oppRating, myAcc, family } from './profile.js';

const RES = { W: '+', L: '−', D: '½' };
const RES_NAME = { W: 'Won', L: 'Lost', D: 'Draw' };

export function renderGames(el, ctx) {
  ctx.setTitle('Games');
  const f = ctx.state.gameFilter || (ctx.state.gameFilter = { q: '', res: '', speed: '', limit: 60 });
  el.innerHTML = `<div class="pad wrap">
    <div class="g-top"><input class="search" id="g-q" type="search" placeholder="Opponent or opening" value="${esc(f.q)}" aria-label="Search games by opponent or opening">
      <button type="button" class="btn primary sm" id="g-add">${ICON.plus}<span>Import</span></button></div>
    <div class="chips" id="g-chips"></div>
    <div class="glist" id="g-list" role="list"></div>
    <div id="g-more" class="g-more"></div>
  </div>`;
  const chips = () => {
    $('#g-chips', el).innerHTML = [['', 'All'], ['W', 'Won'], ['L', 'Lost'], ['D', 'Draw']].map(([k, l]) => `<button type="button" class="chip" data-res="${k}" aria-pressed="${f.res === k}">${l}</button>`).join('') +
      ['rapid', 'blitz', 'bullet'].filter((s) => ctx.games.some((g) => g.sp === s)).map((s) => `<button type="button" class="chip" data-speed="${s}" aria-pressed="${f.speed === s}">${SPEED[s]}</button>`).join('') +
      `<button type="button" class="chip" data-res="err" aria-pressed="${f.res === 'err'}">With blunders</button>`;
  };
  const list = () => {
    const q = f.q.trim().toLowerCase();
    let gs = ctx.games.slice().reverse().filter((g) => (!f.speed || g.sp === f.speed) &&
      (!f.res || (f.res === 'err' ? g.err.some((e) => e[1] === 'U' && (e[0] % 2 === 0) === (g.c === 'w')) : g.o === f.res)) &&
      (!q || oppName(g).toLowerCase().includes(q) || (g.op || '').toLowerCase().includes(q)));
    const total = gs.length;
    gs = gs.slice(0, f.limit);
    $('#g-list', el).innerHTML = gs.map((g) => {
      const bl = g.err.filter((e) => (e[0] % 2 === 0) === (g.c === 'w') && e[1] === 'U').length;
      return `<button type="button" class="gi" data-id="${esc(g.id)}" role="listitem">
        <span class="res ${g.o}" aria-label="${RES_NAME[g.o]}">${RES[g.o]}</span>
        <span class="gi-m"><span class="who"><i class="side ${g.c}" aria-label="${g.c === 'w' ? 'White' : 'Black'}"></i>${esc(oppName(g))} <span class="faint">${oppRating(g)}</span></span>
        <span class="sub">${fmtDate(g.d)} · ${SPEED[g.sp] || esc(g.sp)} · ${esc(family(g.op))}</span></span>
        <span class="acc">${num(myAcc(g))}<small>${bl ? bl + ' blunder' + (bl > 1 ? 's' : '') : 'accuracy'}</small></span>
      </button>`;
    }).join('') || '<div class="empty">No games found.</div>';
    $('#g-more', el).innerHTML = total > f.limit ? `<button type="button" class="btn sm" id="g-more-b">Show more (${total - f.limit})</button>` : `<span class="small faint">${total} games</span>`;
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.id) ctx.go('review-' + b.dataset.id, { summary: true });
    else if (b.dataset.res !== undefined) { f.res = f.res === b.dataset.res ? '' : b.dataset.res; f.limit = 60; chips(); list(); }
    else if (b.dataset.speed) { f.speed = f.speed === b.dataset.speed ? '' : b.dataset.speed; f.limit = 60; chips(); list(); }
    else if (b.id === 'g-more-b') { f.limit += 100; list(); }
    else if (b.id === 'g-add') ctx.go('import');
  });
  $('#g-q', el).addEventListener('input', (e) => { f.q = e.target.value; f.limit = 60; list(); });
  chips(); list();
  return null;
}
