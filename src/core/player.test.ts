import assert from "node:assert/strict";
import test from "node:test";
import { count, scene, step } from "./dsl.ts";
import { involved, linksOf, stateAt, stepFrom } from "./player.ts";

test("URLの手順番号は範囲内の整数にそろえる", () => {
  const cases: [string | null, number][] = [
    [null, 0],
    ["", 0],
    ["abc", 0],
    ["NaN", 0],
    ["-3", 0],
    ["0", 0],
    ["1.5", 1],
    ["5", 5],
    ["6", 5],
    ["Infinity", 0],
  ];
  for (const [raw, expected] of cases) assert.equal(stepFrom(raw, 5), expected, String(raw));
  assert.equal(stepFrom("12", 20), 12);
});

const steps = [
  step("1", "", ["a>b"], { a: "空", b: count(1, "1件") }),
  step("2", "", ["b>c"], { b: "0件" }),
  step("3", "", [], { a: "済" }),
];

test("状態は先頭から積み上げ、後の値で置き換える", () => {
  assert.deepEqual(stateAt(steps, 0), {});
  assert.deepEqual(stateAt(steps, 1), { a: { text: "空" }, b: { text: "1件", count: 1 } });
  assert.deepEqual(stateAt(steps, 3), { a: { text: "済" }, b: { text: "0件" } });
});

test("関係するノードは、その手順の動きの両端と状態が変わったノードだけ", () => {
  assert.deepEqual([...involved(steps, 0)], []);
  assert.deepEqual([...involved(steps, 2)], ["b", "c"]);
  assert.deepEqual([...involved(steps, 3)], ["a"]);
});

test("つながりは全シナリオの動きから、向きの違いと重複を除いて作る", () => {
  const s = scene(
    "x",
    "",
    "",
    {},
    {
      one: ["", [step("", "", ["a>b", "b>a"])]],
      two: ["", [step("", "", ["a>b", "c>b"])]],
    },
  );
  assert.deepEqual(linksOf(s), [
    ["a", "b"],
    ["b", "c"],
  ]);
});

test("つなげると同じ文字列になる別の組も、別のつながりとして残す", () => {
  const s = scene("x", "", "", {}, { one: ["", [step("", "", ["a>bc", "ab>c"])]] });
  assert.deepEqual(linksOf(s), [
    ["a", "bc"],
    ["ab", "c"],
  ]);
});
