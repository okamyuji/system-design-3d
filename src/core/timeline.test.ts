import assert from "node:assert/strict";
import test from "node:test";
import { count, down, step } from "./dsl.ts";
import {
  MOVE_MS,
  orderMark,
  packetText,
  PHASE_MS,
  phaseAt,
  stateDuring,
  totalMs,
} from "./timeline.ts";

const relay = step("中継", "", ["a>b 要求", ["b>c 写し", "b>d 写し"], "c>b 応答"], {});

test("順番に書いた動きは、前の動きが届いてから出発する", () => {
  assert.ok(PHASE_MS > MOVE_MS);
  assert.deepEqual(phaseAt(relay, 0), { index: 0, t: 0 });
  assert.deepEqual(phaseAt(relay, MOVE_MS / 2), { index: 0, t: 0.5 });
  assert.deepEqual(phaseAt(relay, MOVE_MS), { index: 0, t: 1 });
  assert.deepEqual(phaseAt(relay, PHASE_MS - 1), { index: 0, t: 1 });
  assert.deepEqual(phaseAt(relay, PHASE_MS), { index: 1, t: 0 });
  assert.deepEqual(phaseAt(relay, PHASE_MS * 2 + MOVE_MS / 2), { index: 2, t: 0.5 });
  assert.deepEqual(phaseAt(relay, 1e9), { index: 2, t: 1 });
});

test("手順の長さは、最後の動きが届くまで", () => {
  assert.equal(totalMs(relay), PHASE_MS * 2 + MOVE_MS);
  assert.equal(totalMs(step("", "", ["a>b"])), MOVE_MS);
  assert.equal(totalMs(step("", "")), 0);
  assert.deepEqual(phaseAt(step("", ""), 0), { index: -1, t: 1 });
});

const text = (steps: ReturnType<typeof step>[], n: number, ms: number, id: string) =>
  stateDuring(steps, n, ms)[id]?.text;

test("受け手の状態は、届いた時点で変わる", () => {
  const steps = [step("", "", [], { b: "空" }), step("", "", ["a>b x"], { b: "1件" })];
  assert.equal(text(steps, 2, MOVE_MS - 1, "b"), "空");
  assert.equal(text(steps, 2, MOVE_MS, "b"), "1件");
});

test("受け取ってから送るノードの状態は、最後に送り出す時点で変わる", () => {
  const steps = [step("", "", [], { b: "空" }), step("", "", ["a>b x", "b>c x"], { b: "送った" })];
  assert.equal(text(steps, 2, PHASE_MS - 1, "b"), "空");
  assert.equal(text(steps, 2, PHASE_MS, "b"), "送った");
});

test("届かなかったときと待っているとき、送り手の状態は動きが止まってから変わる", () => {
  for (const arrow of ["!>", "?>"]) {
    const steps = [step("", "", [`a${arrow}b x`], { a: "結果", b: "そのまま" })];
    assert.equal(text(steps, 1, MOVE_MS - 1, "a"), undefined);
    assert.equal(text(steps, 1, MOVE_MS, "a"), "結果");
    assert.equal(text(steps, 1, 0, "b"), "そのまま");
  }
});

test("停止しているノードは、動きが向かう前から停止して見える", () => {
  const steps = [step("", "", ["a>b x", "b>c x"], { c: down("停止") })];
  assert.equal(text(steps, 1, PHASE_MS - 1, "c"), undefined);
  assert.equal(text(steps, 1, PHASE_MS, "c"), "停止");
});

test("動きに関わらない状態は、最初の手順では前提として、後の手順では結果として出す", () => {
  const steps = [
    step("", "", ["a>b"], { z: "前提" }),
    step("", "", ["a>b"], { z: count(1, "結果") }),
  ];
  assert.equal(text(steps, 1, 0, "z"), "前提");
  assert.equal(text(steps, 2, MOVE_MS - 1, "z"), "前提");
  assert.equal(text(steps, 2, MOVE_MS, "z"), "結果");
});

test("動きのない手順の状態は、すぐに変わる", () => {
  assert.equal(text([step("", "", ["a>b"]), step("", "", [], { a: "済" })], 2, 0, "a"), "済");
});

test("続きの動きがある手順だけに番号を付け、届かなかった動きに×を付ける", () => {
  assert.deepEqual([orderMark(relay, 0), orderMark(relay, 2)], ["1. ", "3. "]);
  assert.equal(orderMark(step("", "", [["a>b x", "a>c x"]]), 0), "");
  const [ok, lost] = step("", "", ["a>b 要求", "a!>b 要求"]).phases.flat();
  assert.equal(packetText(ok!, "1. "), "1. 要求");
  assert.equal(packetText(lost!, ""), "要求 ×");
});

test("0手順目には状態がない", () => {
  assert.deepEqual(stateDuring([relay], 0, 1e9), {});
});

test("同時に届く組でも、それぞれの受け手の状態は届いた時点で変わる", () => {
  const steps = [step("", "", [["a>b x", "a>c x"]], { b: "届いた", c: "届いた" })];
  for (const id of ["b", "c"]) {
    assert.equal(text(steps, 1, MOVE_MS - 1, id), undefined);
    assert.equal(text(steps, 1, MOVE_MS, id), "届いた");
  }
});

test("動きに関わらないノードの停止は、その手順の前提として最初から見せる", () => {
  const steps = [step("", "", ["a>b"]), step("", "", ["a>b"], { c: down("停止") })];
  assert.equal(text(steps, 2, 0, "c"), "停止");
});
