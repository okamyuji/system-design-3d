import { step } from "./core/dsl.ts";
import { involved, stepFrom } from "./core/player.ts";
import { stateDuring, totalMs } from "./core/timeline.ts";
import type { Scenario, Scene } from "./core/types.ts";
import { examples } from "./scenes/examples.ts";
import { chapters } from "./scenes/index.ts";
import { Stage } from "./stage/index.ts";

/** 自動再生で、動きが終わってから次へ進むまでの、説明を読む時間 */
const READ_MS = 1700;
const IDLE = step("", "");

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} がありません`);
  return found as T;
}

const sceneSelect = el<HTMLSelectElement>("scene");
const scenarioSelect = el<HTMLSelectElement>("scenario");
const playButton = el("play");
const log = el<HTMLOListElement>("log");
const stage = new Stage(el("stage"));
const scenes = chapters.flatMap((c) => c.scenes);

let scene: Scene = scenes[0]!;
let scenario: Scenario = scene.scenarios[0]!;
// 0 は「まだ何も送っていない」初期状態。選んだだけでは動かさない
let position = 0;
let timer: number | undefined;

function render(): void {
  const { steps } = scenario;
  const at = position;
  stage.show({
    step: steps[at - 1] ?? IDLE,
    stateAt: (elapsed) => stateDuring(steps, at, elapsed),
    involved: involved(steps, position),
  });
  el("counter").textContent = `${position} / ${steps.length}`;
  el("step-title").textContent = steps[position - 1]?.title ?? "「次へ」で1手順目を始めます";
  log.replaceChildren(
    ...steps.slice(0, position).map((s, i) => {
      const li = document.createElement("li");
      li.textContent = s.log;
      li.classList.toggle("current", i === position - 1);
      return li;
    }),
  );
  log.lastElementChild?.scrollIntoView({ block: "nearest" });
  const params = new URLSearchParams({ scene: scene.id, sc: scenario.id, step: `${position}` });
  history.replaceState(null, "", `?${params}`);
}

function selectScenario(id: string | null, step: string | null = null): void {
  scenario = scene.scenarios.find((s) => s.id === id) ?? scene.scenarios[0]!;
  scenarioSelect.value = scenario.id;
  position = stepFrom(step, scenario.steps.length);
  render();
}

function selectScene(
  id: string | null,
  sc: string | null = null,
  step: string | null = null,
): void {
  scene = scenes.find((s) => s.id === id) ?? scenes[0]!;
  sceneSelect.value = scene.id;
  scenarioSelect.replaceChildren(...scene.scenarios.map((s) => new Option(s.label, s.id)));
  el("change").textContent = scene.change;
  const example = examples[scene.id];
  el("example").textContent = example ? `説明用の例の数値: ${example}` : "";
  stage.load(scene);
  selectScenario(sc, step);
}

function go(delta: number): void {
  position = Math.min(Math.max(position + delta, 0), scenario.steps.length);
  render();
}

function stop(): void {
  window.clearTimeout(timer);
  timer = undefined;
  playButton.textContent = "自動再生";
}

/** 1手順進め、その動きがすべて届いて説明を読む時間もたってから、次へ進む */
function advance(): void {
  go(1);
  const finished = position === scenario.steps.length;
  const wait = totalMs(scenario.steps[position - 1]!) + READ_MS;
  timer = window.setTimeout(finished ? stop : advance, finished ? 0 : wait);
}

function play(): void {
  if (position === scenario.steps.length) position = 0;
  playButton.textContent = "停止";
  advance();
}

/** 利用者の操作では、必ず自動再生を止めてから動かす */
function on(id: string, type: string, action: () => void): void {
  el(id).addEventListener(type, () => {
    stop();
    action();
  });
}

sceneSelect.append(
  ...chapters.map((c) => {
    const group = document.createElement("optgroup");
    group.label = c.title;
    group.append(...c.scenes.map((s) => new Option(s.section, s.id)));
    return group;
  }),
);
on("scene", "change", () => selectScene(sceneSelect.value));
on("scenario", "change", () => selectScenario(scenarioSelect.value));
on("prev", "click", () => go(-1));
on("next", "click", () => go(1));
playButton.addEventListener("click", () => (timer === undefined ? play() : stop()));
el("view").addEventListener("click", () => stage.resetView());

const params = new URLSearchParams(location.search);
selectScene(params.get("scene"), params.get("sc"), params.get("step"));

// 実ブラウザの検証が、描画の状態と図のデータを読むための窓口
Object.assign(window, {
  __demo: {
    scenes,
    settled: () => stage.settled(),
    renderCalls: () => stage.renderCalls(),
  },
});
