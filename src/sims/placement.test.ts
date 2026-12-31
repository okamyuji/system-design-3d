import assert from "node:assert/strict";
import test from "node:test";
import { byModulo, byRange, byRing, leastConnected, moved, roundRobin } from "./placement.ts";

test("範囲で分けるとき、境界の値は手前のシャードに入る", () => {
  const limits = [1_000_000, 2_000_000];
  assert.deepEqual(
    [1, 1_000_000, 1_000_001, 2_000_000, 2_000_001].map((id) => byRange(id, limits)),
    [0, 0, 1, 1, 2],
  );
});

test("剰余で分けるとき、台数の範囲の番号になる", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 250].map((h) => byModulo(h, 3)),
    [0, 1, 2, 0, 1],
  );
});

test("リングでは時計回りで最初のノードが担当し、末尾を過ぎたら先頭に戻る", () => {
  const ring = { n2: 300, n1: 120 };
  assert.equal(byRing(45, ring), "n1");
  assert.equal(byRing(120, ring), "n1");
  assert.equal(byRing(121, ring), "n2");
  assert.equal(byRing(300, ring), "n2");
  assert.equal(byRing(301, ring), "n1");
});

test("ノードのないリングは使えない", () => {
  assert.throws(() => byRing(1, {}), /リングにノードがありません/);
});

test("担当が変わったキーだけを数える", () => {
  const keys = [45, 100, 165, 250, 290, 355];
  const before = { n1: 120, n2: 300 };
  const after = { ...before, n3: 270 };
  assert.deepEqual(
    moved(
      keys,
      (k) => byRing(k, before),
      (k) => byRing(k, after),
    ),
    [165, 250],
  );
  assert.deepEqual(
    moved(
      keys,
      (k) => byModulo(k, 2),
      (k) => byModulo(k, 3),
    ),
    [45, 100, 165, 250, 290],
  );
});

test("ラウンドロビンは順番に回り、最後の次は先頭に戻る", () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => roundRobin(["a", "b", "c"], i)),
    ["a", "b", "c", "a"],
  );
});

test("最少接続は接続が最も少ないサーバーを選び、同じ数なら先のサーバーを選ぶ", () => {
  assert.equal(leastConnected({ a: 3, b: 1, c: 2 }), "b");
  assert.equal(leastConnected({ a: 1, b: 1 }), "a");
  assert.throws(() => leastConnected({}), /サーバーがありません/);
});
