import assert from "node:assert/strict";
import test from "node:test";
import { tumble } from "./windows.ts";

const at = (event: number, arrival = event) => ({ event, arrival });

test("起きた時刻で窓に分け、境界の時刻は次の窓に入れる", () => {
  const r = tumble([at(0), at(4.9), at(5), at(9)], 5, 0);
  assert.deepEqual(
    [...r.counts],
    [
      [0, 2],
      [5, 2],
    ],
  );
  assert.deepEqual(r.late, []);
});

test("遅れて届いても、猶予の内なら元の窓に数える", () => {
  const r = tumble([at(4, 6)], 5, 2);
  assert.deepEqual([...r.counts], [[0, 1]]);
});

test("猶予が終わる時刻ちょうどに届いた分からは、窓に数えない", () => {
  const late = at(4, 7);
  const r = tumble([at(4, 6.9), late], 5, 2);
  assert.deepEqual([...r.counts], [[0, 1]]);
  assert.deepEqual(r.late, [late]);
});
