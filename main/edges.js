// Which part of a window's top edge can really be seen. Peeking over (or sitting on) an edge that another
// window covers leaves her hanging in mid-air, cut off at a line nobody can see.

/** Free stretches [{ x0, x1 }] of t's top edge between yTop and yBottom. `above`: the windows in front of it ({ x, y, w, h }). */
function openEdge(t, above, { up = 0, down = 30, min = 0 } = {}) {
  const y0 = t.y - up, y1 = t.y + down;
  let free = [{ x0: t.x, x1: t.x + t.w }];
  for (const w of above) {
    if (w.y >= y1 || w.y + w.h <= y0) continue;
    const a = w.x, b = w.x + w.w;
    free = free.flatMap((s) => (b <= s.x0 || a >= s.x1 ? [s] : [{ x0: s.x0, x1: a }, { x0: b, x1: s.x1 }].filter((p) => p.x1 > p.x0)));
  }
  return free.filter((s) => s.x1 - s.x0 >= min);
}
/** Is the stretch x0..x1 of the edge all in one free piece? */
const edgeOpen = (t, above, x0, x1, o) => openEdge(t, above, o).some((s) => s.x0 <= Math.max(x0, t.x) && s.x1 >= Math.min(x1, t.x + t.w));

module.exports = { openEdge, edgeOpen };
