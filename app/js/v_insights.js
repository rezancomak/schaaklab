// Insights: the weakness profile as a dashboard (filters: month, speed, colour).
import { $, esc, ICON, CLS, CLS_ORDER, clsIcon, ETYPE, THEME, TERM, SPEED, num, pct, plural, monthName, monthShort, fmtDate, toast } from './util.js';
import { mountInstallCard } from './desktop.js';
import { computeProfile, filterGames, MOTIF_KEYS, fmtPts, myRating } from './profile.js';

const PHASE = { o: 'Opening', m: 'Middlegame', e: 'Endgame' };
const SPEED_ORDER = ['rapid', 'blitz', 'bullet', 'daily'];
// Each speed keeps its own colour slot, whatever the filter shows (colour follows the entity).
const SERIES = { rapid: 'var(--s1)', blitz: 'var(--s2)', bullet: 'var(--s3)', daily: 'var(--s4)' };
const CLOCK_LEFT = ['More than 50%', '25–50%', '10–25%', 'Under 10%'];
const CLOCK_SPENT = ['Under 2 s', '2–5 s', '5–15 s', '15–45 s', 'Over 45 s'];

// One horizontal bar: label, track with a bar (the highlighted row in the accent), value.
const hb = (label, frac, value, hi = false, title = '') =>
  `<div class="hb${hi ? ' hi' : ''}"${title ? ` title="${esc(title)}"` : ''}><span class="hb-l">${label}</span><span class="hb-t"><i style="width:${(Math.max(0, Math.min(1, frac || 0)) * 100).toFixed(1)}%"></i></span><span class="hb-v">${value}</span></div>`;

export function renderInsights(el, ctx) {
  ctx.setTitle('Insights');
  const f = ctx.state.insightFilter || (ctx.state.insightFilter = { month: '', speed: '', color: '' });
  const months = [...new Set(ctx.games.map((g) => g.d.slice(0, 7)))].sort();
  const speeds = SPEED_ORDER.filter((s) => ctx.games.some((g) => g.sp === s));
  const lg = ctx.games[ctx.games.length - 1];
  const user = lg ? (lg.c === 'w' ? lg.w : lg.b) : 'You';
  const m0 = months[0], m1 = months[months.length - 1];
  const span = !m0 ? '' : m0 === m1 ? `${monthName(+m0.slice(5))} ${m0.slice(0, 4)}`
    : m0.slice(0, 4) === m1.slice(0, 4) ? `${monthShort(+m0.slice(5))} – ${monthShort(+m1.slice(5))} ${m1.slice(0, 4)}`
      : `${monthShort(+m0.slice(5))} ${m0.slice(0, 4)} – ${monthShort(+m1.slice(5))} ${m1.slice(0, 4)}`;

  function draw() {
    const games = filterGames(ctx.games, f);
    const P = (!f.month && !f.speed && !f.color) ? ctx.profile : computeProfile(games);
    const st = ctx.store.st;
    const top = P.weak.slice(0, 3);
    const latest = {};
    for (const g of ctx.games) latest[g.sp] = myRating(g);
    const perGame = (x) => (P.n ? x / P.n : 0);
    const etypes = Object.entries(P.etypeLost).sort((a, b) => b[1] - a[1]);
    const errTot = etypes.reduce((a, [, v]) => a + v, 0) || 1;
    const big = etypes[0];
    const due = ctx.puzzles.filter((p) => st.box[p.id] && st.box[p.id][2] > 0 && st.box[p.id][1] <= Date.now()).length;
    const local = ctx.storage && ctx.storage.mode === 'local';

    // tactical chances, worst first
    const motifs = MOTIF_KEYS.filter((k) => P.motif[k] && P.motif[k].opp >= 3 && !['quietMove', 'sacrifice'].includes(k))
      .sort((a, b) => P.motif[a].found / P.motif[a].opp - P.motif[b].found / P.motif[b].opp);
    const phaseAcc = ['o', 'm', 'e'].map((k) => (P.phase[k].m ? P.phase[k].acc / P.phase[k].m : null));
    const lowPhase = phaseAcc.indexOf(Math.min(...phaseAcc.filter((x) => x !== null)));
    const rate = (b) => (b.m ? b.err / b.m : 0);
    const maxLeft = Math.max(...P.clockFrac.map(rate)), maxSpent = Math.max(...P.spent.map(rate));
    const scaleLeft = Math.max(0.05, maxLeft * 1.15), scaleSpent = Math.max(0.05, maxSpent * 1.15);
    const allowed = Object.entries(P.allowed).filter(([k]) => !['quietMove', 'advancedPawn'].includes(k)).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const losses = Object.entries(P.lossTerm).sort((a, b) => b[1] - a[1]);
    const clsTot = Math.max(1, Object.values(P.cls).reduce((a, b) => a + b, 0));
    const engines = {};
    for (const g of games) { const k = g.eng ? `${g.eng}${g.nodes ? ` at ${Math.round(g.nodes / 1000)}k nodes` : ''}` : 'Stockfish'; engines[k] = (engines[k] || 0) + 1; }

    el.innerHTML = `<div class="pad wrap ins">
      <header class="ins-head">
        <div class="avatar" aria-hidden="true">${esc((user[0] || '?').toUpperCase())}</div>
        <div class="ins-who">
          <h2>${esc(user)}</h2>
          <p class="small muted">${plural(ctx.games.length, 'game')}${span ? ` · ${span}` : ''}</p>
          <p class="small ratings">${SPEED_ORDER.filter((k) => latest[k]).map((k) => `<span class="nw">${SPEED[k]} <b>${latest[k]}</b></span>`).join('<span class="sep">·</span>')}</p>
        </div>
        <button type="button" class="btn sm add-g" data-go="import">${ICON.plus}<span>Import games</span></button>
      </header>
      <div id="dk-slot"></div>
      ${local ? `<p class="small store-note warn">${esc(ctx.storage.note())}</p>` : ''}
      <div class="filters" role="group" aria-label="Filter games">
        <select id="f-month" aria-label="Month"><option value="">All months</option>${months.map((m) => `<option value="${m}"${f.month === m ? ' selected' : ''}>${monthName(+m.slice(5))} ${m.slice(0, 4)}</option>`).join('')}</select>
        <select id="f-speed" aria-label="Time control"><option value="">All time controls</option>${speeds.map((s) => `<option value="${s}"${f.speed === s ? ' selected' : ''}>${SPEED[s]}</option>`).join('')}</select>
        <select id="f-color" aria-label="Colour"><option value="">White and Black</option><option value="w"${f.color === 'w' ? ' selected' : ''}>As White</option><option value="b"${f.color === 'b' ? ' selected' : ''}>As Black</option></select>
      </div>
      ${!P.n ? '<div class="card sec empty">No games match these filters.</div>' : `

      <section class="kpis" aria-label="Key figures">
        <div class="kpi"><span class="kpi-l">Score</span><b>${pct(P.score)}</b><span class="kpi-s">${P.W} won · ${P.D} drawn · ${P.L} lost</span></div>
        <div class="kpi"><span class="kpi-l">Accuracy</span><b>${num(P.avgAcc)}</b><span class="kpi-s">average per game</span></div>
        <div class="kpi"><span class="kpi-l">Blunders</span><b>${num(perGame(P.blunders), 2)}</b><span class="kpi-s">per game</span></div>
        <div class="kpi"><span class="kpi-l">Puzzle rating</span><b>${st.rating}</b><span class="kpi-s">${st.played ? `${st.solved} of ${st.played} solved` : 'no puzzles played yet'}</span></div>
      </section>

      <section class="card sec">
        <h2>Where your points go</h2>
        ${big ? `<p class="lead"><b>${esc(ETYPE[big[0]].name)}</b> cost you the most: ${Math.round(big[1] / errTot * 100)}% of all the winning chances you gave away with mistakes, ${fmtPts(big[1])} over ${plural(P.n, 'game')}. Each mistake counts by how much winning chance it cost.</p>
        <div class="hbars">${etypes.map(([k, v], i) => hb(esc(ETYPE[k].name), v / big[1], `${Math.round(v / errTot * 100)}%`, i === 0, `${P.etype[k]} mistakes · ${fmtPts(v)}`)).join('')}</div>`
          : '<p class="lead">No mistakes found in these games.</p>'}
      </section>

      <section class="sec">
        <h2>Train your weaknesses</h2>
        <p class="lead">Ranked by what they cost you. The puzzles come from your own games.</p>
        ${top.length ? `<div class="weak">${top.map((w, i) => `<article class="card wk">
          <div class="wk-t"><span class="wk-n" aria-label="Number ${i + 1}">${i + 1}</span><h3>${esc(w.title)}</h3></div>
          <p>${w.text}</p>
          <div class="meter" role="img" aria-label="Severity ${Math.round(Math.min(1, w.meter) * 100)}%"><i style="width:${Math.round(Math.min(1, w.meter) * 100)}%"></i></div>
          ${w.theme ? `<button type="button" class="btn sm" data-train="${esc(w.theme)}" data-kind="${esc(w.kind || '')}">${ICON.puzzle.replace('width="24" height="24"', 'width="18" height="18"')}Train this</button>` : '<p class="small muted">No puzzles for this one: keep an eye on it in your next games.</p>'}
        </article>`).join('')}</div>` : '<p class="muted">Not enough games yet to find patterns. Import more games to see your weaknesses.</p>'}
        <div class="row wrap gap sec-acts"><button type="button" class="btn primary" data-go="puzzles">Start training</button>${due ? `<button type="button" class="btn" data-review="1">Review (${due})</button>` : ''}</div>
      </section>

      <div class="grid2">
        <section class="card sec">
          <h2>Tactical chances</h2>
          <p class="lead">Moments when only one move won: how often you found it.</p>
          <div class="hbars">${motifs.map((k, i) => { const m = P.motif[k]; return hb(esc(THEME[k]), m.found / m.opp, `${Math.round(m.found / m.opp * 100)}% <small>${m.found}/${m.opp}</small>`, i === 0); }).join('') || '<p class="muted">Not enough data yet.</p>'}
          ${P.defense.opp ? hb('<b>Defence</b>', P.defense.found / P.defense.opp, `${Math.round(P.defense.found / P.defense.opp * 100)}% <small>${P.defense.found}/${P.defense.opp}</small>`) : ''}</div>
        </section>

        <section class="card sec">
          <h2>Accuracy by phase</h2>
          <p class="lead">Average move accuracy, and mistakes (mistakes, misses and blunders) per 100 moves.</p>
          <div class="hbars">${['o', 'm', 'e'].map((k, i) => hb(PHASE[k], (phaseAcc[i] || 0) / 100, phaseAcc[i] === null ? '–' : `${num(phaseAcc[i], 0)}%`, i === lowPhase)).join('')}</div>
          <table class="tbl"><thead><tr><th>Phase</th><th class="n">Moves</th><th class="n">Mistakes /100</th><th class="n">Points lost</th></tr></thead><tbody>${['o', 'm', 'e'].map((k) => { const p = P.phase[k]; return `<tr><td>${PHASE[k]}</td><td class="n">${p.m}</td><td class="n">${num(p.m ? p.err / p.m * 100 : 0, 1)}</td><td class="n">${num(p.lost, 1)}</td></tr>`; }).join('')}</tbody></table>
        </section>

        <section class="card sec">
          <h2>The clock and your mistakes</h2>
          <p class="lead">Chance of a mistake per move, by the share of your time left. Only positions that were still open (15–85% winning chance) count.</p>
          <div class="hbars">${CLOCK_LEFT.map((l, i) => { const r = rate(P.clockFrac[i]); return hb(l, r / scaleLeft, pct(r, 1), r === maxLeft && r > 0, `${P.clockFrac[i].m} moves`); }).join('')}</div>
          <h3 class="sub">By time spent on the move</h3>
          <p class="small muted">You think longest in hard positions, so long thinks naturally go wrong more often. Watch out for fast moves that still go wrong.</p>
          <div class="hbars">${CLOCK_SPENT.map((l, i) => { const r = rate(P.spent[i]); return hb(`${l} <small>${P.spent[i].m}</small>`, r / scaleSpent, pct(r, 1), r === maxSpent && r > 0, `${P.spent[i].m} moves`); }).join('')}</div>
        </section>

        <section class="card sec">
          <h2>What you allowed</h2>
          <p class="lead">After your mistake: which motif your opponent could use.</p>
          <div class="hbars">${allowed.map(([k, n], i, arr) => hb(esc(THEME[k]), n / arr[0][1], `${n}×`, i === 0)).join('') || '<p class="muted">Nothing found.</p>'}</div>
          <p class="note">Won positions converted: <b>${P.conv.n ? pct(P.conv.won / P.conv.n) : '–'}</b> (${P.conv.won}/${P.conv.n}) · lost positions saved: <b>${P.comeback.n ? pct(P.comeback.saved / P.comeback.n) : '–'}</b> (${P.comeback.saved}/${P.comeback.n})</p>
        </section>
      </div>

      <section class="card sec">
        <div class="sec-h"><h2>Rating</h2><div class="legend" id="rt-leg"></div></div>
        <div class="chart-box" id="rt-box"><svg id="rt-chart" class="chart" role="img" aria-label="Your rating over time"></svg><div class="tip" id="rt-tip" hidden></div></div>
        <details class="tview"><summary>Show as table</summary><div id="rt-tbl" class="tbl-wrap"></div></details>
      </section>

      <div class="grid2">
        ${['w', 'b'].map((c) => {
          const rows = Object.entries(P.openings[c]).sort((a, b) => b[1].n - a[1].n).slice(0, 7);
          return `<section class="card sec"><h2>Openings as ${c === 'w' ? 'White' : 'Black'}</h2>
            ${rows.length ? `<table class="tbl"><thead><tr><th>Opening</th><th class="n">Games</th><th class="n">Score</th><th class="n">Accuracy</th></tr></thead><tbody>
            ${rows.map(([name, o]) => `<tr><td>${esc(name)}</td><td class="n">${o.n}</td><td class="n">${pct(o.pts / o.n)}</td><td class="n">${o.accN ? num(o.acc / o.accN, 0) : '–'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No games.</p>'}</section>`;
        }).join('')}
        <section class="card sec">
          <h2>How you lost</h2>
          <div class="hbars">${losses.map(([k, n], i, arr) => hb(esc(TERM[k] || k), n / arr[0][1], String(n), i === 0)).join('') || '<p class="muted">No losses in these games.</p>'}</div>
        </section>
        <section class="card sec">
          <h2>Your moves</h2>
          <table class="tbl cls"><tbody>${CLS_ORDER.map((k) => `<tr><td>${clsIcon(k)}${CLS[k].name}</td><td class="n">${P.cls[k] || 0}</td><td class="n">${pct((P.cls[k] || 0) / clsTot, 1)}</td></tr>`).join('')}</tbody></table>
        </section>
      </div>
      <p class="note">Method: every position is analysed by Stockfish (${Object.entries(engines).map(([k, n]) => `${esc(k)}: ${plural(n, 'game')}`).join(', ')}). Winning chance follows the lichess formula and game accuracy the lichess algorithm. Puzzles are checked again, deeper, for a single solution.</p>`}
    </div>`;

    $('#f-month', el).onchange = (e) => { f.month = e.target.value; draw(); };
    $('#f-speed', el).onchange = (e) => { f.speed = e.target.value; draw(); };
    $('#f-color', el).onchange = (e) => { f.color = e.target.value; draw(); };
    const box = $('#rt-box', el);
    if (box) {
      box.addEventListener('pointermove', hover);
      box.addEventListener('pointerdown', hover);
      box.addEventListener('pointerleave', unhover);
    }
    drawRating(games);
    mountInstallCard($('#dk-slot', el), toast);
  }

  // ------------------------------------------------------------ rating chart (line per time control, crosshair tooltip)
  let chart = null;
  function drawRating(games) {
    const svg = $('#rt-chart', el);
    if (!svg) return;
    const series = {};
    for (const g of games) (series[g.sp] ||= []).push({ t: Date.parse(`${g.d}T${g.t || '12:00'}:00Z`), r: myRating(g), d: g.d });
    const keys = SPEED_ORDER.filter((k) => series[k] && series[k].length);
    const all = keys.flatMap((k) => series[k]);
    if (!all.length) { svg.innerHTML = ''; return; }
    const w = svg.clientWidth || 600, h = w < 480 ? 200 : 240;
    const labels = keys.length > 1 && w >= 520;
    const pl = 40, pr = labels ? 62 : 12, pt = 12, pb = 26;
    const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
    const rs = all.map((p) => p.r);
    const r0 = Math.floor((Math.min(...rs) - 20) / 50) * 50, r1 = Math.ceil((Math.max(...rs) + 20) / 50) * 50;
    const X = (t) => pl + (t1 > t0 ? (t - t0) / (t1 - t0) : 0.5) * (w - pl - pr);
    const Y = (r) => pt + (1 - (r - r0) / (r1 - r0)) * (h - pt - pb);
    const step = r1 - r0 > 600 ? 200 : r1 - r0 > 300 ? 100 : 50;
    let grid = '';
    for (let r = r0; r <= r1; r += step) grid += `<line x1="${pl}" x2="${w - pr}" y1="${Y(r)}" y2="${Y(r)}" class="grid"/><text x="${pl - 8}" y="${Y(r) + 4}" text-anchor="end" class="ax">${r}</text>`;
    const mo = new Date(t0); mo.setUTCDate(1); mo.setUTCHours(0, 0, 0, 0);
    if (mo.getTime() < t0) mo.setUTCMonth(mo.getUTCMonth() + 1);
    let lastX = -99;
    for (const d = new Date(mo); d.getTime() <= t1; d.setUTCMonth(d.getUTCMonth() + 1)) {
      const x = X(d.getTime());
      if (x - lastX < 44) continue;
      lastX = x;
      grid += `<line x1="${x}" x2="${x}" y1="${h - pb}" y2="${h - pb + 4}" class="axis"/><text x="${x}" y="${h - 8}" text-anchor="middle" class="ax">${monthShort(d.getUTCMonth() + 1)}</text>`;
    }
    grid += `<line x1="${pl}" x2="${w - pr}" y1="${h - pb}" y2="${h - pb}" class="axis"/>`;
    const lines = keys.map((k) => {
      const s = series[k];
      if (s.length === 1) return `<circle cx="${X(s[0].t)}" cy="${Y(s[0].r)}" r="4" style="fill:${SERIES[k]}"/>`;
      return `<polyline points="${s.map((p) => `${X(p.t).toFixed(1)},${Y(p.r).toFixed(1)}`).join(' ')}" fill="none" style="stroke:${SERIES[k]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }).join('');
    // names at the line ends, pushed apart where they would overlap
    let names = '';
    if (labels) {
      const ends = keys.map((k) => { const p = series[k][series[k].length - 1]; return { k, x: X(p.t), y: Y(p.r) }; }).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
      names = ends.map((e) => `<text x="${w - pr + 8}" y="${e.y + 4}" class="dl">${SPEED[e.k]}</text>`).join('');
    }
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.style.height = h + 'px';
    svg.innerHTML = grid + lines + names + '<g id="rt-hov"></g>';
    $('#rt-leg', el).innerHTML = keys.length > 1 ? keys.map((k) => `<span><i style="background:${SERIES[k]}"></i>${SPEED[k]}</span>`).join('') : '';
    chart = { series, keys, X, Y, t0, t1, pl, pr, w, h, pt, pb };
    // table view: the last rating of each month per time control
    const byMonth = {};
    for (const k of keys) for (const p of series[k]) (byMonth[p.d.slice(0, 7)] ||= {})[k] = p.r;
    $('#rt-tbl', el).innerHTML = `<table class="tbl"><thead><tr><th>Month</th>${keys.map((k) => `<th class="n">${SPEED[k]}</th>`).join('')}</tr></thead><tbody>${Object.keys(byMonth).sort().map((m) => `<tr><td>${monthName(+m.slice(5))} ${m.slice(0, 4)}</td>${keys.map((k) => `<td class="n">${byMonth[m][k] ?? '–'}</td>`).join('')}</tr>`).join('')}</tbody></table><p class="small muted">The rating after your last game of each month.</p>`;
  }

  function hover(e) {
    const svg = $('#rt-chart', el), tip = $('#rt-tip', el);
    if (!chart || !svg || !tip) return;
    const box = svg.getBoundingClientRect();
    const x = (e.clientX - box.left) * (chart.w / box.width);
    if (x < chart.pl - 8 || x > chart.w - chart.pr + 8) { unhover(); return; }
    // the nearest game in time, then every time control's rating at that moment
    let best = null;
    for (const k of chart.keys) for (const p of chart.series[k]) { const dx = Math.abs(chart.X(p.t) - x); if (!best || dx < best.dx) best = { dx, p }; }
    if (!best) return;
    const t = best.p.t, cx = chart.X(t);
    const rows = [];
    let dots = `<line x1="${cx}" x2="${cx}" y1="${chart.pt}" y2="${chart.h - chart.pb}" class="xh"/>`;
    for (const k of chart.keys) {
      let q = null;
      for (const p of chart.series[k]) { if (p.t <= t) q = p; else break; }
      if (!q) continue;
      rows.push(`<div><i style="background:${SERIES[k]}"></i>${SPEED[k]}<b>${q.r}</b></div>`);
      dots += `<circle cx="${chart.X(q.t)}" cy="${chart.Y(q.r)}" r="4.5" class="hdot" style="fill:${SERIES[k]}"/>`;
    }
    $('#rt-hov', el).innerHTML = dots;
    tip.innerHTML = `<div class="tip-d">${fmtDate(best.p.d)}</div>${rows.join('')}`;
    tip.hidden = false;
    const px = cx * (box.width / chart.w), tw = tip.offsetWidth;
    tip.style.left = (px + 12 + tw > box.width ? px - 12 - tw : px + 12) + 'px';
    tip.style.top = '8px';
  }
  function unhover() {
    const tip = $('#rt-tip', el), g = $('#rt-hov', el);
    if (tip) tip.hidden = true;
    if (g) g.innerHTML = '';
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.train) ctx.go('puzzles', { theme: b.dataset.train, type: ['allowed', 'missed', 'defense'].includes(b.dataset.kind) ? b.dataset.kind : null });
    else if (b.dataset.go) ctx.go(b.dataset.go, { theme: null });
    else if (b.dataset.review) { ctx.state.puzzleSel = { mode: 'review', theme: null, type: null }; ctx.go('puzzles'); }
  });
  let lastW = 0;
  const ro = new ResizeObserver(() => { const s = $('#rt-chart', el); if (s && Math.abs(s.clientWidth - lastW) > 4) { lastW = s.clientWidth; unhover(); drawRating(filterGames(ctx.games, f)); } });
  draw();
  ro.observe(document.getElementById('view')); // el itself has no box (display: contents)
  return () => ro.disconnect();
}
