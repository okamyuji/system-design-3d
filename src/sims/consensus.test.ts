import assert from "node:assert/strict";
import test from "node:test";
import { committedIndex, majority } from "./consensus.ts";

test("過半数は、台数の半分より多い最小の数になる", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(majority), [1, 2, 2, 3, 3]);
});

test("確定するのは、過半数のノードに届いた位置まで", () => {
  assert.equal(committedIndex([10, 9, 9]), 9);
  assert.equal(committedIndex([10, 10, 9]), 10);
  assert.equal(committedIndex([10, 10, 9, 9, 9]), 9);
  assert.equal(committedIndex([12, 11, 10, 9, 8]), 10);
});

test("2桁の位置も、数として比べる", () => {
  assert.equal(committedIndex([9, 10, 100]), 10);
  assert.equal(committedIndex([100, 9, 10]), 10);
  assert.equal(committedIndex([10, 100, 9]), 10);
});
