import type { Page } from "playwright";
import { phaseAt, PHASE_MS, stateDuring, totalMs } from "../../src/core/timeline.ts";
import type { Scene } from "../../src/core/types.ts";
import { check, open } from "./report.ts";

interface Sample {
  ms: number;
  labels: number;
  moving: number;
  states: Record<string, string>;
}

/** 「次へ」を押してから動きが終わるまで、画面に出ているものを毎フレーム記録する */
function record(): Promise<Sample[]> {
  return new Promise((done) => {
    const samples: Sample[] = [];
    document.getElementById("next")!.click();
    const start = performance.now();
    const look = (): void => {
      const nodes = [...document.querySelectorAll<HTMLElement>(".node-label")];
      samples.push({
        ms: performance.now() - start,
        labels: document.querySelectorAll(".packet-label").length,
        moving: document.querySelectorAll(".packet-label:not(.past)").length,
        states: Object.fromEntries(
          nodes.map((e) => [e.dataset["node"]!, e.querySelector("span")!.textContent]),
        ),
      });
      if (window.__demo.settled()) done(samples);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

// 記録と描画のフレームのずれ
const SLACK = 120;

/** 状態が変わる手順のうち、続きの動きが最も多いものを実際の速さで再生し、届く前に次が始まっていないかを確かめる */
export async function motion(page: Page, scene: Scene): Promise<void> {
  const candidates = scene.scenarios.flatMap((sc) => sc.steps.map((step, i) => ({ sc, step, i })));
  // 途中で変わる状態がない手順では、届く前に変わる不具合を見つけられない
  const changes = ({ sc, i }: (typeof candidates)[number]): number => {
    const texts = (ms: number) =>
      Object.entries(stateDuring(sc.steps, i + 1, ms)).map(([id, s]) => `${id}:${s.text}`);
    const start = new Set(texts(0));
    return texts(Infinity).filter((t) => !start.has(t)).length;
  };
  const score = (c: (typeof candidates)[number]): number =>
    c.step.phases.length + (changes(c) > 0 ? 100 : 0);
  const { sc, step, i } = candidates.toSorted((a, b) => score(b) - score(a))[0]!;
  await open(page, `?scene=${scene.id}&sc=${sc.id}&step=${i}`);
  await page.waitForFunction(() => window.__demo.settled());
  const samples = await page.evaluate(record);
  const sizes = step.phases.map((p) => p.filter((m) => m.label).length);
  const where = `動き ${scene.id}/${sc.id}#${i + 1}`;
  for (const [k, s] of samples.entries()) {
    const reached = phaseAt(step, s.ms + SLACK).index;
    const allowed = sizes.slice(0, reached + 1).reduce((a, b) => a + b, 0);
    check(s.labels <= allowed, where, `${s.ms}ms: まだ出発しないはずの動きが出ている`);
    check(s.moving <= Math.max(...sizes), where, `${s.ms}ms: 別の順番の動きが同時に進んでいる`);
    // 画面に残るのは直前のコマの内容なので、遅い環境でも直前の記録より古くはならない
    const drawnFrom = (samples[k - 1]?.ms ?? 0) - SLACK;
    const states = [
      stateDuring(sc.steps, i + 1, drawnFrom),
      stateDuring(sc.steps, i + 1, s.ms + SLACK),
    ];
    const wrong = Object.entries(s.states).filter(
      ([id, text]) => !states.some((x) => (x[id]?.text ?? "") === text),
    );
    check(wrong.length === 0, where, { 時刻: s.ms, その時刻に合わない状態: wrong });
  }
  const last = samples.at(-1)!;
  check(last.ms >= totalMs(step) - SLACK, where, `${last.ms}ms で終わった`);
  check(samples.length > step.phases.length * 3, where, `記録が ${samples.length} 回しかない`);
  check(last.ms < totalMs(step) + PHASE_MS, where, `${last.ms}ms かかった`);
}
