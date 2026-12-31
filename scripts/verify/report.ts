import type { Page } from "playwright";
import type { Scene } from "../../src/core/types.ts";

declare global {
  interface Window {
    __demo: { scenes: Scene[]; settled: () => boolean; renderCalls: () => number };
  }
}

const PORT = 5176;
export const server = { port: PORT, strictPort: true };
const url = `http://localhost:${PORT}/`;

export const VIEWS = [
  { name: "wide", width: 1280, height: 760 },
  { name: "narrow", width: 390, height: 780 },
];

export const failures: string[] = [];

export function check(ok: boolean, where: string, detail: unknown): void {
  if (!ok) failures.push(`${where}: ${JSON.stringify(detail)}`);
}

export async function open(page: Page, query = ""): Promise<void> {
  await page.goto(url + query);
  await page.waitForFunction(() => "__demo" in window);
}

export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__demo.settled());
}

export function watch(page: Page): void {
  page.on("console", (m) => {
    // ReadPixels の警告は、この検証がキャンバスを読むことで出る
    if (["error", "warning"].includes(m.type()) && !m.text().includes("ReadPixels"))
      failures.push(`コンソール ${m.type()}: ${m.text()} ${m.location().url}`);
  });
  page.on("pageerror", (e) => failures.push(`例外: ${e.message}`));
}
