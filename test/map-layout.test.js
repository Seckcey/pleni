import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestColumns, bestTree, fitScale, GROUP_MIN, groupPoints, hangPoints, layoutColumns, layoutOutline, layoutTree, linkPoints } from '../public/map-layout.js';

const SIZE = { W: 300, H: 112, GX: 64, GY: 14, PAD: 32, GC: 20, GP: 10, STEP: 24 };

// tree('you', tree('a'), tree('b', tree('c'))) -> a made-up map, with no names from any real session.
const tree = (key, ...kids) => ({ key, kids });
const kidsOf = (n) => n.kids;
const many = (name, count) => Array.from({ length: count }, (_, i) => tree(`${name}${i}`));
const rect = (p) => ({ x0: p.x, y0: p.y, x1: p.x + (p.w || SIZE.W), y1: p.y + (p.h || SIZE.H) });
const apart = (a, b) => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;

function assertTidy(L) {
  const all = [...L.pos.values()];
  for (let i = 0; i < all.length; i++) {
    const a = rect(all[i]);
    assert.ok(a.x0 >= SIZE.PAD && a.y0 >= SIZE.PAD && a.x1 <= L.w - SIZE.PAD && a.y1 <= L.h - SIZE.PAD, `${all[i].n.key} is on the board`);
    for (let j = i + 1; j < all.length; j++) assert.ok(apart(a, rect(all[j])), `${all[i].n.key} and ${all[j].n.key} do not overlap`);
  }
  for (const g of L.groups) {
    const frame = { x0: g.x, y0: g.y, x1: g.x + g.w, y1: g.y + g.h };
    for (const p of all) {
      const r = rect(p);
      if (p.group === g) assert.ok(r.x0 >= frame.x0 && r.x1 <= frame.x1 && r.y0 >= frame.y0 && r.y1 <= frame.y1, `${p.n.key} is inside its frame`);
      else assert.ok(apart(frame, r), `${p.n.key} stays out of another group's frame`);
    }
  }
}

test('one column for each level, a parent beside the middle of its children, parents first', () => {
  const root = tree('you', tree('a', tree('a1'), tree('a2')), tree('b'));
  const L = layoutTree([root], kidsOf, SIZE);
  assert.deepEqual([...L.pos.keys()], ['you', 'a', 'a1', 'a2', 'b']);
  assert.deepEqual([...L.pos.values()].map((p) => p.depth), [0, 1, 2, 2, 1]);
  const [you, a, a1, a2, b] = [...L.pos.values()];
  assert.equal(a1.x - a.x, SIZE.W + SIZE.GX);
  assert.equal(a.y, (a1.y + a2.y) / 2);
  assert.equal(you.y, (a.y + b.y) / 2);
  assert.deepEqual([you.parent, a.parent, a1.parent], [null, 'you', 'a']);
  assert.deepEqual(L.groups, []);
  assertTidy(L);
});

test('many children with nothing under them pack into one framed group, after the busy ones', () => {
  const root = tree('lead', tree('quiet0'), tree('busy', tree('helper')), ...many('q', 7));
  const L = layoutTree([root], kidsOf, SIZE, 3);
  assert.equal(L.groups.length, 1);
  assert.deepEqual([L.groups[0].count, L.groups[0].cols, L.groups[0].rows, L.groups[0].parent], [8, 3, 3, 'lead']);
  assert.equal(L.pos.get('busy').group, null);
  assert.ok(L.pos.get('busy').y < L.groups[0].y);
  assert.deepEqual([...L.pos.keys()].slice(0, 5), ['lead', 'busy', 'helper', 'quiet0', 'q0']);
  assertTidy(L);
});

test('a few children never pack, and neither does anything when one column is asked for', () => {
  const few = tree('lead', ...many('q', GROUP_MIN - 1));
  assert.deepEqual(layoutTree([few], kidsOf, SIZE, 6).groups, []);
  const lots = tree('lead', ...many('q', 40));
  assert.deepEqual(layoutTree([lots], kidsOf, SIZE, 1).groups, []);
});

test('a map that fits stays one column wide, and a tall one packs until it shows larger', () => {
  const small = tree('you', ...many('s', 6));
  assert.equal(bestTree([small], kidsOf, SIZE, 1600, 900).cols, 1);

  const big = tree('you', tree('project', ...many('s', 60)), tree('other', ...many('t', 30)));
  const thin = layoutTree([big], kidsOf, SIZE, 1);
  const best = bestTree([big], kidsOf, SIZE, 1600, 900);
  assert.ok(best.cols > 1);
  assert.ok(fitScale(best, 1600, 900) > 3 * fitScale(thin, 1600, 900));
  assertTidy(best);
  // The same board gives the same layout each time.
  assert.equal(bestTree([big], kidsOf, SIZE, 1600, 900).cols, best.cols);
  // A board that cannot be measured yet gives the plain layout.
  assert.equal(bestTree([big], kidsOf, SIZE, 0, 0).cols, 1);
});

// In the tree the "+3 quiet" button stands beside its tile, in the gap before the next level.
const buttonOf = (p) => ({ x0: p.x + SIZE.W, y0: p.y, x1: p.x + SIZE.W + SIZE.GX, y1: p.y + SIZE.H });

test('the button for quiet helpers has room beside its tile, at the right edge too', () => {
  const root = tree('you', tree('a', tree('a1')), tree('b'));
  const plain = layoutTree([root], kidsOf, SIZE);
  const atEdge = layoutTree([root], kidsOf, SIZE, 1, (n) => (n.key === 'a1' ? 22 : 0));
  assert.equal(atEdge.w, plain.w + SIZE.GX);
  // One that stands before the next level needs no more room than the gap it is in.
  assert.equal(layoutTree([root], kidsOf, SIZE, 1, (n) => (n.key === 'a' ? 22 : 0)).w, plain.w);
  assert.equal(bestTree([root], kidsOf, SIZE, 900, 700, (n) => (n.key === 'a1' ? 22 : 0)).w, atEdge.w);
});

test('a tile with a button for quiet helpers never stands in a packed group', () => {
  const root = tree('lead', ...many('q', 9));
  const extraOf = (n) => (n.key === 'q2' || n.key === 'q5' ? 22 : 0);
  const L = layoutTree([root], kidsOf, SIZE, 4, extraOf);
  assert.deepEqual([L.groups.length, L.groups[0].count], [1, 7]);
  assertTidy(L);
  for (const key of ['q2', 'q5']) {
    assert.equal(L.pos.get(key).group, null);
    const button = buttonOf(L.pos.get(key));
    assert.ok(button.x1 <= L.w - SIZE.PAD, `the button of ${key} is on the board`);
    for (const p of L.pos.values()) assert.ok(apart(button, rect(p)), `the button of ${key} keeps clear of ${p.n.key}`);
  }
});

test('no line passes behind another tile', () => {
  const root = tree('you', tree('a', ...many('a', 11), tree('deep', ...many('d', 6))), tree('b', ...many('b', 5)));
  const L = layoutTree([root], kidsOf, SIZE, 4);
  for (const [key, b] of L.pos) {
    if (!b.parent) continue;
    const a = L.pos.get(b.parent);
    const points = linkPoints(a, b, SIZE);
    assert.deepEqual(points[0], [a.x + SIZE.W, a.y + SIZE.H / 2]);
    assert.deepEqual(points.at(-1), [b.x, b.y + SIZE.H / 2]);
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      assert.ok(x0 === x1 || y0 === y1, 'every part of a line is level or upright');
      const seg = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
      for (const [other, p] of L.pos) {
        if (other === key || other === b.parent) continue;
        assert.ok(apart(seg, rect(p)), `the line to ${key} keeps clear of ${other}`);
      }
    }
  }
  const g = L.groups[0];
  assert.deepEqual(groupPoints(L.pos.get(g.parent), g, SIZE).at(-1), [g.x, g.y + g.h / 2]);
});

test('a tile pulled out of line keeps its line attached', () => {
  const L = layoutTree([tree('you', tree('a'))], kidsOf, SIZE);
  const [you, a] = [...L.pos.values()];
  const points = linkPoints(you, a, SIZE, { shiftA: 10, shiftB: 10, lane: 4 });
  assert.deepEqual(points[0], [you.x + SIZE.W + 10, you.y + SIZE.H / 2 + 4]);
  assert.deepEqual(points.at(-1), [a.x + 10, a.y + SIZE.H / 2 + 4]);
});

test('random maps stay tidy', () => {
  // A small repeatable number maker, so a failure can be run again.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let id = 0;
  const grow = (depth) => {
    const count = depth > 4 ? 0 : Math.floor(random() ** 2 * 9);
    return tree(`n${id++}`, ...Array.from({ length: count }, () => grow(depth + 1)));
  };
  for (let i = 0; i < 25; i++) {
    const roots = Array.from({ length: 1 + Math.floor(random() * 3) }, () => grow(0));
    for (const cols of [1, 2, 5]) assertTidy(layoutTree(roots, kidsOf, SIZE, cols));
  }
});

// ---- columns ----

// Every part of a line is level or upright, starts under the parent, ends at the child, and stays
// clear of every other tile.
function assertHangs(L) {
  for (const [key, b] of L.pos) {
    if (!b.parent) continue;
    const a = L.pos.get(b.parent);
    const points = hangPoints(a, b, SIZE);
    assert.equal(points[0][1], a.y + a.h, `the line to ${key} starts under its parent`);
    assert.deepEqual(points.at(-1), [b.x, b.y + b.h / 2]);
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      assert.ok(x0 === x1 || y0 === y1, 'every part of a line is level or upright');
      const seg = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
      for (const [other, p] of L.pos) if (other !== key && other !== b.parent) assert.ok(apart(seg, rect(p)), `the line to ${key} keeps clear of ${other}`);
    }
  }
}

test('one column: everyone stands below their parent, one step in, up to the same right edge', () => {
  const roots = [tree('you', tree('a', tree('b')), tree('c')), tree('other')];
  const L = layoutColumns(roots, kidsOf, SIZE, Infinity, (n) => (n.key === 'you' ? 60 : 112));
  assert.deepEqual([...L.pos.keys()], ['you', 'a', 'b', 'c', 'other']);
  const [you, a, b, c, other] = [...L.pos.values()];
  assert.equal(you.h, 60);
  assert.deepEqual([a.x - you.x, b.x - a.x, c.x - a.x, other.x - you.x], [SIZE.STEP, SIZE.STEP, 0, 0]);
  assert.equal(new Set([you, a, b, c, other].map((p) => p.x + p.w)).size, 1);
  assert.ok(b.w >= SIZE.W);
  assertTidy(L);
  assertHangs(L);
});

test('helpers that would run too far down stand side by side, in columns of about the same height', () => {
  const L = layoutColumns([tree('you', ...many('s', 12))], kidsOf, SIZE, 700);
  const columns = new Set([...L.pos.values()].slice(1).map((p) => p.x));
  assert.equal(columns.size, 3);
  for (const x of columns) assert.equal([...L.pos.values()].filter((p) => p.x === x).length, 4);
  assert.ok(L.h <= 700 + SIZE.PAD * 2);
  assertTidy(L);
  assertHangs(L);
});

test('the row for quiet helpers comes last under its parent, and nothing covers it', () => {
  const roots = [tree('you', tree('a', ...many('s', 3)), tree('b'))];
  const L = layoutColumns(roots, kidsOf, SIZE, Infinity, undefined, (n) => (n.key === 'a' || n.key === 'b' ? 22 : 0));
  assert.deepEqual([...L.extras.keys()], ['a', 'b']);
  const row = L.extras.get('a');
  assert.ok(row.y >= L.pos.get('s2').y + SIZE.H + SIZE.GY);
  assert.ok(row.y + row.h + SIZE.GY <= L.pos.get('b').y);
  assert.equal(L.extras.get('b').x, L.pos.get('b').x + SIZE.STEP);
  assertTidy(L);
});

test('the row for quiet helpers never gets a column of its own', () => {
  const root = tree('lead', tree('a', ...many('a', 2)), tree('b', ...many('b', 2)));
  // Room for one of the two in each column, and not a pixel more.
  const limit = SIZE.H * 4 + SIZE.GY * 3;
  const L = layoutColumns([root], kidsOf, SIZE, limit, () => SIZE.H, (n) => (n.key === 'lead' ? 22 : 0));
  const [a, b, row] = [L.pos.get('a'), L.pos.get('b'), L.extras.get('lead')];
  assert.ok(b.x > a.x, 'side by side');
  assert.equal(row.x, b.x);
  assert.equal(row.y, L.pos.get('b1').y + SIZE.H + SIZE.GY);
  assert.equal(L.w, layoutColumns([root], kidsOf, SIZE, limit).w);
  assertTidy(L);
  assertHangs(L);
});

test('columns show a deep map larger on a small board', () => {
  const chain = tree('you', tree('lead', tree('project', tree('relay', tree('coordinator', ...many('w', 4)), ...many('s', 3)), ...many('p', 2))));
  const best = bestColumns([chain], kidsOf, SIZE, 1050, 700);
  assert.ok(fitScale(best, 1050, 700) > 1.2 * fitScale(bestTree([chain], kidsOf, SIZE, 1050, 700), 1050, 700));
  assertTidy(best);
  assertHangs(best);
  // The same limit draws the same map again.
  assert.deepEqual([...layoutColumns([chain], kidsOf, SIZE, best.limit).pos.values()].map((p) => [p.x, p.y]), [...best.pos.values()].map((p) => [p.x, p.y]));
  // A board that cannot be measured yet gives the plainest map of each kind.
  assert.equal(bestTree([chain], kidsOf, SIZE, 0, 0).cols, 1);
  assert.equal(bestColumns([chain], kidsOf, SIZE, 0, 0).limit, Infinity);
});

test('random maps stay tidy in columns', () => {
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let id = 0;
  const grow = (depth) => tree(`n${id++}`, ...Array.from({ length: depth > 4 ? 0 : Math.floor(random() ** 2 * 7) }, () => grow(depth + 1)));
  const heightOf = (n) => (n.kids.length > 3 ? 60 : 112);
  const extraOf = (n) => (n.kids.length === 2 ? 22 : 0);
  for (let i = 0; i < 25; i++) {
    const roots = Array.from({ length: 1 + Math.floor(random() * 3) }, () => grow(0));
    for (const limit of [Infinity, 900, 400, 120]) {
      const L = layoutColumns(roots, kidsOf, SIZE, limit, heightOf, extraOf);
      assertTidy(L);
      assertHangs(L);
      for (const [key, row] of L.extras) {
        const r = { x0: row.x, y0: row.y, x1: row.x + 90, y1: row.y + row.h };
        for (const [other, p] of L.pos) assert.ok(apart(r, rect(p)), `the quiet row of ${key} keeps clear of ${other}`);
      }
    }
  }
});

// ---- the outline on a narrow screen ----

test('an outline is one column as wide as the screen', () => {
  const roots = [tree('you', tree('a', tree('b', tree('c'))), tree('d')), tree('other')];
  const L = layoutOutline(roots, kidsOf, SIZE, 390, (n) => (n.key === 'you' ? 60 : 112), (n) => (n.key === 'a' ? 22 : 0));
  assert.equal(L.outline, true);
  assert.deepEqual([...L.pos.keys()], ['you', 'a', 'b', 'c', 'd', 'other']);
  const list = [...L.pos.values()];
  for (let i = 1; i < list.length; i++) assert.ok(list[i].y >= list[i - 1].y + list[i - 1].h + SIZE.GY, `${list[i].n.key} is under ${list[i - 1].n.key}`);
  for (const p of list) assert.equal(p.x + p.w, 390 - SIZE.PAD, `${p.n.key} reaches the right edge`);
  assert.ok(L.pos.get('a').x > L.pos.get('you').x && L.pos.get('d').x === L.pos.get('a').x);
  assert.equal(L.h, list.at(-1).y + 112 + SIZE.PAD);
  const row = L.extras.get('a');
  assert.ok(row.y >= L.pos.get('c').y + 112 + SIZE.GY && row.y + row.h + SIZE.GY <= L.pos.get('d').y);
  assertHangs(L);
});

test('an outline stops stepping in, so the deepest tiles keep their width', () => {
  let node = tree('n12');
  for (let i = 11; i >= 0; i--) node = tree(`n${i}`, node);
  const L = layoutOutline([node], kidsOf, SIZE, 390);
  assert.equal(L.pos.get('n12').x, L.pos.get('n6').x);
  assert.ok(L.pos.get('n12').w > 150);
  assert.deepEqual(layoutOutline([], kidsOf, SIZE, 390).pos.size, 0);
});

test('a line follows a tile that is pulled out of line', () => {
  const L = layoutOutline([tree('you', tree('a'))], kidsOf, SIZE, 390);
  const [you, a] = [...L.pos.values()];
  assert.equal(hangPoints(you, a, SIZE, { shiftB: 12 }).at(-1)[0], a.x + 12);
});
