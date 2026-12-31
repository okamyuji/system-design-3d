// 全図、全部の流れ、全手順を実ブラウザで開き、表示の食い違いと崩れを探す。
// 使い方: node scripts/verify.ts [--shots] [--dist] [図のIDの先頭...]
import { mkdir } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { type Browser, chromium } from "playwright";
import { createServer, preview } from "vite";
import { chapters } from "../src/scenes/index.ts";
import { operations } from "./verify/operations.ts";
import { motion } from "./verify/motion.ts";
import { failures, server, VIEWS, watch } from "./verify/report.ts";
import { walk } from "./verify/walk.ts";

const args = process.argv.slice(2);
const shots = args.includes("--shots");
const only = args.filter((a) => !a.startsWith("--"));
// 描画もCPUで行うので、CPUの数より多く動かすとコマが飛び、時刻の検証が誤って失敗する
const CPUS = availableParallelism();
const BROWSERS = Math.min(4, Math.ceil(CPUS / 2));
const PAGES = 2;
const PLAYERS = Math.min(BROWSERS, Math.ceil(CPUS / 4));

const scenes = chapters
  .flatMap((c) => c.scenes)
  .filter((s) => only.length === 0 || only.some((o) => s.id.startsWith(o)));
if (scenes.length === 0) throw new Error(`当てはまる図がありません: ${only.join(" ")}`);
const jobs = VIEWS.flatMap((view) => scenes.map((scene) => ({ view, scene })));
const moving = [...scenes];

async function work(browser: Browser): Promise<number> {
  const job = jobs.shift();
  if (!job) return 0;
  const page = await browser.newPage({ viewport: job.view, reducedMotion: "reduce" });
  watch(page);
  const seen = await walk(page, job.scene, job.view.name, shots);
  await page.close();
  return seen + (await work(browser));
}

async function play(browser: Browser): Promise<void> {
  const scene = moving.shift();
  if (!scene) return;
  const page = await browser.newPage({ viewport: VIEWS[0]! });
  watch(page);
  await motion(page, scene);
  await page.close();
  await play(browser);
}

const site = args.includes("--dist")
  ? await preview({ logLevel: "error", preview: server })
  : await (await createServer({ logLevel: "error", server })).listen();
// headless の Chromium は GPU がないため、ソフトウェア実装の WebGL を明示的に許可する。
// 描画は1つのブラウザの中では並行に進まないので、ブラウザを分けて待ち時間を縮める
const browsers = await Promise.all(
  Array.from({ length: BROWSERS }, () =>
    chromium.launch({ args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] }),
  ),
);
if (shots) await mkdir("shots", { recursive: true });
const walks = browsers.flatMap((b) => Array.from({ length: PAGES }, () => work(b)));
const seen = await Promise.all(walks);
// 動きの途中を見る検証は、ほかの検証で混み合わない状態にしてから動かす
await operations(browsers[0]!);
await Promise.all(browsers.slice(0, PLAYERS).map(play));
await Promise.all(browsers.map((b) => b.close()));
await site.close();

for (const f of failures) console.log(`NG ${f}`);
console.log(`検証した画面: ${seen.reduce((a, b) => a + b, 0)} / 問題: ${failures.length}`);
process.exitCode = failures.length === 0 ? 0 : 1;
