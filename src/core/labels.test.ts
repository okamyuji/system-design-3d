import assert from "node:assert/strict";
import test from "node:test";
import { type Box, type LabelBox, overlaps, placeLabels } from "./labels.ts";

/** 決まった位置だけを取り出す */
const at = (p: Map<string, Box>, id: string) => {
  const b = p.get(id);
  return b && { x: b.x, y: b.y };
};
const view = { w: 400, h: 300 };
const box = (id: string, x: number, y: number, must = true): LabelBox => ({
  id,
  x,
  y,
  w: 80,
  h: 20,
  must,
});

test("空いている場所では、頼んだ位置にそのまま置く", () => {
  assert.deepEqual(at(placeLabels([box("a", 100, 50)], view), "a"), { x: 100, y: 50 });
});

test("画面の外に出る位置は、内側の端まで戻す", () => {
  const p = placeLabels([box("a", -30, -5), box("b", 390, 295)], view);
  assert.deepEqual(at(p, "a"), { x: 0, y: 0 });
  assert.deepEqual(at(p, "b"), { x: 320, y: 280 });
});

test("重なる位置を頼まれたら、近くの空いた場所へずらす", () => {
  const items = [box("a", 100, 50), box("b", 110, 55), box("c", 105, 52)];
  const p = placeLabels(items, view);
  const placed = items.map((i) => ({ ...i, ...p.get(i.id)! }));
  assert.equal(p.size, 3);
  for (const [i, a] of placed.entries())
    for (const b of placed.slice(i + 1)) assert.equal(overlaps(a, b), false);
  assert.ok(Math.hypot(placed[1]!.x - 110, placed[1]!.y - 55) <= 36);
});

test("端が接するだけなら重なりではない", () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(overlaps(a, { x: 10, y: 0, w: 10, h: 10 }), false);
  assert.equal(overlaps(a, { x: 0, y: 10, w: 10, h: 10 }), false);
  assert.equal(overlaps({ x: 10, y: 0, w: 10, h: 10 }, a), false);
  assert.equal(overlaps({ x: 0, y: 10, w: 10, h: 10 }, a), false);
  assert.equal(overlaps(a, { x: 9, y: 9, w: 10, h: 10 }), true);
});

test("必要なラベルを先に置き、ほかのラベルが場所を譲る", () => {
  const p = placeLabels([box("side", 100, 50, false), box("main", 100, 50)], view);
  assert.deepEqual(at(p, "main"), { x: 100, y: 50 });
  assert.deepEqual(at(p, "side"), { x: 100, y: 26 });
});

test("近くに空きがなければ、必要でないラベルは出さない", () => {
  const small = { w: 80, h: 20 };
  const p = placeLabels([box("main", 0, 0), box("side", 0, 0, false)], small);
  assert.deepEqual([...p.keys()], ["main"]);
});

test("必要なラベルは遠くても空いた場所に置き、必要でないラベルは遠くへ動かさない", () => {
  const wall: LabelBox = { id: "wall", x: 0, y: 0, w: 400, h: 120, must: true };
  assert.equal(placeLabels([wall, box("a", 100, 0)], view).get("a")?.y, 120);
  assert.equal(placeLabels([wall, box("a", 100, 0, false)], view).has("a"), false);
});

test("同じ近さなら、上と左を先に試す", () => {
  const tall = (id: string): LabelBox => ({ id, x: 100, y: 50, w: 10, h: 100, must: true });
  assert.deepEqual(at(placeLabels([tall("a"), tall("b")], view), "b"), { x: 88, y: 50 });
  assert.deepEqual(at(placeLabels([box("a", 100, 50), box("b", 100, 50)], view), "b"), {
    x: 100,
    y: 26,
  });
});

test("必要でないラベルを動かすのは48pxまで", () => {
  const wall = (h: number): LabelBox => ({ id: "wall", x: 0, y: 0, w: 400, h, must: true });
  assert.equal(placeLabels([wall(48), box("a", 0, 0, false)], view).get("a")?.y, 48);
  assert.equal(placeLabels([wall(49), box("a", 0, 0, false)], view).has("a"), false);
});

test("必要なラベルは480px先まで探す", () => {
  const wall: LabelBox = { id: "wall", x: 0, y: 0, w: 400, h: 475, must: true };
  const p = placeLabels([wall, box("a", 0, 0)], { w: 400, h: 600 });
  assert.equal(p.get("a")?.y, 480);
});
