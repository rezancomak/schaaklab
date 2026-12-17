// Compact schaakbord met dezelfde regels én dezelfde details als python-chess (standaardschaak):
// zetvolgorde, en-passant in FEN alleen als hij legaal is, rokaderechten, SAN-ontleding.
// Wordt gebruikt om nieuw geïmporteerde partijen precies zo te analyseren als de Python-pipeline.
// Velden: a1 = 0 … h8 = 63. Kleur: true = wit.

export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
export const WHITE = true, BLACK = false;
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const SYM = ' pnbrqk';
export const sqFile = (s) => s & 7;
export const sqRank = (s) => s >> 3;
export const square = (f, r) => r * 8 + f;
export const sqName = (s) => 'abcdefgh'[s & 7] + (1 + (s >> 3));
export const parseSq = (n) => (n.charCodeAt(0) - 97) + 8 * (n.charCodeAt(1) - 49);

// ------------------------------------------------------------------ tabellen
const N_OFF = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const K_OFF = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const D_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const R_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const steps = (s, offs) => {
  const out = [];
  for (const [df, dr] of offs) {
    const f = (s & 7) + df, r = (s >> 3) + dr;
    if (f >= 0 && f < 8 && r >= 0 && r < 8) out.push(r * 8 + f);
  }
  return out.sort((a, b) => a - b);
};
const KNIGHT_ATT = [], KING_ATT = [], PAWN_ATT = [[], []]; // PAWN_ATT[1] = wit, [0] = zwart
const RAYS = []; // RAYS[s] = [{dir, sqs: [...] naar buiten}]
for (let s = 0; s < 64; s++) {
  KNIGHT_ATT.push(steps(s, N_OFF));
  KING_ATT.push(steps(s, K_OFF));
  PAWN_ATT[1].push(steps(s, [[-1, 1], [1, 1]]));
  PAWN_ATT[0].push(steps(s, [[-1, -1], [1, -1]]));
  const rays = [];
  for (const [df, dr] of [...D_DIRS, ...R_DIRS]) {
    const sqs = [];
    let f = (s & 7) + df, r = (s >> 3) + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) { sqs.push(r * 8 + f); f += df; r += dr; }
    rays.push({ diag: df !== 0 && dr !== 0, sqs });
  }
  RAYS.push(rays);
}
export const KING_ATTACKS = KING_ATT;
// between(a, b): velden strikt tussen a en b (oplopend), leeg als ze niet op één lijn liggen.
// ray(a, b): de volledige lijn door a en b, van rand tot rand (oplopend), leeg als niet op één lijn.
const BETWEEN = new Array(64 * 64), LINE = new Array(64 * 64);
for (let a = 0; a < 64; a++) {
  for (let b = 0; b < 64; b++) {
    BETWEEN[a * 64 + b] = [];
    LINE[a * 64 + b] = [];
    if (a === b) continue;
    const df = Math.sign((b & 7) - (a & 7)), dr = Math.sign((b >> 3) - (a >> 3));
    const fa = a & 7, ra = a >> 3, fb = b & 7, rb = b >> 3;
    const aligned = fa === fb || ra === rb || Math.abs(fa - fb) === Math.abs(ra - rb);
    if (!aligned) continue;
    const btw = [];
    for (let f = fa + df, r = ra + dr; f !== fb || r !== rb; f += df, r += dr) btw.push(r * 8 + f);
    BETWEEN[a * 64 + b] = btw.sort((x, y) => x - y);
    const line = [];
    let f = fa, r = ra;
    while (f - df >= 0 && f - df < 8 && r - dr >= 0 && r - dr < 8) { f -= df; r -= dr; }
    for (; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) line.push(r * 8 + f);
    LINE[a * 64 + b] = line.sort((x, y) => x - y);
  }
}
export const between = (a, b) => BETWEEN[a * 64 + b];
export const ray = (a, b) => LINE[a * 64 + b];

// ------------------------------------------------------------------ zetten
export class Move {
  constructor(from, to, promotion = 0) { this.from = from; this.to = to; this.promotion = promotion; }
  uci() { return sqName(this.from) + sqName(this.to) + (this.promotion ? SYM[this.promotion] : ''); }
  equals(m) { return !!m && m.from === this.from && m.to === this.to && m.promotion === this.promotion; }
  static fromUci(u) {
    if (typeof u !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) throw new Error('ongeldige uci: ' + u);
    return new Move(parseSq(u.slice(0, 2)), parseSq(u.slice(2, 4)), u.length > 4 ? SYM.indexOf(u[4]) : 0);
  }
}

// ------------------------------------------------------------------ bord
export class Board {
  constructor(fen = START_FEN) {
    this.sq = new Int8Array(64); // 0 leeg, +type wit, -type zwart
    this.turn = WHITE;
    this.castling = 0;           // bits: 1 = K (h1), 2 = Q (a1), 4 = k (h8), 8 = q (a8)
    this.ep = -1;                // ep-veld na elke dubbele pionzet (zoals python-chess), anders -1
    this.halfmove = 0;
    this.fullmove = 1;
    this.stack = [];
    if (fen) this.setFen(fen);
  }

  setFen(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error('ongeldige fen: ' + fen);
    const [placement, turn, cast, ep, hm, fm] = parts;
    this.sq.fill(0);
    const rows = placement.split('/');
    if (rows.length !== 8) throw new Error('ongeldige fen: ' + fen);
    for (let i = 0; i < 8; i++) {
      let f = 0;
      const r = 7 - i;
      for (const ch of rows[i]) {
        if (/[1-8]/.test(ch)) f += +ch;
        else {
          const t = SYM.indexOf(ch.toLowerCase());
          if (t < 1 || f > 7) throw new Error('ongeldige fen: ' + fen);
          this.sq[r * 8 + f] = ch === ch.toUpperCase() ? t : -t;
          f++;
        }
      }
      if (f !== 8) throw new Error('ongeldige fen: ' + fen);
    }
    this.turn = turn !== 'b';
    // rokade zoals python-chess na clean_castling_rights: alleen geldig met koning op e1/e8 en toren in de hoek
    let c = 0;
    if (cast !== '-') {
      if (cast.includes('K')) c |= 1;
      if (cast.includes('Q')) c |= 2;
      if (cast.includes('k')) c |= 4;
      if (cast.includes('q')) c |= 8;
    }
    this.castling = c;
    this._cleanCastling();
    this.ep = ep && ep !== '-' ? parseSq(ep) : -1;
    this.halfmove = hm !== undefined ? parseInt(hm, 10) || 0 : 0;
    this.fullmove = fm !== undefined ? Math.max(1, parseInt(fm, 10) || 1) : 1;
    this.stack = [];
  }

  _cleanCastling() {
    let c = this.castling;
    if (this.sq[4] !== KING || this._kingCount(WHITE) !== 1) c &= ~3;
    if (this.sq[60] !== -KING || this._kingCount(BLACK) !== 1) c &= ~12;
    if (this.sq[7] !== ROOK) c &= ~1;
    if (this.sq[0] !== ROOK) c &= ~2;
    if (this.sq[63] !== -ROOK) c &= ~4;
    if (this.sq[56] !== -ROOK) c &= ~8;
    this.castling = c;
  }

  _kingCount(color) {
    const k = color ? KING : -KING;
    let n = 0;
    for (let s = 0; s < 64; s++) if (this.sq[s] === k) n++;
    return n;
  }

  copy() {
    const b = new Board(null);
    b.sq.set(this.sq);
    b.turn = this.turn; b.castling = this.castling; b.ep = this.ep;
    b.halfmove = this.halfmove; b.fullmove = this.fullmove;
    return b;
  }

  // ---------------------------------------------------------------- stukken
  pieceTypeAt(s) { const v = this.sq[s]; return v > 0 ? v : -v; }        // 0 = leeg
  colorAt(s) { const v = this.sq[s]; return v === 0 ? null : v > 0; }
  pieceAt(s) { const v = this.sq[s]; return v === 0 ? null : { type: v > 0 ? v : -v, color: v > 0 }; }
  removePieceAt(s) { this.sq[s] = 0; }
  isColor(s, color) { const v = this.sq[s]; return color ? v > 0 : v < 0; }
  occupiedCo(color) { const out = []; for (let s = 0; s < 64; s++) if (this.isColor(s, color)) out.push(s); return out; }
  pieces(type, color) { const v = color ? type : -type; const out = []; for (let s = 0; s < 64; s++) if (this.sq[s] === v) out.push(s); return out; }
  pieceList() { const out = []; for (let s = 0; s < 64; s++) if (this.sq[s]) out.push(s); return out; }

  // python-chess: unieke koning, anders null
  king(color) {
    const k = color ? KING : -KING;
    let found = null;
    for (let s = 63; s >= 0; s--) if (this.sq[s] === k) { if (found !== null) return null; found = s; }
    return found;
  }

  // ---------------------------------------------------------------- aanvallen
  // velden aangevallen door het stuk op s (oplopend); leeg als het veld leeg is
  attacks(s) {
    const v = this.sq[s];
    if (!v) return [];
    const t = v > 0 ? v : -v;
    if (t === PAWN) return PAWN_ATT[v > 0 ? 1 : 0][s];
    if (t === KNIGHT) return KNIGHT_ATT[s];
    if (t === KING) return KING_ATT[s];
    const out = [];
    for (const r of RAYS[s]) {
      if (r.diag ? (t === ROOK) : (t === BISHOP)) continue;
      for (const x of r.sqs) { out.push(x); if (this.sq[x]) break; }
    }
    return out.sort((a, b) => a - b);
  }

  // stukken van `color` die veld s aanvallen (oplopend)
  attackers(color, s) {
    const out = [];
    const sgn = color ? 1 : -1;
    for (const x of KNIGHT_ATT[s]) if (this.sq[x] === sgn * KNIGHT) out.push(x);
    for (const x of KING_ATT[s]) if (this.sq[x] === sgn * KING) out.push(x);
    for (const x of PAWN_ATT[color ? 0 : 1][s]) if (this.sq[x] === sgn * PAWN) out.push(x);
    for (const r of RAYS[s]) {
      for (const x of r.sqs) {
        const v = this.sq[x];
        if (!v) continue;
        if (v * sgn > 0) {
          const t = v > 0 ? v : -v;
          if (t === QUEEN || (r.diag ? t === BISHOP : t === ROOK)) out.push(x);
        }
        break;
      }
    }
    return out.sort((a, b) => a - b);
  }

  isAttackedBy(color, s) {
    const sgn = color ? 1 : -1;
    for (const x of KNIGHT_ATT[s]) if (this.sq[x] === sgn * KNIGHT) return true;
    for (const x of KING_ATT[s]) if (this.sq[x] === sgn * KING) return true;
    for (const x of PAWN_ATT[color ? 0 : 1][s]) if (this.sq[x] === sgn * PAWN) return true;
    for (const r of RAYS[s]) {
      for (const x of r.sqs) {
        const v = this.sq[x];
        if (!v) continue;
        if (v * sgn > 0) {
          const t = v > 0 ? v : -v;
          if (t === QUEEN || (r.diag ? t === BISHOP : t === ROOK)) return true;
        }
        break;
      }
    }
    return false;
  }

  checkers() {
    const k = this.king(this.turn);
    return k === null ? [] : this.attackers(!this.turn, k);
  }
  isCheck() {
    const k = this.king(this.turn);
    return k !== null && this.isAttackedBy(!this.turn, k);
  }

  // python-chess pin(): de volledige lijn koning–penner als het stuk gepend is, anders null (= alle velden)
  pinRay(color, s) {
    const k = this.king(color);
    if (k === null) return null;
    const fk = k & 7, rk = k >> 3, fs = s & 7, rs = s >> 3;
    let kind = null;
    if (fk === fs) kind = 'file';
    else if (rk === rs) kind = 'rank';
    else if (Math.abs(fk - fs) === Math.abs(rk - rs)) kind = 'diag';
    if (!kind || k === s) return null;
    // kandidaten: vijandelijke lange-afstandsstukken op dezelfde soort lijn(en) door de koning, hoogste veld eerst
    const enemy = !color;
    const snipers = [];
    for (let x = 63; x >= 0; x--) {
      if (x === k || !this.isColor(x, enemy)) continue;
      const t = this.pieceTypeAt(x);
      const fx = x & 7, rx = x >> 3;
      let on = false;
      if (kind === 'file') on = fx === fk && (t === ROOK || t === QUEEN);
      else if (kind === 'rank') on = rx === rk && (t === ROOK || t === QUEEN);
      else on = Math.abs(fx - fk) === Math.abs(rx - rk) && (t === BISHOP || t === QUEEN);
      if (on) snipers.push(x);
    }
    for (const x of snipers) {
      const btw = BETWEEN[x * 64 + k];
      if (!btw.includes(s)) continue;
      let ok = true;
      for (const y of btw) if (y !== s && this.sq[y]) { ok = false; break; }
      if (ok) return LINE[k * 64 + x];
    }
    return null;
  }
  isPinned(color, s) { return this.pinRay(color, s) !== null; }

  // ---------------------------------------------------------------- zetgeneratie (volgorde als python-chess)
  _pseudo(out) {
    const us = this.turn;
    const sgn = us ? 1 : -1;
    // stukken behalve pionnen (incl. koning), hoogste veld eerst, doelvelden hoogste eerst
    for (let s = 63; s >= 0; s--) {
      const v = this.sq[s] * sgn;
      if (v <= 0 || v === PAWN) continue;
      const att = this.attacks(s);
      for (let i = att.length - 1; i >= 0; i--) {
        const t = att[i];
        if (this.sq[t] * sgn > 0) continue;
        out.push(new Move(s, t));
      }
    }
    // rokade: koningsvleugel eerst (toren op het hoogste veld)
    this._castling(out);
    // pionslagen
    const promoRank = us ? 7 : 0;
    for (let s = 63; s >= 0; s--) {
      if (this.sq[s] !== sgn * PAWN) continue;
      const att = PAWN_ATT[us ? 1 : 0][s];
      for (let i = att.length - 1; i >= 0; i--) {
        const t = att[i];
        if (this.sq[t] * sgn >= 0) continue;
        if ((t >> 3) === promoRank) for (const p of [QUEEN, ROOK, BISHOP, KNIGHT]) out.push(new Move(s, t, p));
        else out.push(new Move(s, t));
      }
    }
    // enkele en dubbele pionzetten (doelveld hoogste eerst)
    const fwd = us ? 8 : -8;
    const singles = [], doubles = [];
    for (let s = 0; s < 64; s++) {
      if (this.sq[s] !== sgn * PAWN) continue;
      const t = s + fwd;
      if (t < 0 || t > 63 || this.sq[t]) continue;
      singles.push(t);
      const t2 = t + fwd;
      const r2 = t2 >> 3;
      if (t2 >= 0 && t2 < 64 && !this.sq[t2] && (us ? (r2 === 2 || r2 === 3) : (r2 === 5 || r2 === 4))) doubles.push(t2);
    }
    singles.sort((a, b) => b - a);
    for (const t of singles) {
      const s = t - fwd;
      if ((t >> 3) === promoRank) for (const p of [QUEEN, ROOK, BISHOP, KNIGHT]) out.push(new Move(s, t, p));
      else out.push(new Move(s, t));
    }
    doubles.sort((a, b) => b - a);
    // python-chess: double_moves = single_moves << 8 & ~occupied & (rang 3|4): via enkele zet vanaf elk veld
    for (const t of doubles) out.push(new Move(t - 2 * fwd, t));
    this._epMoves(out);
    return out;
  }

  _epMoves(out) {
    const ep = this.ep;
    if (ep < 0 || this.sq[ep]) return;
    const us = this.turn, sgn = us ? 1 : -1;
    const needRank = us ? 4 : 3;
    const caps = PAWN_ATT[us ? 0 : 1][ep]; // velden van waaruit een pion van ons ep aanvalt
    for (let i = caps.length - 1; i >= 0; i--) {
      const s = caps[i];
      if (this.sq[s] === sgn * PAWN && (s >> 3) === needRank) out.push(new Move(s, ep));
    }
  }

  _castling(out) {
    const us = this.turn;
    const k = us ? 4 : 60;
    if (this.sq[k] !== (us ? KING : -KING)) return;
    const bits = us ? [[1, 7], [2, 0]] : [[4, 63], [8, 56]];
    const them = !us;
    for (const [bit, rook] of bits) {
      if (!(this.castling & bit)) continue;
      if (this.sq[rook] !== (us ? ROOK : -ROOK)) continue;
      const kingside = rook > k;
      const kTo = kingside ? k + 2 : k - 2, rTo = kingside ? k + 1 : k - 1;
      // alle velden tussen koning en toren plus doelvelden leeg (behalve koning/toren zelf)
      const lo = Math.min(k, rook, kTo, rTo), hi = Math.max(k, rook, kTo, rTo);
      let blocked = false;
      for (let x = lo; x <= hi; x++) if (x !== k && x !== rook && this.sq[x]) { blocked = true; break; }
      if (blocked) continue;
      // koning mag niet in, door of naar schaak
      const path = kingside ? [k, k + 1, k + 2] : [k, k - 1, k - 2];
      const saveK = this.sq[k], saveR = this.sq[rook];
      this.sq[k] = 0;
      let attacked = false;
      for (const x of path.slice(0, 2)) if (this.isAttackedBy(them, x)) { attacked = true; break; }
      if (!attacked) {
        this.sq[rook] = 0; this.sq[rTo] = saveR;
        attacked = this.isAttackedBy(them, kTo);
        this.sq[rTo] = 0; this.sq[rook] = saveR;
      }
      this.sq[k] = saveK;
      if (!attacked) out.push(new Move(k, kTo));
    }
  }

  // Laat de zet de eigen koning heel? (zet tijdelijk uitvoeren op de stukkenarray)
  _isSafe(m) {
    const us = this.turn, sgn = us ? 1 : -1;
    const v = this.sq[m.from];
    const capT = this.sq[m.to];
    let epSq = -1, epV = 0;
    if ((v === PAWN || v === -PAWN) && m.to === this.ep && !capT && ((m.to - m.from) & 1)) {
      epSq = m.to - 8 * sgn; epV = this.sq[epSq]; this.sq[epSq] = 0;
    }
    // rokade: generatie heeft de velden al gecontroleerd; koning staat op het doelveld
    this.sq[m.from] = 0;
    this.sq[m.to] = m.promotion ? sgn * m.promotion : v;
    let k;
    if (v === sgn * KING) k = m.to; else k = this.king(us);
    const safe = k === null || !this.isAttackedBy(!us, k);
    this.sq[m.to] = capT;
    this.sq[m.from] = v;
    if (epSq >= 0) this.sq[epSq] = epV;
    return safe;
  }

  _isCastlingMove(m) {
    const v = this.sq[m.from];
    return (v === KING || v === -KING) && Math.abs(m.to - m.from) === 2 && (m.from === 4 || m.from === 60);
  }

  legalMoves() {
    const pseudo = this._pseudo([]);
    const out = [];
    for (const m of pseudo) {
      if (this._isCastlingMove(m) || this._isSafe(m)) out.push(m);
    }
    if (this.isCheck()) {
      // python-chess genereert bij schaak eerst de koningszetten, daarna de rest in de gewone volgorde
      const ks = out.filter((m) => this.pieceTypeAt(m.from) === KING);
      return [...ks, ...out.filter((m) => this.pieceTypeAt(m.from) !== KING)];
    }
    return out;
  }

  // Legale slagzetten naar veld s (python-chess generate_legal_captures(to_mask=s)), in dezelfde volgorde.
  legalCapturesTo(s) {
    const us = this.turn, sgn = us ? 1 : -1;
    const out = [];
    const tv = this.sq[s];
    if (tv * sgn < 0) {
      const check = this.isCheck();
      const att = this.attackers(us, s); // oplopend
      const kingMoves = [], pieceMoves = [], pawnMoves = [];
      for (let i = att.length - 1; i >= 0; i--) {
        const f = att[i];
        const t = this.pieceTypeAt(f);
        if (t === PAWN) {
          if ((s >> 3) === (us ? 7 : 0)) for (const p of [QUEEN, ROOK, BISHOP, KNIGHT]) pawnMoves.push(new Move(f, s, p));
          else pawnMoves.push(new Move(f, s));
        } else if (t === KING && check) kingMoves.push(new Move(f, s));
        else pieceMoves.push(new Move(f, s));
      }
      for (const m of [...kingMoves, ...pieceMoves, ...pawnMoves]) if (this._isSafe(m)) out.push(m);
    }
    if (this.ep === s && !tv) {
      const eps = [];
      this._epMoves(eps);
      for (const m of eps) if (this._isSafe(m)) out.push(m);
    }
    return out;
  }

  isLegal(m) {
    if (!m) return false;
    const v = this.sq[m.from];
    if (!v || (v > 0) !== this.turn) return false;
    return this.legalMoves().some((x) => x.equals(m));
  }

  hasLegalMove() {
    const pseudo = this._pseudo([]);
    for (const m of pseudo) if (this._isCastlingMove(m) || this._isSafe(m)) return true;
    return false;
  }

  // ---------------------------------------------------------------- zetten uitvoeren
  isEnPassant(m) {
    return this.ep === m.to && this.pieceTypeAt(m.from) === PAWN && (Math.abs(m.to - m.from) === 7 || Math.abs(m.to - m.from) === 9) && !this.sq[m.to];
  }
  isCapture(m) {
    const v = this.sq[m.to];
    return (v !== 0 && (v > 0) !== this.turn) || this.isEnPassant(m);
  }
  isZeroing(m) {
    return this.pieceTypeAt(m.from) === PAWN || this.pieceTypeAt(m.to) === PAWN || this.isCapture(m);
  }

  push(m) {
    this.stack.push([this.sq.slice(), this.turn, this.castling, this.ep, this.halfmove, this.fullmove]);
    const us = this.turn, sgn = us ? 1 : -1;
    const v = this.sq[m.from];
    const t = v > 0 ? v : -v;
    const oldEp = this.ep;
    this.ep = -1;
    this.halfmove++;
    if (!us) this.fullmove++;
    const tv = this.sq[m.to];
    if (t === PAWN || tv * sgn < 0 || (tv && (tv > 0 ? tv : -tv) === PAWN)) this.halfmove = 0;
    // rokaderechten
    const clear = (sq) => {
      if (sq === 7) this.castling &= ~1; else if (sq === 0) this.castling &= ~2;
      else if (sq === 63) this.castling &= ~4; else if (sq === 56) this.castling &= ~8;
    };
    clear(m.from); clear(m.to);
    if (t === KING) this.castling &= us ? ~3 : ~12;
    this.sq[m.from] = 0;
    if (t === PAWN) {
      const diff = m.to - m.from;
      if (diff === 16 && (m.from >> 3) === 1) this.ep = m.from + 8;
      else if (diff === -16 && (m.from >> 3) === 6) this.ep = m.from - 8;
      else if (m.to === oldEp && (Math.abs(diff) === 7 || Math.abs(diff) === 9) && !tv) this.sq[m.to - 8 * sgn] = 0;
    }
    if (t === KING && Math.abs(m.to - m.from) === 2 && (m.from === 4 || m.from === 60)) {
      const kingside = m.to > m.from;
      const rook = kingside ? m.from + 3 : m.from - 4;
      this.sq[rook] = 0;
      this.sq[kingside ? m.from + 1 : m.from - 1] = sgn * ROOK;
      this.sq[m.to] = sgn * KING;
    } else {
      this.sq[m.to] = m.promotion ? sgn * m.promotion : v;
    }
    this.turn = !us;
  }

  pop() {
    const st = this.stack.pop();
    if (!st) return;
    [this.sq, this.turn, this.castling, this.ep, this.halfmove, this.fullmove] = st;
  }

  pushUci(u) {
    const m = this.parseUci(u);
    this.push(m);
    return m;
  }

  // Zoals python-chess parse_uci: e1h1/e1a1 als rokadenotatie mag ook, en de zet moet legaal zijn.
  parseUci(u) {
    let m = Move.fromUci(u);
    if (!m.promotion && (m.from === 4 || m.from === 60) && this.sq[m.from] === (m.from === 4 ? KING : -KING)) {
      if (m.to === m.from + 3) m = new Move(m.from, m.from + 2);
      else if (m.to === m.from - 4) m = new Move(m.from, m.from - 2);
    }
    if (!this.isLegal(m)) throw new Error('illegale zet ' + u + ' in ' + this.fen());
    return m;
  }

  // ---------------------------------------------------------------- einde partij
  isCheckmate() { return this.isCheck() && !this.hasLegalMove(); }
  isStalemate() { return !this.isCheck() && !this.hasLegalMove(); }
  hasInsufficientMaterial(color) {
    let own = 0, oppOther = 0, knights = 0, bishops = 0;
    let pawnsAll = 0, knightsAll = 0, bLight = 0, bDark = 0;
    for (let s = 0; s < 64; s++) {
      const v = this.sq[s];
      if (!v) continue;
      const t = v > 0 ? v : -v, c = v > 0;
      if (t === PAWN) pawnsAll++;
      if (t === KNIGHT) knightsAll++;
      if (t === BISHOP) { if (((s & 7) + (s >> 3)) % 2 === 0) bDark++; else bLight++; }
      if (c === color) {
        own++;
        if (t === PAWN || t === ROOK || t === QUEEN) return false;
        if (t === KNIGHT) knights++;
        if (t === BISHOP) bishops++;
      } else if (t !== KING && t !== QUEEN) oppOther++;
    }
    if (knights) return own <= 2 && oppOther === 0;
    if (bishops) return (bLight === 0 || bDark === 0) && pawnsAll === 0 && knightsAll === 0;
    return true;
  }
  isInsufficientMaterial() { return this.hasInsufficientMaterial(WHITE) && this.hasInsufficientMaterial(BLACK); }
  // python-chess is_game_over() zonder claim (herhalingen alleen met zetgeschiedenis)
  isGameOver() {
    if (this.isCheckmate()) return true;
    if (this.isInsufficientMaterial()) return true;
    if (!this.hasLegalMove()) return true;
    if (this.halfmove >= 150) return true;
    if (this._isRepetition(5)) return true;
    return false;
  }
  // python-chess is_repetition(count): terug door de geschiedenis tot een onomkeerbare zet
  _isRepetition(count) {
    if (!this.stack.length) return false;
    const key = this._repKey();
    const save = [this.sq, this.turn, this.castling, this.ep, this.halfmove, this.fullmove];
    let after = save;
    for (let i = this.stack.length - 1; i >= 0 && count > 1; i--) {
      if (i + 1 < count - 1) break;
      const st = this.stack[i];
      [this.sq, this.turn, this.castling, this.ep, this.halfmove, this.fullmove] = st;
      if (after[4] === 0 || st[2] !== after[2] || this.hasLegalEp()) break;
      if (this._repKey() === key) count--;
      after = st;
    }
    [this.sq, this.turn, this.castling, this.ep, this.halfmove, this.fullmove] = save;
    return count <= 1;
  }
  _repKey() { return this.boardFen() + (this.turn ? 'w' : 'b') + this.castling + (this.hasLegalEp() ? this.ep : -1); }

  // ---------------------------------------------------------------- notatie
  boardFen() {
    let s = '';
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const v = this.sq[r * 8 + f];
        if (!v) { empty++; continue; }
        if (empty) { s += empty; empty = 0; }
        const ch = SYM[v > 0 ? v : -v];
        s += v > 0 ? ch.toUpperCase() : ch;
      }
      if (empty) s += empty;
      if (r) s += '/';
    }
    return s;
  }
  hasLegalEp() {
    if (this.ep < 0 || this.sq[this.ep]) return false;
    const eps = [];
    this._epMoves(eps);
    return eps.some((m) => this._isSafe(m));
  }
  castlingFen() {
    let s = '';
    if (this.castling & 1) s += 'K';
    if (this.castling & 2) s += 'Q';
    if (this.castling & 4) s += 'k';
    if (this.castling & 8) s += 'q';
    return s || '-';
  }
  epd() {
    return `${this.boardFen()} ${this.turn ? 'w' : 'b'} ${this.castlingFen()} ${this.hasLegalEp() ? sqName(this.ep) : '-'}`;
  }
  fen() { return `${this.epd()} ${this.halfmove} ${this.fullmove}`; }

  san(m) {
    const t = this.pieceTypeAt(m.from);
    let s;
    if (t === KING && this._isCastlingMove(m)) s = m.to < m.from ? 'O-O-O' : 'O-O';
    else {
      const cap = this.isCapture(m);
      s = t === PAWN ? '' : SYM[t].toUpperCase();
      if (t !== PAWN) {
        const others = this.legalMoves().filter((x) => x.to === m.to && x.from !== m.from && this.pieceTypeAt(x.from) === t).map((x) => x.from);
        if (others.length) {
          let row = false, col = false;
          if (others.some((o) => (o >> 3) === (m.from >> 3))) col = true;
          if (others.some((o) => (o & 7) === (m.from & 7))) row = true; else col = true;
          if (col) s += 'abcdefgh'[m.from & 7];
          if (row) s += (m.from >> 3) + 1;
        }
      } else if (cap) s += 'abcdefgh'[m.from & 7];
      if (cap) s += 'x';
      s += sqName(m.to);
      if (m.promotion) s += '=' + SYM[m.promotion].toUpperCase();
    }
    this.push(m);
    const chk = this.isCheck();
    const mate = chk && !this.hasLegalMove();
    this.pop();
    return s + (mate ? '#' : chk ? '+' : '');
  }

  // python-chess parse_san (standaardschaak)
  parseSan(san) {
    const tok = san.trim();
    const castle = tok.replace(/[+#?!]+$/, '');
    if (/^(O-O|0-0)$/.test(castle) || /^(O-O-O|0-0-0)$/.test(castle)) {
      const long = castle.length > 3;
      const k = this.turn ? 4 : 60;
      const m = this.legalMoves().find((x) => x.from === k && x.to === (long ? k - 2 : k + 2) && this.pieceTypeAt(k) === KING);
      if (!m) throw new Error('illegale san: ' + san + ' in ' + this.fen());
      return m;
    }
    const mt = /^([NBKRQ])?([a-h])?([1-8])?[-x]?([a-h][1-8])(=?([nbrqkNBRQK]))?[+#]?$/.exec(castle);
    if (!mt) throw new Error('ongeldige san: ' + san);
    const to = parseSq(mt[4]);
    const promo = mt[6] ? SYM.indexOf(mt[6].toLowerCase()) : 0;
    const fromFile = mt[2] ? mt[2].charCodeAt(0) - 97 : -1;
    const fromRank = mt[3] ? +mt[3] - 1 : -1;
    let type = 0;
    if (mt[1]) type = SYM.indexOf(mt[1].toLowerCase());
    else if (fromFile >= 0 && fromRank >= 0) {
      const m = this.legalMoves().find((x) => x.from === square(fromFile, fromRank) && x.to === to && x.promotion === promo);
      if (!m) throw new Error('illegale san: ' + san + ' in ' + this.fen());
      return m;
    } else type = PAWN;
    let found = null;
    for (const m of this.legalMoves()) {
      if (m.to !== to || m.promotion !== promo) continue;
      if (this.pieceTypeAt(m.from) !== type) continue;
      if (fromFile >= 0 && (m.from & 7) !== fromFile) continue;
      if (fromRank >= 0 && (m.from >> 3) !== fromRank) continue;
      if (type === PAWN && fromFile < 0 && (m.from & 7) !== (to & 7)) continue;
      if (this._isCastlingMove(m) && type === KING) continue;
      if (found) throw new Error('dubbelzinnige san: ' + san + ' in ' + this.fen());
      found = m;
    }
    if (!found) throw new Error('illegale san: ' + san + ' in ' + this.fen());
    return found;
  }
}
