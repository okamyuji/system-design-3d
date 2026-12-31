import assert from "node:assert/strict";
import test from "node:test";
import { runCache } from "./eviction.ts";

const keys = ["A", "A", "A", "B", "C", "D"];

test("LRUは、最後に使われたのが最も古いキーを捨てる", () => {
  const r = runCache(3, "lru", keys);
  assert.deepEqual(r.at(-1), { key: "D", hit: false, evicted: "A", kept: ["B", "C", "D"] });
});

test("LFUは、使われた回数が最も少ないキーを捨てる", () => {
  const r = runCache(3, "lfu", keys);
  assert.deepEqual(r.at(-1), { key: "D", hit: false, evicted: "B", kept: ["A", "C", "D"] });
});

test("満杯になるまでは捨てず、あるキーはヒットになる", () => {
  const r = runCache(3, "lru", keys);
  assert.deepEqual(
    r.map((s) => [s.hit, s.evicted]),
    [
      [false, undefined],
      [true, undefined],
      [true, undefined],
      [false, undefined],
      [false, undefined],
      [false, "A"],
    ],
  );
  assert.deepEqual(r[2]!.kept, ["A"]);
});

test("LRUでは、読み直したキーが新しい扱いになり残る", () => {
  assert.equal(runCache(2, "lru", ["A", "B", "A", "C"]).at(-1)!.evicted, "B");
});

test("LFUで回数が同じなら、古いほうを捨てる", () => {
  assert.equal(runCache(2, "lfu", ["A", "B", "C"]).at(-1)!.evicted, "A");
  assert.equal(runCache(2, "lfu", ["B", "A", "B", "A", "C"]).at(-1)!.evicted, "B");
});
