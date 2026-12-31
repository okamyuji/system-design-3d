import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { examples } from "./examples.ts";
import { chapters } from "./index.ts";

const scenes = chapters.flatMap((c) => c.scenes);
const rows = [
  ...readFileSync("docs/scenes.md", "utf8").matchAll(/^\| (\d\d-[\w-]+) +\|(.+)\|$/gm),
].map(([, id, rest]) => {
  const [section, , change, labels] = rest!.split(" | ").map((s) => s.trim());
  return { id, section, change, labels };
});

test("一覧と図で、ID、節名、変化の説明、比べる流れが順番まで一致する", () => {
  assert.deepEqual(
    scenes.map((s) => ({
      id: s.id,
      section: s.section,
      change: s.change,
      labels: s.scenarios.map((sc) => sc.label).join(" / "),
    })),
    rows,
  );
});

test("例の数値の注記は、実在する図だけを指す", () => {
  const known = new Set(scenes.map((s) => s.id));
  assert.deepEqual(
    Object.keys(examples).filter((id) => !known.has(id)),
    [],
  );
});

for (const s of scenes) {
  const ids = new Set(s.nodes.map((n) => n.id));

  test(`${s.id}: 動きと状態は、図にあるノードだけを指す`, () => {
    for (const st of s.scenarios.flatMap((sc) => sc.steps)) {
      for (const m of st.phases.flat()) {
        assert.ok(ids.has(m.from) && ids.has(m.to), `${st.title}: ${m.from}>${m.to}`);
        assert.notEqual(m.from, m.to, st.title);
      }
      for (const id of Object.keys(st.state)) assert.ok(ids.has(id), `${st.title}: ${id}`);
    }
  });

  test(`${s.id}: どの手順でも何かが動くか変わり、どのシナリオにもデータの動きがある`, () => {
    for (const sc of s.scenarios) {
      assert.ok(sc.steps.length >= 3, `${sc.id} の手順が少ない`);
      assert.ok(
        sc.steps.some((st) => st.phases.length > 0),
        `${sc.id} に動きがない`,
      );
      for (const st of sc.steps)
        assert.ok(st.phases.length + Object.keys(st.state).length > 0, `${sc.id}: ${st.title}`);
    }
  });

  test(`${s.id}: 同時に進む動きは、互いの結果を待つ関係にない`, () => {
    for (const st of s.scenarios.flatMap((sc) => sc.steps))
      for (const phase of st.phases) {
        assert.ok(phase.length > 0, st.title);
        const receivers = new Set(phase.map((m) => m.to));
        const early = phase.filter((m) => receivers.has(m.from)).map((m) => `${m.from}>${m.to}`);
        assert.deepEqual(early, [], `${st.title}: 受け取る前に送っている`);
      }
  });

  // 人や時計のように自分から動き出すもの以外は、何かを受け取ってから送る
  const starters = new Set(
    s.nodes.filter((n) => ["client", "control"].includes(n.kind)).map((n) => n.id),
  );

  test(`${s.id}: 続きの動きは、その手順でまだ出てきていないノードから始まらない`, () => {
    for (const sc of s.scenarios)
      for (const st of sc.steps) {
        const seen = new Set<string>(st.phases[0]?.flatMap((m) => [m.from, m.to]));
        for (const phase of st.phases) {
          const sudden = phase
            .filter((m) => !seen.has(m.from) && !starters.has(m.from))
            .map((m) => `${m.from}>${m.to}`);
          assert.deepEqual(sudden, [], `${sc.id}: ${st.title}`);
          for (const m of phase) seen.add(m.from).add(m.to);
        }
      }
  });

  test(`${s.id}: 使わないノードと同じ場所のノードがなく、積む箱は12個まで`, () => {
    const steps = s.scenarios.flatMap((sc) => sc.steps);
    const used = new Set(
      steps.flatMap((st) => [
        ...st.phases.flat().flatMap((m) => [m.from, m.to]),
        ...Object.keys(st.state),
      ]),
    );
    assert.deepEqual(
      [...ids].filter((id) => !used.has(id)),
      [],
    );
    for (const [i, a] of s.nodes.entries())
      for (const b of s.nodes.slice(i + 1))
        assert.ok(Math.hypot(a.col - b.col, a.row - b.row) >= 0.9, `${a.id} と ${b.id} が近い`);
    for (const st of steps)
      for (const v of Object.values(st.state)) assert.ok((v.count ?? 0) <= 12, st.title);
  });
}
