import type { Browser, Page } from "playwright";
import { chapters } from "../../src/scenes/index.ts";
import { check, failures, open, settle, VIEWS, watch } from "./report.ts";

const all = chapters.flatMap((c) => c.scenes);
const first = all[0]!;
const last = all.at(-1)!;
const total = last.scenarios[0]!.steps.length;

const counter = (page: Page) => page.locator("#counter").textContent();
const packetCount = (page: Page) => page.locator(".packet-label").count();

async function checkIcons(page: Page): Promise<void> {
  // headless のブラウザはアイコンを取りに行かないので、指定した先が画像かどうかを直接確かめる
  const icons = await page.$$eval("link[rel=icon]", (els) =>
    Promise.all(
      els.map(async (e) => (await fetch((e as HTMLLinkElement).href)).headers.get("content-type")),
    ),
  );
  check(icons.length === 2 && icons.every((t) => t?.startsWith("image/")), "アイコン", icons);
}

async function checkSelecting(page: Page): Promise<void> {
  const initial = `0 / ${first.scenarios[0]!.steps.length}`;
  check((await counter(page)) === initial, "初期表示", "0手順目でない");
  await page.selectOption("#scene", last.id);
  await page.waitForTimeout(150);
  check((await counter(page)) === `0 / ${total}`, "図の選択", "選んだだけで動いた");
  check((await packetCount(page)) === 0, "図の選択", "ラベルが残った");
  await page.click("#next");
  check(!(await page.evaluate(() => window.__demo.settled())), "動き", "移動せずに終わった");
  await page.click("#prev");
  check((await counter(page)) === `0 / ${total}`, "前へ", "初期状態に戻らない");
  check((await packetCount(page)) === 0, "前へ", "ラベルが残った");
}

async function checkAutoPlay(page: Page): Promise<void> {
  await page.click("#play");
  await page
    .waitForFunction(
      () => document.getElementById("counter")!.textContent!.startsWith("2 "),
      null,
      {
        timeout: 8000,
      },
    )
    .catch(() => failures.push("自動再生: 進まない"));
  await page.selectOption("#scenario", last.scenarios.at(-1)!.id);
  await page.waitForTimeout(3000);
  check((await counter(page))!.startsWith("0 "), "自動再生中の切り替え", "再生が止まらない");
  const button = await page.locator("#play").textContent();
  check(button === "自動再生", "自動再生中の切り替え", button);
}

/** 自動再生で次の手順へ進んだとき、前の手順の動きが終わっていたかを記録する */
function cutShort(): Promise<string[]> {
  return new Promise((done) => {
    const counter = document.getElementById("counter")!;
    const cut: string[] = [];
    let text = counter.textContent;
    let settled = true;
    const look = (): void => {
      if (counter.textContent !== text && !settled) cut.push(`${text} の途中で次へ進んだ`);
      text = counter.textContent;
      settled = window.__demo.settled();
      if (text.startsWith("3 ")) done(cut);
      else requestAnimationFrame(look);
    };
    document.getElementById("play")!.click();
    look();
  });
}

async function checkAutoPlayPace(page: Page): Promise<void> {
  const longest = all
    .flatMap((s) => s.scenarios.map((sc) => ({ s, sc })))
    .toSorted((a, b) => b.sc.steps[1]!.phases.length - a.sc.steps[1]!.phases.length)[0]!;
  await open(page, `?scene=${longest.s.id}&sc=${longest.sc.id}`);
  await settle(page);
  check((await page.evaluate(cutShort)).length === 0, "自動再生", "動きの途中で次の手順へ進んだ");
  await page.click("#play");
}

async function checkUrls(page: Page): Promise<void> {
  for (const [raw, expected] of [
    ["1.5", 1],
    ["-3", 0],
    ["abc", 0],
    ["999", total],
  ] as const) {
    await open(page, `?scene=${last.id}&step=${raw}`);
    const seen = await counter(page);
    check(seen === `${expected} / ${total}`, `step=${raw}`, seen);
  }
  await open(page, "?scene=zzz&sc=yyy");
  check((await page.locator("#scene").inputValue()) === first.id, "存在しない図", "先頭を開かない");
}

const spots = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".node-label")].map((e) => e.getBoundingClientRect().x),
  );
const gap = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));

/** 慣性で動き続けるので、止まるのを待ってから位置を読む */
async function still(page: Page): Promise<number[]> {
  const before = await spots(page);
  await page.waitForTimeout(200);
  const after = await spots(page);
  return gap(before, after) < 0.05 ? after : still(page);
}

async function drag(page: Page): Promise<void> {
  const box = (await page.locator("#stage").boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 330, box.y + 80, { steps: 4 });
  await page.mouse.up();
}

/** 大きさが変わった同じフレームの終わりに、キャンバスが空のままかどうか */
function blankOnResize(): Promise<boolean> {
  return new Promise((done) => {
    const stage = document.querySelector<HTMLElement>("#stage")!;
    new ResizeObserver((_, self) => {
      if (stage.clientWidth !== 800) return;
      self.disconnect();
      const probe = document.createElement("canvas");
      const ctx = probe.getContext("2d")!;
      ctx.drawImage(document.querySelector("canvas")!, 0, 0, probe.width, probe.height);
      const px = ctx.getImageData(0, 0, probe.width, probe.height).data;
      requestAnimationFrame(() => (stage.style.width = ""));
      done(px.every((v) => v === 0));
    }).observe(stage);
    stage.style.width = "800px";
  });
}

async function checkView(page: Page): Promise<void> {
  await settle(page);
  const initial = await spots(page);
  await drag(page);
  const turned = await still(page);
  check(gap(initial, turned) > 60, "視点", "ドラッグで回らない");
  check(!(await page.evaluate(blankOnResize)), "サイズ変更", "キャンバスが一瞬空になる");
  await page.setViewportSize({ width: 1284, height: 760 });
  check(gap(turned, await still(page)) < 30, "視点", "画面の幅が変わると視点が戻る");
  await page.setViewportSize({ width: 1280, height: 760 });
  // 回した勢いが残っているうちに押しても、初期の視点で止まること
  await drag(page);
  await page.click("#view");
  const off = gap(initial, await still(page));
  check(off < 3, "視点を戻す", `初期の視点との差 ${off}`);
}

/** 読者が触る操作を、動きのある状態で確かめる */
export async function operations(browser: Browser): Promise<void> {
  const page = await browser.newPage({ viewport: VIEWS[0]! });
  watch(page);
  await open(page);
  await checkIcons(page);
  await checkSelecting(page);
  await checkAutoPlay(page);
  await checkAutoPlayPace(page);
  await checkUrls(page);
  await checkView(page);
  await page.close();
}
