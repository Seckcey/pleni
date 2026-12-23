// Where each tile on the map goes. Pure maths: no page, no snapshot, so it is tested on its own
// (test/map-layout.test.js).
//
// There are two arrangements of the same tree, and app.js picks the one that shows larger:
// - The tree runs left to right, one column for each level. When a parent has many children with
//   nothing under them, those are packed into a framed group a few columns wide.
// - Columns hang everyone below their parent, stepped in like an outline. A parent whose helpers would
//   run too far down puts them side by side. A narrow screen gets one such column (layoutOutline).
//
// size: { W, H, GX, GY, PAD } plus GC (the gap between columns), GP (the room between a group's frame
// and its tiles) and STEP (how far a level steps in).
// roots: the top nodes. kidsOf(node) -> the children to show, in order.
// Each layout is { pos: Map key -> { n, x, y, parent, kids, depth, ... }, groups, w, h, size }, with pos
// in map order: a parent, then everyone under it. That is also the order the Tab key follows.

// Fewer childless children than this always stay in one column of the tree.
export const GROUP_MIN = 5;
const MAX_COLS = 10;
// A more packed layout must beat a plainer one by this much, so the map does not reshuffle for nothing.
const WORTH_IT = 1.04;
// An outline steps in this often at most, or its deepest tiles would have no width left.
const MAX_STEPS = 6;
// The tree shows the chain of command best, so columns must show this much larger to be chosen.
const COLUMNS_WORTH = 1.2;

// ---- the tree ----

// cols: the most columns a group may have. A place in a group has that group as `group`.
export function layoutTree(roots, kidsOf, size, cols = 1) {
  const { W, H, GX, GY, PAD, GC, GP } = size;
  const pos = new Map();
  const groups = [];
  let right = PAD + W;

  const put = (n, at) => {
    pos.set(n.key, { n, group: null, ...at });
    right = Math.max(right, at.x + W);
  };

  // Places a node and everything under it from y0 down, and returns the bottom edge it used.
  const place = (n, depth, y0, parent) => {
    const x = PAD + depth * (W + GX);
    pos.set(n.key, null); // the key goes in first, to keep the map order
    const kids = kidsOf(n);
    if (!kids.length) {
      put(n, { x, y: y0, parent, kids: 0, depth });
      return y0 + H;
    }
    const leaves = cols > 1 ? kids.filter((k) => !kidsOf(k).length) : [];
    const wrap = leaves.length >= GROUP_MIN;
    const inLine = wrap ? kids.filter((k) => kidsOf(k).length) : kids;
    let y = y0;
    const mids = [];
    for (const k of inLine) {
      y = place(k, depth + 1, y, n.key) + GY;
      mids.push(pos.get(k.key).y + H / 2);
    }
    if (wrap) {
      const g = placeGroup(leaves, depth + 1, y, n.key);
      y = g.y + g.h + GY;
      mids.push(g.y + g.h / 2);
    }
    const mid = (mids[0] + mids[mids.length - 1]) / 2;
    const top = Math.max(y0, mid - H / 2);
    put(n, { x, y: top, parent, kids: kids.length, depth });
    return Math.max(y - GY, top + H);
  };

  const placeGroup = (list, depth, y0, parent) => {
    const per = Math.min(cols, MAX_COLS, Math.ceil(list.length / 2));
    const x0 = PAD + depth * (W + GX);
    const rows = Math.ceil(list.length / per);
    const group = {
      parent, count: list.length, cols: per, rows,
      x: x0 - GP, y: y0, w: per * W + (per - 1) * GC + GP * 2, h: rows * H + (rows - 1) * GY + GP * 2,
    };
    list.forEach((n, i) => {
      put(n, { x: x0 + (i % per) * (W + GC), y: y0 + GP + Math.floor(i / per) * (H + GY), parent, kids: 0, depth, group });
    });
    groups.push(group);
    right = Math.max(right, group.x + group.w);
    return group;
  };

  let bottom = PAD;
  let y = PAD;
  for (const root of roots) {
    bottom = place(root, 0, y, null);
    y = bottom + GY * 2;
  }
  return { pos, groups, w: right + PAD, h: bottom + PAD, size, cols };
}

// The scale at which a layout just fits a board of cw x ch pixels.
export function fitScale(layout, cw, ch) {
  return Math.min(cw / layout.w, ch / layout.h);
}

// The tree that can be shown largest on a board of cw x ch pixels. One that already fits at full size
// keeps its groups one column wide, so a small map always looks the same.
export function bestTree(roots, kidsOf, size, cw, ch) {
  let best = layoutTree(roots, kidsOf, size, 1);
  if (!(cw > 0) || !(ch > 0)) return best;
  let scale = fitScale(best, cw, ch);
  for (let cols = 2; cols <= MAX_COLS && scale < 1; cols++) {
    const next = layoutTree(roots, kidsOf, size, cols);
    if (!next.groups.length) break; // nothing to pack, so more columns change nothing
    const k = fitScale(next, cw, ch);
    if (k > scale * WORTH_IT) {
      best = next;
      scale = k;
    }
  }
  return best;
}

// The corners of the line from a parent to a child. shiftA and shiftB move the ends for a tile that is
// pulled out of line (one that needs you); lane keeps a line going back up beside the one going down.
// A tile inside a group is reached through the gap above its row, never behind a neighbour, so no line
// looks as if one tile in the group reports to the next.
export function linkPoints(a, b, size, { shiftA = 0, shiftB = 0, lane = 0 } = {}) {
  const { W, H, GX, GY, GC } = size;
  const sx = a.x + W + shiftA;
  const sy = a.y + H / 2 + lane;
  const tx = b.x + shiftB;
  const ty = b.y + H / 2 + lane;
  const mx = a.x + W + GX / 2 + lane;
  if (!b.group || b.x - GX <= a.x + W + 1) return [[sx, sy], [mx, sy], [mx, ty], [tx, ty]];
  const gap = b.y - GY / 2 + lane;
  const inX = b.x - GC / 2 + lane;
  return [[sx, sy], [mx, sy], [mx, gap], [inX, gap], [inX, ty], [tx, ty]];
}

// The single quiet line from a parent to the frame of a group.
export function groupPoints(a, group, size, { shiftA = 0 } = {}) {
  const { W, H, GX } = size;
  const sy = a.y + H / 2;
  const ty = group.y + group.h / 2;
  const mx = a.x + W + GX / 2;
  return [[a.x + W + shiftA, sy], [mx, sy], [mx, ty], [group.x, ty]];
}

// ---- columns ----

// limit: how far down one column may run before the next one starts; Infinity keeps a single column.
// heightOf(node) -> its tile's height. extraOf(node) -> the height of a short row after its children
// (the "+3 quiet" button), or 0; `extras` says where those rows went.
// Each place also has its height (h) and width (w): the tiles that stand in one column all end at the
// same right edge. For the line from its parent it has trunk, where the line runs down beside the
// column, and bus, the height at which it crosses to a column further right (or null).
export function layoutColumns(roots, kidsOf, size, limit = Infinity, heightOf = () => size.H, extraOf = () => 0) {
  const { W, GY, PAD, GC, STEP } = size;
  const cross = GY + 10; // the gap under a parent with several columns: the line crosses in it
  const pos = new Map();
  const extras = new Map();

  // Puts blocks into columns, in order. As many columns as the limit asks for, then as even as they can be.
  const pack = (blocks, room) => {
    const fill = (most) => {
      const cols = [];
      let col = null;
      for (const b of blocks) {
        if (!col || col.h + GY + b.h > most) cols.push((col = { list: [], w: 0, h: -GY }));
        col.list.push(b);
        col.h += GY + b.h;
        col.w = Math.max(col.w, b.w);
      }
      return cols;
    };
    let best = fill(room);
    if (best.length < 2) return best;
    let low = Math.max(...blocks.map((b) => b.h));
    let high = Math.max(...best.map((c) => c.h));
    while (high - low > 1) {
      const mid = (low + high) / 2;
      const cols = fill(mid);
      if (cols.length <= best.length) {
        best = cols;
        high = mid;
      } else {
        low = mid;
      }
    }
    return best;
  };

  const widthOf = (cols, step) => cols.reduce((sum, c) => sum + step + c.w, 0) + Math.max(0, cols.length - 1) * GC;
  const deepest = (cols) => Math.max(...cols.map((c) => c.h));

  // A node with everyone under it: its size first, from the bottom up, then its place.
  const measure = (n, room) => {
    const own = heightOf(n);
    const blocks = kidsOf(n).map((k) => measure(k, room - own - GY));
    if (extraOf(n)) blocks.push({ n: null, w: W / 3, h: extraOf(n) });
    if (!blocks.length) return { n, own, cols: [], w: W, h: own };
    const cols = pack(blocks, room - own - GY);
    const gap = cols.length > 1 ? cross : GY;
    return { n, own, cols, w: Math.max(W, widthOf(cols, STEP)), h: own + gap + deepest(cols) };
  };

  // edge: { right }, shared by the tiles that end at the same right edge. A node with several columns
  // under it shares one with its first column only, so it never reaches into the next.
  const put = (b, x, y, depth, parent, trunk, bus, edge) => {
    if (!b.n) {
      extras.set(parent, { x, y, h: b.h, trunk, bus });
      return;
    }
    const many = b.cols.length > 1;
    const own = many ? { right: 0 } : edge;
    own.right = Math.max(own.right, x + W);
    pos.set(b.n.key, { n: b.n, x, y, h: b.own, w: own, parent, kids: kidsOf(b.n).length, depth, group: null, trunk, bus });
    let cx = x;
    b.cols.forEach((col, i) => {
      const colEdge = i ? { right: 0 } : own;
      let cy = y + b.own + (many ? cross : GY);
      for (const k of col.list) {
        put(k, cx + STEP, cy, depth + 1, b.n.key, cx + STEP / 2, many ? y + b.own + cross / 2 : null, colEdge);
        cy += k.h + GY;
      }
      cx += STEP + col.w + GC;
    });
    if (many) edge.right = Math.max(edge.right, own.right);
  };

  const blocks = roots.map((n) => measure(n, limit));
  const cols = blocks.length ? pack(blocks, limit) : [];
  let x = PAD;
  for (const col of cols) {
    const edge = { right: 0 };
    let y = PAD;
    for (const b of col.list) {
      put(b, x, y, 0, null, null, null, edge);
      y += b.h + GY;
    }
    x += col.w + GC;
  }
  for (const p of pos.values()) p.w = p.w.right - p.x;
  const h = cols.length ? deepest(cols) : 0;
  return { pos, extras, groups: [], w: widthOf(cols, 0) + PAD * 2, h: h + PAD * 2, size, limit, columns: true };
}

// The columns that can be shown largest on a board of cw x ch pixels.
export function bestColumns(roots, kidsOf, size, cw, ch, heightOf, extraOf) {
  let best = layoutColumns(roots, kidsOf, size, Infinity, heightOf, extraOf);
  if (!(cw > 0) || !(ch > 0)) return best;
  let scale = fitScale(best, cw, ch);
  for (let limit = best.h * 0.9; limit > size.H && scale < 1; limit *= 0.9) {
    const next = layoutColumns(roots, kidsOf, size, limit, heightOf, extraOf);
    const k = fitScale(next, cw, ch);
    if (k > scale * WORTH_IT) {
      best = next;
      scale = k;
    }
  }
  return best;
}

// The arrangement to use on a board of cw x ch pixels.
export function bestMap(roots, kidsOf, size, cw, ch, heightOf, extraOf) {
  const tree = bestTree(roots, kidsOf, size, cw, ch);
  if (!(cw > 0) || !(ch > 0) || fitScale(tree, cw, ch) >= 1) return tree;
  const columns = bestColumns(roots, kidsOf, size, cw, ch, heightOf, extraOf);
  return fitScale(columns, cw, ch) > fitScale(tree, cw, ch) * COLUMNS_WORTH ? columns : tree;
}

// One column as wide as a narrow screen, at full size, that scrolls with the page.
export function layoutOutline(roots, kidsOf, size, width, heightOf = () => size.H, extraOf = () => 0) {
  const { GY, PAD, STEP } = size;
  const pos = new Map();
  const extras = new Map();
  const inset = (depth) => PAD + Math.min(depth, MAX_STEPS) * STEP;
  let y = PAD;
  const place = (n, depth, parent) => {
    const x = inset(depth);
    const trunk = parent === null ? null : Math.min(inset(depth - 1) + STEP / 2, x);
    const kids = kidsOf(n);
    pos.set(n.key, { n, x, y, w: Math.max(STEP, width - PAD - x), h: heightOf(n), parent, kids: kids.length, depth, group: null, trunk, bus: null });
    y += heightOf(n) + GY;
    for (const k of kids) place(k, depth + 1, n.key);
    if (!extraOf(n)) return;
    extras.set(n.key, { x: inset(depth + 1), y, h: extraOf(n), trunk: Math.min(x + STEP / 2, inset(depth + 1)), bus: null });
    y += extraOf(n) + GY;
  };
  for (const root of roots) place(root, 0, null);
  return { pos, extras, groups: [], w: width, h: (pos.size ? y - GY : y) + PAD, size, outline: true };
}

// The line to a tile that hangs below its parent: down from under the parent's left edge, across to the
// tile's column when that is further right, down beside it, and in.
export function hangPoints(a, b, size, { shiftB = 0, lane = 0 } = {}) {
  const x = Math.min(a.x + size.STEP / 2, b.trunk) + lane;
  const top = a.y + a.h;
  const ty = b.y + b.h / 2 + lane;
  if (b.bus === null || b.trunk - x < 1) return [[x, top], [x, ty], [b.x + shiftB, ty]];
  return [[x, top], [x, b.bus + lane], [b.trunk + lane, b.bus + lane], [b.trunk + lane, ty], [b.x + shiftB, ty]];
}
