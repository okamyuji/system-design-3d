import assert from "node:assert/strict";
import test from "node:test";
import { createGenerator, snowflake } from "./snowflake.ts";

test("時刻、データセンター、ワーカー、連番を、上の桁から順に詰める", () => {
  assert.equal(snowflake({ time: 0, dc: 0, worker: 0, seq: 5 }), 5n);
  assert.equal(snowflake({ time: 0, dc: 0, worker: 1, seq: 0 }), 4096n);
  assert.equal(snowflake({ time: 0, dc: 1, worker: 0, seq: 0 }), 131072n);
  assert.equal(snowflake({ time: 1, dc: 0, worker: 0, seq: 0 }), 4194304n);
  assert.equal(snowflake({ time: 1, dc: 1, worker: 1, seq: 1 }), 4194304n + 131072n + 4097n);
});

test("同じミリ秒では連番が増え、時刻が進むと0に戻る", () => {
  const next = createGenerator(1, 1);
  assert.deepEqual(next(100), { time: 100, dc: 1, worker: 1, seq: 0 });
  assert.equal(next(100).seq, 1);
  assert.equal(next(100).seq, 2);
  assert.deepEqual(next(101), { time: 101, dc: 1, worker: 1, seq: 0 });
});

test("時刻が戻ったら、発行せずにエラーにする", () => {
  const next = createGenerator(1, 1);
  next(100);
  assert.throws(() => next(99), /時刻が戻りました: 100 → 99/);
  assert.equal(next(100).seq, 1);
});

test("1ミリ秒に4096個を超えたら、発行せずにエラーにする", () => {
  const next = createGenerator(1, 1);
  for (let i = 0; i < 4096; i++) assert.equal(next(100).seq, i);
  assert.throws(() => next(100), /4096個を使い切りました/);
  assert.equal(next(101).seq, 0);
});
