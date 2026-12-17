// Interactive chessboard: drag and tap, animations, arrows, badges, promotion choice. With the right mouse
// button you draw arrows (drag) and colour squares (click); Shift, Ctrl and Alt pick other colours, the same
// drawing again takes it away and a left click clears them. When it is not your turn you can premove; dropping
// the king on its own rook castles.
const FILES = 'abcdefgh';
let boardIds = 0;
const arrowKey = (a) => `${a.from}${a.to} ${a.color || ''} ${a.opacity ?? ''} ${a.width || ''}`;
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Colours for drawing: arrows / squares, by modifier key.
const DRAW = {
  plain: { arrow: '#f0a032', sq: '#e2574a' },
  shift: { arrow: '#5ea33b', sq: '#5ea33b' },
  ctrl: { arrow: '#e2574a', sq: '#f0a032' },
  alt: { arrow: '#3d84d4', sq: '#3d84d4' },
};
const drawColor = (e) => (e.shiftKey ? DRAW.shift : e.ctrlKey || e.metaKey ? DRAW.ctrl : e.altKey ? DRAW.alt : DRAW.plain);
// Drawings belong to a position: placement, side to move, castling and en passant.
const posKey = (fen) => (fen ? fen.split(' ').slice(0, 4).join(' ') : '');
const noDrawing = () => ({ arrows: [], marks: new Map() });

export function parseFen(fen) {
  const map = new Map();
  const rows = fen.split(' ')[0].split('/');
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      map.set(FILES[f] + (8 - r), color + ch.toUpperCase());
      f++;
    }
  }
  return map;
}

export class Board {
  constructor(el, opts = {}) {
    this.el = el;
    this.orientation = opts.orientation || 'w';
    this.onMove = opts.onMove || (() => {});
    this.coords = opts.coords !== false;
    this.pos = new Map();
    this.pieces = new Map(); // sq -> element
    this.last = null; this.lastColor = null; this.checkSq = null;
    this.sel = null; this.dests = []; this.destsFn = null; this.movColor = null;
    this.arrowList = []; this.badgeMap = new Map(); this.markList = [];
    this.drawn = noDrawing(); this.drawnByPos = new Map(); this.drawing = null;   // drawn by hand
    this.preColor = null; this.pre = null;                                         // premoves
    el.classList.add('board');
    el.innerHTML = '<div class="sqs"></div><div class="mks" style="position:absolute;inset:0;pointer-events:none"></div><div class="pcs"></div><svg class="arrows" viewBox="0 0 100 100" preserveAspectRatio="none"></svg><div class="bdg" style="position:absolute;inset:0;pointer-events:none"></div>';
    this.sqsEl = el.querySelector('.sqs');
    this.mksEl = el.querySelector('.mks');
    this.pcsEl = el.querySelector('.pcs');
    this.svg = el.querySelector('svg.arrows');
    this.bdgEl = el.querySelector('.bdg');
    this.drawSquares();
    this.ro = new ResizeObserver(() => el.style.setProperty('--sq', (el.clientWidth / 8) + 'px'));
    this.ro.observe(el);
    this._down = this.down.bind(this); this._moveEv = this.pmove.bind(this); this._up = this.up.bind(this);
    el.addEventListener('pointerdown', this._down);
    el.addEventListener('pointermove', this._moveEv);
    el.addEventListener('pointerup', this._up);
    el.addEventListener('pointercancel', this._up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  destroy() { this.dead = true; this.pre = null; this.ro.disconnect(); this.el.replaceChildren(); }

  // ------------------------------------------------------------ geometrie
  rc(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return this.orientation === 'w' ? [7 - r, f] : [r, 7 - f];
  }
  sqAt(row, col) {
    if (row < 0 || row > 7 || col < 0 || col > 7) return null;
    return this.orientation === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
  }
  sqFromEvent(e) {
    const r = this.el.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left) / (r.width / 8));
    const row = Math.floor((e.clientY - r.top) / (r.height / 8));
    return this.sqAt(row, col);
  }
  place(node, sq) {
    const [row, col] = this.rc(sq);
    node.style.transform = `translate(${col * 100}%,${row * 100}%)`;
  }

  drawSquares() {
    let h = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = this.sqAt(row, col);
        const dark = (FILES.indexOf(sq[0]) + +sq[1]) % 2 === 0;
        let co = '';
        if (this.coords) {
          if (col === 0) co += `<span class="co r">${sq[1]}</span>`;
          if (row === 7) co += `<span class="co f">${sq[0]}</span>`;
        }
        h += `<div class="sq${dark ? ' d' : ''}">${co}</div>`;
      }
    }
    this.sqsEl.innerHTML = h;
  }

  orient(color) {
    if (color === this.orientation) return;
    this.orientation = color;
    this.drawSquares();
    for (const [sq, node] of this.pieces) this.place(node, sq);
    this.showPremove(false);
    this.renderMarks(); this.renderArrows(); this.renderBadges();
  }
  setCoords(on) { this.coords = on; this.drawSquares(); }

  // ------------------------------------------------------------ stelling
  set(fen, o = {}) {
    const k0 = posKey(this.fen), k1 = posKey(fen);
    if (k0 !== k1) this.keepDrawn(k0, k1);
    const next = parseFen(fen);
    const animate = o.animate !== false;
    const old = this.pieces;
    const nu = new Map();
    const leftovers = [];
    for (const [sq, node] of old) {
      if (next.get(sq) === node.dataset.p) {
        nu.set(sq, node);
        this.place(node, sq);
      } else leftovers.push([sq, node]);
    }
    const todo = [...next].filter(([sq]) => !nu.has(sq));
    // verplaatste stukken koppelen (dichtstbijzijnde van hetzelfde type)
    for (const [sq, p] of todo) {
      let bi = -1, bd = 99;
      const [r1, c1] = this.rc(sq);
      leftovers.forEach(([s, n], i) => {
        if (n.dataset.p !== p) return;
        const [r0, c0] = this.rc(s);
        const d = Math.abs(r0 - r1) + Math.abs(c0 - c1);
        if (d < bd) { bd = d; bi = i; }
      });
      let node;
      if (bi >= 0) {
        node = leftovers.splice(bi, 1)[0][1];
        const dropped = this._dropped && this._dropped.to === sq;
        node.classList.toggle('anim', animate && !dropped);
      } else {
        node = document.createElement('div');
        node.className = 'pc ' + p;
        node.dataset.p = p;
        this.pcsEl.appendChild(node);
      }
      this.place(node, sq);
      nu.set(sq, node);
    }
    for (const [, node] of leftovers) {
      if (animate) { node.classList.add('fade'); setTimeout(() => node.remove(), 200); } else node.remove();
    }
    this._dropped = null;
    this.pieces = nu;
    this.pos = next;
    this.fen = fen;
    if (this.pre) {
      if (next.get(this.pre.from) === this.pre.p) this.showPremove(false);
      else { const n = nu.get(this.pre.from); if (n) n.classList.remove('ghost'); this.pre = null; }   // the piece was taken
    }
    this.last = o.lastMove || null;
    this.lastColor = o.lastColor || null;
    this.checkSq = o.check || null;
    this.sel = null; this.dests = [];
    this.renderMarks();
  }

  // color: the side that may move now (null: nobody). A waiting premove of that side is played at once.
  movable(color, destsFn) {
    this.movColor = color; this.destsFn = destsFn;
    if (!color) { this.sel = null; this.dests = []; this.renderMarks(); return; }
    if (this.pre && this.pre.color === color) { const pre = this.pre, fen = this.fen; setTimeout(() => this.firePremove(pre, fen), 0); }
  }

  // ------------------------------------------------------------ premoves
  // color: the side that may premove while nobody may move (null: no premoves). One premove at a time; the
  // page cancels it when the position changes for another reason than the opponent's move.
  premovable(color) { this.preColor = color || null; }
  // The premoved piece is shown on its new square already (the king on its castling square), as on the big sites.
  setPremove(from, to, show) {
    this.cancelPremove();
    const p = this.pos.get(from);
    this.pre = p ? { from, to, show: show || to, p, color: p[0] } : null;
    this.showPremove(true);
    this.renderMarks();
  }
  showPremove(animate) {
    const pre = this.pre, node = pre && this.pieces.get(pre.from);
    if (!node) return;
    node.classList.toggle('anim', !!animate);
    node.classList.add('ghost');
    this.place(node, pre.show);
  }
  // back to where the piece really is (animate: slide back)
  unshowPremove(pre, animate = true) {
    const node = pre && this.pieces.get(pre.from);
    if (!node || node.dataset.p !== pre.p) return;
    node.classList.remove('ghost');
    node.classList.toggle('anim', animate);
    this.place(node, pre.from);
  }
  cancelPremove() {
    const pre = this.pre;
    if (!pre) return;
    this.pre = null;
    this.unshowPremove(pre);
    this.renderMarks();
  }
  firePremove(pre, fen) {
    if (this.dead || this.pre !== pre || this.fen !== fen) return;
    this.pre = null;
    const p = this.pos.get(pre.from);
    const d = p === pre.p && p[0] === this.movColor && this.destsFn ? this.destsFn(pre.from).find((x) => x.to === pre.to) : null;
    this.sel = null; this.dests = [];
    this.renderMarks();
    if (!d) { this.unshowPremove(pre); return; }   // no longer legal: dropped, the piece goes back
    const node = this.pieces.get(pre.from);
    if (node) node.classList.remove('ghost');      // it already stands where the move puts it
    this.onMove(pre.from, d.castle || pre.to, d.promo ? 'q' : undefined);
  }

  // ------------------------------------------------------------ drawing with the right mouse button
  keepDrawn(k0, k1) {
    const had = this.drawn.arrows.length > 0 || this.drawn.marks.size > 0;
    this.drawnByPos.delete(k0);
    if (k0 && had) {
      this.drawnByPos.set(k0, this.drawn);
      if (this.drawnByPos.size > 300) this.drawnByPos.delete(this.drawnByPos.keys().next().value);
    }
    const back = this.drawnByPos.get(k1);
    this.drawn = back || noDrawing();
    if (had || back) this.renderArrows();   // the squares are redrawn by set()
  }
  clearDrawn() {
    if (!this.drawn.arrows.length && !this.drawn.marks.size) return;
    this.drawn = noDrawing();
    this.renderArrows(); this.renderMarks();
  }
  toggleArrow(from, to, color) {
    const a = this.drawn.arrows, i = a.findIndex((x) => x.from === from && x.to === to);
    if (i >= 0 && a[i].color === color) a.splice(i, 1);
    else if (i >= 0) a[i] = { ...a[i], color };
    else a.push({ from, to, color, opacity: 0.8, width: 0.17 });
    this.renderArrows();
  }
  toggleMark(sq, color) {
    const m = this.drawn.marks;
    if (m.get(sq) === color) m.delete(sq); else m.set(sq, color);
    this.renderMarks();
  }

  // ------------------------------------------------------------ markeringen
  marks(list) { this.markList = list || []; this.renderMarks(); }
  renderMarks() {
    const out = [];
    const box = (sq, inner, style = '') => {
      const [row, col] = this.rc(sq);
      return `<div style="position:absolute;left:0;top:0;width:12.5%;height:12.5%;transform:translate(${col * 100}%,${row * 100}%);${style}">${inner}</div>`;
    };
    if (this.last) {
      const c = this.lastColor || 'var(--hl)';
      for (const sq of this.last) out.push(box(sq, `<div class="hl" style="background:${c}"></div>`));
    }
    for (const m of this.markList) out.push(box(m.sq, `<div class="hl" style="background:${m.color}"></div>`));
    for (const [sq, col] of this.drawn.marks) out.push(box(sq, `<div class="um" style="background:${esc(col)}"></div>`));
    if (this.pre) for (const sq of [this.pre.from, this.pre.show]) out.push(box(sq, '<div class="pm"></div>'));
    if (this.sel) out.push(box(this.sel, '<div class="hl" style="background:var(--hl)"></div>'));
    if (this.checkSq) out.push(box(this.checkSq, '<div class="check"></div>'));
    for (const d of this.dests) {
      if (d.hide) continue;   // castling by dropping the king on the rook: allowed, not shown
      out.push(box(d.to, `<div class="${this.pos.has(d.to) || d.ep ? 'ring' : 'dot'}${d.pre ? ' pre' : ''}"></div>`));
    }
    if (this.hoverSq) out.push(box(this.hoverSq, '<div class="hover"></div>'));
    this.mksEl.innerHTML = out.join('');
  }

  // Arrows: { from, to, color, opacity?, width? } (width in squares). Redrawn only when the list changes, so an
  // engine that reports the same best move many times a second does not restart the fade-in.
  arrows(list) {
    const next = list || [];
    const had = new Set(this.arrowList.map(arrowKey));
    if (next.length === this.arrowList.length && next.every((a) => had.has(arrowKey(a)))) return;
    this.arrowList = next;
    this.renderArrows(new Set(next.map(arrowKey).filter((k) => !had.has(k))));
  }
  // A slim round-capped shaft (a knight's move bends with a rounded corner) and a notched head, see-through,
  // with a faint shadow so it still reads on squares of its own colour. Arrows in `fresh` fade in.
  renderArrows(fresh = new Set()) {
    const u = 12.5, f = (v) => +v.toFixed(2);
    const ctr = (sq) => { const [r, c] = this.rc(sq); return [c * u + u / 2, r * u + u / 2]; };
    this.shadowId ||= `arrow-shadow-${++boardIds}`;
    const dr = this.drawing;
    const preview = dr && dr.to !== dr.from ? [{ from: dr.from, to: dr.to, color: dr.color.arrow, opacity: 0.55, width: 0.17 }] : [];
    const body = [...this.arrowList, ...this.drawn.arrows, ...preview].map((a) => {
      if (!a || !a.from || !a.to || a.from === a.to) return '';
      const [x0, y0] = ctr(a.from), [x1, y1] = ctr(a.to);
      const fx = Math.round(Math.abs(x1 - x0) / u), fy = Math.round(Math.abs(y1 - y0) / u);
      const corner = (fx === 1 && fy === 2) ? [x0, y1] : (fx === 2 && fy === 1) ? [x1, y0] : null;
      const [px, py] = corner || [x0, y0];
      const ang = Math.atan2(y1 - py, x1 - px), ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
      const w = (a.width || 0.15) * u, hl = 0.42 * u, hw = 0.34 * u;
      const bx = x1 - ux * hl, by = y1 - uy * hl;                  // back corners of the head lie on this line
      const kx = bx + ux * 0.1 * u, ky = by + uy * 0.1 * u;        // the notch, where the shaft ends
      const [qx, qy] = corner || [kx, ky];
      const s0 = Math.atan2(qy - y0, qx - x0);
      const sx = x0 + Math.cos(s0) * 0.16 * u, sy = y0 + Math.sin(s0) * 0.16 * u;
      let shaft = `M${f(sx)} ${f(sy)}`;
      if (corner) {
        const r = 0.3 * u, [cx, cy] = corner, d = Math.hypot(cx - sx, cy - sy) || 1;
        shaft += `L${f(cx - (cx - sx) / d * r)} ${f(cy - (cy - sy) / d * r)}Q${f(cx)} ${f(cy)} ${f(cx + ux * r)} ${f(cy + uy * r)}`;
      }
      shaft += `L${f(kx)} ${f(ky)}`;
      const head = `M${f(x1)} ${f(y1)}L${f(bx + nx * hw)} ${f(by + ny * hw)}L${f(kx)} ${f(ky)}L${f(bx - nx * hw)} ${f(by - ny * hw)}Z`;
      const col = esc(a.color || '#f08a4b');
      const op = Number.isFinite(a.opacity) ? a.opacity : 0.7;
      return `<g class="arw${fresh.has(arrowKey(a)) ? ' in' : ''}" opacity="${op}" filter="url(#${this.shadowId})">`
        + `<path d="${shaft}" fill="none" stroke="${col}" stroke-width="${f(w)}" stroke-linecap="round" stroke-linejoin="round"/>`
        + `<path d="${head}" fill="${col}" stroke="${col}" stroke-width=".5" stroke-linejoin="round"/></g>`;
    }).join('');
    this.svg.innerHTML = body && `<defs><filter id="${this.shadowId}" filterUnits="userSpaceOnUse" x="-5" y="-5" width="110" height="110">`
      + `<feDropShadow dx="0" dy=".25" stdDeviation=".35" flood-color="#000" flood-opacity=".16"/></filter></defs>${body}`;
  }

  badge(sq, html) {
    if (!html) this.badgeMap.delete(sq); else this.badgeMap.set(sq, html);
    this.renderBadges();
  }
  clearBadges() { this.badgeMap.clear(); this.renderBadges(); }
  renderBadges() {
    this.bdgEl.innerHTML = [...this.badgeMap].map(([sq, html]) => {
      const [row, col] = this.rc(sq);
      const left = Math.min((col + 1) * 12.5 - 1.6, 100 - 5.8);
      const top = Math.max(row * 12.5 - 2.2, 0);
      return `<div class="badge" style="left:${left}%;top:${top}%;transform:none">${html.replace('class="ci"', 'style="width:100%;height:100%"')}</div>`;
    }).join('');
  }

  // ------------------------------------------------------------ invoer
  // The moves a piece has now: real ones when its side may move, premoves while the opponent is to move.
  canTouch(p) { return !!p && ((this.movColor && p[0] === this.movColor) || (!this.movColor && this.preColor && p[0] === this.preColor)); }
  destsFor(sq) {
    const p = this.pos.get(sq);
    if (!this.canTouch(p)) return [];
    if (this.movColor) return this.destsFn ? this.destsFn(sq) : [];
    return premoveDests(this.pos, sq, this.fen);
  }
  select(sq) {
    this.sel = sq;
    this.dests = sq ? this.destsFor(sq) : [];
    this.renderMarks();
  }
  down(e) {
    if (this.promoOpen) return;
    if (e.button === 2) { this.drawStart(e); return; }
    if (e.button !== undefined && e.button > 0) return;
    const sq = this.sqFromEvent(e);
    if (!sq) return;
    this.clearDrawn();   // a left click wipes what was drawn
    const p = this.pos.get(sq);
    if (this.sel && this.dests.some((d) => d.to === sq)) {
      e.preventDefault();
      this.tryMove(this.sel, sq);
      return;
    }
    if (this.canTouch(p)) {
      e.preventDefault();
      if (this.pre && this.pre.from === sq) this.cancelPremove();   // picking the piece up again starts over
      const wasSel = this.sel === sq;
      this.select(sq);
      const node = this.pieces.get(sq);
      const r = this.el.getBoundingClientRect();
      this.drag = { sq, node, x: e.clientX, y: e.clientY, moved: false, wasSel, rect: r };
      try { this.el.setPointerCapture(e.pointerId); } catch { /* ok */ }
      return;
    }
    if (this.sel) this.select(null);
    this.cancelPremove();
  }
  drawStart(e) {
    const sq = this.sqFromEvent(e);
    if (!sq) return;
    e.preventDefault();
    if (this.pre) { this.cancelPremove(); return; }   // a right click takes a premove back
    if (this.drag) this.dropDrag();
    this.drawing = { from: sq, to: sq, color: drawColor(e), id: e.pointerId };
    try { this.el.setPointerCapture(e.pointerId); } catch { /* ok */ }
  }
  // a drag that ends without a move: the piece goes back
  dropDrag() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    d.node.classList.remove('drag');
    if (this.hoverSq) this.hoverSq = null;
    if (this.pieces.get(d.sq) === d.node) { d.node.classList.add('anim'); this.place(d.node, d.sq); }
    this.select(null);
  }
  pmove(e) {
    const dr = this.drawing;
    if (dr) {
      if (e.pointerId !== dr.id) return;
      const sq = this.sqFromEvent(e);
      if (sq && sq !== dr.to) { dr.to = sq; this.renderArrows(); }
      return;
    }
    const d = this.drag;
    if (!d) return;
    if (e.buttons & 2) { this.dropDrag(); return; }   // right button during a drag: cancel it
    const dist = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (!d.moved && dist < 4) return;
    d.moved = true;
    const s = d.rect.width / 8;
    d.node.classList.add('drag');
    d.node.classList.remove('anim');
    const x = e.clientX - d.rect.left - s / 2, y = e.clientY - d.rect.top - s / 2;
    d.node.style.transform = `translate(${x}px,${y}px) scale(1.08)`;
    const hs = this.sqFromEvent(e);
    if (hs !== this.hoverSq) { this.hoverSq = hs; this.renderMarks(); }
  }
  up(e) {
    const dr = this.drawing;
    if (dr && e.pointerId === dr.id) {
      this.drawing = null;
      const to = e.type === 'pointercancel' ? null : this.sqFromEvent(e) || dr.to;
      if (!to) this.renderArrows();
      else if (to === dr.from) { this.renderArrows(); this.toggleMark(dr.from, dr.color.sq); }
      else this.toggleArrow(dr.from, to, dr.color.arrow);
      return;
    }
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.node.classList.remove('drag');
    if (this.hoverSq) { this.hoverSq = null; this.renderMarks(); }
    if (this.pieces.get(d.sq) !== d.node) return;   // the piece was taken while it was being dragged
    if (!d.moved) {
      if (d.wasSel) this.select(null);
      return;
    }
    const to = this.sqFromEvent(e);
    // the position may have changed during the drag (the opponent moved): ask again what this piece can do
    const dests = this.destsFor(d.sq);
    if (to && to !== d.sq && dests.some((x) => x.to === to)) {
      this.dests = dests;
      this.place(d.node, to);
      this.tryMove(d.sq, to, true);
    } else {
      d.node.classList.add('anim');
      this.place(d.node, d.sq);
    }
  }

  tryMove(from, to, dropped = false) {
    const opts = this.dests.filter((d) => d.to === to);
    if (!opts.length) return;
    if (opts[0].pre) {   // not your turn yet: keep it as a premove
      this.sel = null; this.dests = [];
      this.setPremove(from, to, opts[0].castle);
      return;
    }
    const real = opts[0].castle || to;   // the king dropped on its rook castles
    if (dropped) this._dropped = { from, to };
    if (opts.some((d) => d.promo)) {
      this.promote(from, real);
      return;
    }
    this.sel = null; this.dests = []; this.renderMarks();
    this.onMove(from, real);
  }

  promote(from, to) {
    const color = this.pos.get(from)[0];
    const [row, col] = this.rc(to);
    const top = row === 0;
    const wrap = document.createElement('div');
    const shade = document.createElement('div');
    shade.className = 'shade';
    wrap.className = 'promo';
    wrap.style.left = col * 12.5 + '%';
    wrap.style[top ? 'top' : 'bottom'] = '0';
    const order = ['Q', 'N', 'R', 'B'];
    const items = order.map((p) => `<button type="button" class="pi-${color}${p}" data-p="${p.toLowerCase()}" aria-label="Promote to ${{ Q: 'queen', N: 'knight', R: 'rook', B: 'bishop' }[p]}"></button>`);
    const x = '<button type="button" class="x" data-p="" aria-label="Cancel">✕</button>';
    wrap.innerHTML = top ? items.join('') + x : x + items.reverse().join('');
    this.promoOpen = true;
    const close = (p) => {
      this.promoOpen = false; wrap.remove(); shade.remove();
      this.sel = null; this.dests = []; this.renderMarks();
      if (p) this.onMove(from, to, p);
      else this.set(this.fen, { lastMove: this.last, lastColor: this.lastColor, check: this.checkSq, animate: false });
    };
    wrap.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
    wrap.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) close(b.dataset.p); });
    shade.addEventListener('pointerdown', (e) => { e.stopPropagation(); close(''); });
    this.el.appendChild(shade);
    this.el.appendChild(wrap);
  }
}

// The squares a piece can move to, from chess.js. Castling also works by dropping the king on its own rook
// (an extra, unmarked destination that stands for the king's real castling square).
export function destsFrom(chess, from) {
  const out = [];
  for (const m of chess.moves({ square: from, verbose: true })) {
    if (!out.some((x) => x.to === m.to)) out.push({ to: m.to, promo: !!m.promotion, ep: m.flags.includes('e') });
    if (m.flags.includes('k') || m.flags.includes('q')) {
      const rook = (m.flags.includes('k') ? 'h' : 'a') + m.from[1];
      if (!out.some((x) => x.to === rook)) out.push({ to: rook, castle: m.to, hide: true });
    }
  }
  return out;
}

// Premoves: where a piece might go after the opponent's move, by how it moves, whatever stands in the way.
// A square with one of your own pieces counts too (it may be taken first: then you take back). Whether the
// premove is legal is checked when it is played.
export function premoveDests(pos, from, fen = '') {
  const p = pos.get(from);
  if (!p) return [];
  const color = p[0], type = p[1];
  const f = FILES.indexOf(from[0]), r = +from[1] - 1;
  const out = [];
  const add = (ff, rr, extra) => {
    if (ff < 0 || ff > 7 || rr < 0 || rr > 7 || (ff === f && rr === r)) return;
    const sq = FILES[ff] + (rr + 1);
    if (!out.some((d) => d.to === sq)) out.push({ to: sq, pre: true, ...extra });
  };
  if (type === 'P') {
    const dir = color === 'w' ? 1 : -1, promo = r + dir === (color === 'w' ? 7 : 0);
    add(f, r + dir, { promo });
    if (r === (color === 'w' ? 1 : 6)) add(f, r + 2 * dir);
    add(f - 1, r + dir, { promo }); add(f + 1, r + dir, { promo });
  } else if (type === 'N') {
    for (const [a, b] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) add(f + a, r + b);
  } else if (type === 'K') {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) add(f + a, r + b);
    const home = color === 'w' ? 0 : 7, rights = fen.split(' ')[2] || '';
    if (r === home && f === 4) {
      if (rights.includes(color === 'w' ? 'K' : 'k') && pos.get('h' + (home + 1)) === color + 'R') { add(6, home); add(7, home, { hide: true, castle: 'g' + (home + 1) }); }
      if (rights.includes(color === 'w' ? 'Q' : 'q') && pos.get('a' + (home + 1)) === color + 'R') { add(2, home); add(0, home, { hide: true, castle: 'c' + (home + 1) }); }
    }
  } else {
    const straight = [[1, 0], [-1, 0], [0, 1], [0, -1]], diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const dirs = type === 'R' ? straight : type === 'B' ? diag : [...straight, ...diag];
    for (const [a, b] of dirs) for (let k = 1; k < 8; k++) add(f + a * k, r + b * k);
  }
  return out;
}
