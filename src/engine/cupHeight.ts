import type { Anchor, Piece } from '../model/types';
import { forwardIds, guessCorners, indexOfId, seamsOf } from './outline';

const waistOf = (p: Piece) => (p.lines.waist ? (p.lines.waist.yL + p.lines.waist.yR) / 2 : p.waistY);

/**
 * Waist → underbust (cup start) does not stretch the corset pieces above the waist. It only moves the cup:
 *  - the underbust line moves to waist + f·(its distance from the waist);
 *  - the cup line (across all pieces that carry it) keeps its two outer ends — where the cup is anchored — at their
 *    height. Its lowest point moves by as much as the underbust line; the points between an end and the lowest point
 *    move in proportion to how far down from that end they are;
 *  - where the cup line crosses from one piece to the next, the seam corners move with it and those seams are
 *    stretched from the waist up to the cup line. The rest of every piece keeps its height.
 */
export function moveCupHeights(pieces: Piece[], f: number): Piece[] {
  if (Math.abs(f - 1) < 1e-9) return pieces;
  // underbust line
  let out = pieces.map((p) => {
    const w = waistOf(p);
    if (w == null || !p.lines.underbust) return p;
    const map = (y: number) => w + f * (y - w);
    return { ...p, lines: { ...p.lines, underbust: { yL: map(p.lines.underbust.yL), yR: map(p.lines.underbust.yR) } } };
  });
  const ubOff = (() => {
    const p = pieces.find((x) => x.lines.underbust && waistOf(x) != null);
    return p ? (p.lines.underbust!.yL + p.lines.underbust!.yR) / 2 - waistOf(p)! : undefined;
  })();
  if (ubOff == null) return out;
  const shift = (f - 1) * ubOff; // how far the cup's lowest point moves (y down)

  // chains of cup-line points across neighbouring pieces, each oriented from the centre-front side
  type Pt = { piece: number; id: string; u: number }; // u = height relative to the piece's waist
  const chains: Pt[][] = [];
  let cur: Pt[] = [];
  pieces.forEach((p, i) => {
    const w = waistOf(p);
    const o = p.outline;
    const ok = p.cupLine && w != null && indexOfId(o, p.cupLine.from) >= 0 && indexOfId(o, p.cupLine.to) >= 0;
    if (!ok) {
      if (cur.length) chains.push(cur);
      cur = [];
      return;
    }
    let ids = forwardIds(o, p.cupLine!.from, p.cupLine!.to);
    const at = (id: string) => o[indexOfId(o, id)];
    if (at(ids[0]).x > at(ids[ids.length - 1]).x) ids = ids.slice().reverse();
    cur.push(...ids.map((id) => ({ piece: i, id, u: at(id).y - w! })));
  });
  if (cur.length) chains.push(cur);

  const newU = new Map<string, { u: number; k: number }>(); // `${piece}|${id}` → new height relative to waist, local vertical scale
  for (const ch of chains) {
    if (ch.length < 2) continue;
    // lowest point = closest to the waist (largest u, as y points down)
    let L = 0;
    ch.forEach((p, k) => {
      if (p.u > ch[L].u) L = k;
    });
    const uL = ch[L].u;
    const scaleFrom = (uE: number) => (Math.abs(uL - uE) < 1e-6 ? null : (uL + shift - uE) / (uL - uE));
    const kA = scaleFrom(ch[0].u),
      kB = scaleFrom(ch[ch.length - 1].u);
    ch.forEach((p, k) => {
      if (k === 0 || k === ch.length - 1) return; // anchored ends stay
      const before = k <= L;
      const uE = before ? ch[0].u : ch[ch.length - 1].u;
      const kk = before ? kA : kB;
      const u = kk == null ? p.u : uE + (p.u - uE) * kk;
      newU.set(`${p.piece}|${p.id}`, { u, k: kk ?? 1 });
    });
  }
  if (!newU.size) return out;

  out = out.map((p, i) => {
    const w = waistOf(p);
    if (w == null) return p;
    const o = p.outline;
    const ny = new Map<string, number>();
    const hk = new Map<string, number>(); // vertical scale for the handles
    for (const a of o) {
      const e = newU.get(`${i}|${a.id}`);
      if (e) {
        ny.set(a.id, w + e.u);
        hk.set(a.id, e.k);
      }
    }
    if (!ny.size) return p;
    // seams whose cup-line point moved: stretch them from the waist up to that point
    const corners = p.corners ?? guessCorners(o);
    if (corners) {
      const s = seamsOf(o, corners);
      for (const seam of [s.left, s.right]) {
        const top = seam.findIndex((id) => ny.has(id));
        if (top < 0) continue;
        const a0 = o[indexOfId(o, seam[top])];
        if (a0.y >= w - 1e-6) continue;
        const g = (ny.get(seam[top])! - w) / (a0.y - w);
        for (let k = top + 1; k < seam.length; k++) {
          const a = o[indexOfId(o, seam[k])];
          if (a.y < w && !ny.has(a.id)) {
            ny.set(a.id, w + g * (a.y - w));
            hk.set(a.id, g);
          }
        }
      }
    }
    const outline: Anchor[] = o.map((a) => {
      const y = ny.get(a.id);
      if (y == null) return a;
      const g = hk.get(a.id) ?? 1;
      return { ...a, y, hin: { x: a.hin.x, y: a.hin.y * g }, hout: { x: a.hout.x, y: a.hout.y * g } };
    });
    return { ...p, outline, corners: corners ?? p.corners };
  });
  return out;
}
