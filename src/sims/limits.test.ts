import assert from "node:assert/strict";
import test from "node:test";
import { backoff, call, closed, take } from "./limits.ts";

const LIMIT = { capacity: 10, perSecond: 1 };

test("トークンは経過した秒数だけ補充され、上限を超えない", () => {
  assert.deepEqual(take({ tokens: 10, at: 1000 }, 1200, LIMIT), {
    allowed: true,
    bucket: { tokens: 9, at: 1200 },
  });
  assert.equal(take({ tokens: 3, at: 1000 }, 1002, LIMIT).bucket.tokens, 4);
});

test("補充の速さは、1秒あたりの個数で決まる", () => {
  const fast = { capacity: 10, perSecond: 2 };
  assert.equal(take({ tokens: 0, at: 0 }, 3, fast).bucket.tokens, 5);
});

test("トークンが尽きたら拒否し、1秒後には1件だけ通す", () => {
  const empty = { tokens: 0, at: 1200 };
  const refused = take(empty, 1200, LIMIT);
  assert.deepEqual(refused, { allowed: false, bucket: empty });
  const next = take(refused.bucket, 1201, LIMIT);
  assert.deepEqual(next, { allowed: true, bucket: { tokens: 0, at: 1201 } });
  assert.equal(take(next.bucket, 1201, LIMIT).allowed, false);
});

test("待ち時間は1、2、4秒と倍になり、上限で止まる", () => {
  assert.deepEqual(
    [0, 1, 2, 5, 6].map((n) => backoff(n, 1, 32)),
    [1, 2, 4, 32, 32],
  );
});

const RULE = { minCalls: 4, maxFailureRate: 0.5, coolDown: 30, probes: 3 };
const run = (results: boolean[], start = closed(), at = 0) =>
  results.reduce((b, ok) => call(b, ok, at, RULE).breaker, start);

test("失敗率が50%を超えたら遮断し、ちょうど50%では遮断しない", () => {
  assert.equal(run([true, true, false, false]).mode, "closed");
  assert.equal(run([true, false, false, false]).mode, "open");
});

test("最低試行回数に届くまでは、全部失敗しても遮断しない", () => {
  assert.equal(run([false, false, false]).mode, "closed");
  assert.equal(run([false, false, false, false]).mode, "open");
});

test("遮断中は相手へ送らず、30秒たつと試しに送る", () => {
  const open = run([false, false, false, false], closed(), 100);
  assert.deepEqual(call(open, true, 129, RULE), { sent: false, breaker: open });
  const probe = call(open, true, 130, RULE);
  assert.equal(probe.sent, true);
  assert.equal(probe.breaker.mode, "half-open");
});

test("試しの送信が3回続けて成功したら元に戻り、記録も空になる", () => {
  const open = run([false, false, false, false]);
  const two = run([true, true], open, 30);
  assert.equal(two.mode, "half-open");
  const three = call(two, true, 31, RULE);
  assert.deepEqual(three, { sent: true, breaker: closed() });
});

test("試しの送信が失敗したら、その時刻からもう一度遮断する", () => {
  const open = run([false, false, false, false]);
  const again = run([true, false], open, 30);
  assert.equal(again.mode, "open");
  assert.equal(call(again, true, 59, RULE).sent, false);
  assert.equal(call(again, true, 60, RULE).sent, true);
});
