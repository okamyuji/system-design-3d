import assert from "node:assert/strict";
import test from "node:test";
import { byCursor, byOffset } from "./pages.ts";

const rows = [9, 8, 7, 6, 5];

test("オフセットは、先頭から読み飛ばした分も読む", () => {
  assert.deepEqual(byOffset(rows, 0, 2), { rows: [9, 8], read: 2 });
  assert.deepEqual(byOffset(rows, 2, 2), { rows: [7, 6], read: 4 });
  assert.deepEqual(byOffset(rows, 4, 2), { rows: [5], read: 5 });
});

test("カーソルは、続きの行だけを読む", () => {
  assert.deepEqual(byCursor(rows, undefined, 2), { rows: [9, 8], read: 2 });
  assert.deepEqual(byCursor(rows, 8, 2), { rows: [7, 6], read: 2 });
  assert.deepEqual(byCursor(rows, 6, 2), { rows: [5], read: 1 });
  assert.deepEqual(byCursor(rows, 5, 2), { rows: [], read: 0 });
});

test("途中で先頭に行が増えると、オフセットでは同じ行がまた出て、カーソルでは出ない", () => {
  const grown = [10, ...rows];
  assert.deepEqual(byOffset(grown, 2, 2).rows, [8, 7]);
  assert.deepEqual(byCursor(grown, 8, 2).rows, [7, 6]);
});
