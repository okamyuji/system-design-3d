import type { Page } from "playwright";
import { overlaps } from "../../src/core/labels.ts";
import { involved } from "../../src/core/player.ts";
import { orderMark, packetText } from "../../src/core/timeline.ts";
import type { Scenario, Scene } from "../../src/core/types.ts";
import { check, open, settle } from "./report.ts";

/** 右側の説明と、荷物の札に出ている文字 */
function readTexts() {
  const texts = (selector: string) =>
    [...document.querySelectorAll(selector)].map((e) => e.textContent);
  const panel = document.querySelector("aside")!.getBoundingClientRect();
  const current = document.querySelector("#log li.current")?.getBoundingClientRect();
  return {
    counter: texts("#counter")[0],
    title: texts("#step-title")[0],
    logs: texts("#log li"),
    packets: texts(".packet-label"),
    logVisible: !current || current.bottom <= panel.bottom + 1,
  };
}

/** 表示中の札の位置。立体図の左上を原点にする */
function readLabels() {
  const stage = document.querySelector("#stage")!.getBoundingClientRect();
  const labels = [...document.querySelectorAll<HTMLElement>(".labels > div:not(.hidden)")];
  return {
    w: stage.width,
    h: stage.height,
    labels: labels.map((e) => {
      const r = e.getBoundingClientRect();
      const node = e.dataset["node"];
      return {
        node,
        text: e.innerText,
        x: r.x - stage.x,
        y: r.y - stage.y,
        w: r.width,
        h: r.height,
      };
    }),
  };
}

/** キャンバスを縮めて色の数を数える。何も描かれていなければ単色になる */
function countColors(): number {
  const probe = document.createElement("canvas");
  probe.width = 64;
  probe.height = 64;
  const ctx = probe.getContext("2d")!;
  ctx.drawImage(document.querySelector("canvas")!, 0, 0, 64, 64);
  return new Set(new Uint32Array(ctx.getImageData(0, 0, 64, 64).data.buffer)).size;
}

async function checkTexts(page: Page, sc: Scenario, k: number, where: string): Promise<void> {
  const seen = await page.evaluate(readTexts);
  const step = sc.steps[k - 1];
  const packets = (step?.phases ?? []).flatMap((phase, i) =>
    phase.filter((m) => m.label).map((m) => packetText(m, orderMark(step!, i))),
  );
  const logs = sc.steps.slice(0, k).map((x) => x.log);
  check(seen.counter === `${k} / ${sc.steps.length}`, where, `番号 ${seen.counter}`);
  check(!step || seen.title === step.title, where, `見出し ${seen.title}`);
  check(seen.logs.join() === logs.join(), where, "説明が違う");
  check(seen.packets.join() === packets.join(), where, { 期待: packets, 実際: seen.packets });
  check(seen.logVisible, where, "現在の説明が欄の外");
}

async function checkLabels(page: Page, need: string[], where: string): Promise<void> {
  const { w, h, labels } = await page.evaluate(readLabels);
  // 表示の丸めで1pxずれるぶんは見逃す
  const boxes = labels.map((l) => ({ ...l, x: l.x + 1, y: l.y + 1, w: l.w - 2, h: l.h - 2 }));
  const outside = boxes.filter((b) => b.x < 0 || b.y < 0 || b.x + b.w > w || b.y + b.h > h);
  const pairs = boxes.flatMap((a, i) =>
    boxes.slice(i + 1).flatMap((b) => (overlaps(a, b) ? [`${a.text} | ${b.text}`] : [])),
  );
  const hidden = need.filter((id) => !labels.some((l) => l.node === id));
  check(outside.length === 0, where, { 画面の外: outside.map((b) => b.text) });
  check(pairs.length === 0, where, { 重なり: pairs });
  check(hidden.length === 0, where, { 名前が出ていない: hidden });
}

/** 1つの図の全部の流れを、「次へ」を押しながら最後まで確かめる */
export async function walk(
  page: Page,
  scene: Scene,
  view: string,
  shots: boolean,
): Promise<number> {
  let seen = 0;
  for (const sc of scene.scenarios) {
    await open(page, `?scene=${scene.id}&sc=${sc.id}`);
    for (let k = 0; k <= sc.steps.length; k++) {
      if (k > 0) await page.click("#next");
      await settle(page);
      const where = `${view} ${scene.id}/${sc.id}#${k}`;
      const need = view === "wide" ? scene.nodes.map((n) => n.id) : [...involved(sc.steps, k)];
      await checkTexts(page, sc, k, where);
      await checkLabels(page, need, where);
      check((await page.evaluate(countColors)) > 8, where, "描画されていない");
      if (shots) await page.screenshot({ path: `shots/${scene.id}-${sc.id}-${k}-${view}.png` });
      seen++;
    }
  }
  return seen;
}
