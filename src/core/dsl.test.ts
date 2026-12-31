import assert from "node:assert/strict";
import test from "node:test";
import { count, down, move, scene, step } from "./dsl.ts";

test("矢印の種類で届く、失敗、待ちを読み分ける", () => {
  assert.deepEqual(move("a>b"), { from: "a", to: "b", label: "", status: "ok" });
  assert.deepEqual(move("api1>db GET /items?id=1 > 0"), {
    from: "api1",
    to: "db",
    label: "GET /items?id=1 > 0",
    status: "ok",
  });
  assert.equal(move("a!>b 503").status, "fail");
  assert.equal(move("a?>b 応答待ち").status, "wait");
});

test("形の違う動きは、書いた文字列を添えて拒否する", () => {
  for (const text of ["", "a", "a>", ">b", "a>>b", "xa->b", " a>b", "a>b 1行目\n2行目"])
    assert.throws(() => move(text), new RegExp(`動きの書き方が違います: ${text}$`));
});

test("手順は動きと状態を省ける", () => {
  assert.deepEqual(step("題", "説明"), { title: "題", log: "説明", phases: [], state: {} });
});

test("状態は文字だけでも、件数や停止を付けても書ける", () => {
  const s = step("題", "説明", ["a>b x"], { a: "空", b: count(3, "3件"), c: down("停止") });
  assert.deepEqual(s.state, {
    a: { text: "空" },
    b: { text: "3件", count: 3 },
    c: { text: "停止", down: true },
  });
  assert.equal(s.phases.length, 1);
});

test("図は短い書き方のノードとシナリオから組み立てる", () => {
  const s = scene(
    "01-x",
    "節",
    "変化",
    { a: ["client", "利用者", 0, 1] },
    { ok: ["成功", [step("題", "説明")]] },
  );
  assert.deepEqual(s.nodes, [{ id: "a", kind: "client", label: "利用者", col: 0, row: 1 }]);
  assert.deepEqual(s.scenarios, [{ id: "ok", label: "成功", steps: [step("題", "説明")] }]);
  assert.deepEqual([s.id, s.section, s.change], ["01-x", "節", "変化"]);
});

test("動きは書いた順に分かれ、内側の配列にまとめた分だけが同時になる", () => {
  const s = step("", "", ["a>b", ["b>c", "b>d"], "c>b"]);
  assert.deepEqual(
    s.phases.map((p) => p.map((m) => `${m.from}>${m.to}`)),
    [["a>b"], ["b>c", "b>d"], ["c>b"]],
  );
});
