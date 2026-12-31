import type { NodeState, Scene, Step } from "./types.ts";

export function stepFrom(raw: string | null, total: number): number {
  return Math.min(Number(/^\d+/.exec(String(raw))?.[0] ?? 0), total);
}

/** 先頭から n 手順目までの積み上げ。途中の手順を直接開いても同じ表示になる */
export function stateAt(steps: Step[], n: number): Record<string, NodeState> {
  return Object.assign({}, ...steps.slice(0, n).map((s) => s.state));
}

export function involved(steps: Step[], n: number): Set<string> {
  const step = steps[n - 1];
  if (!step) return new Set();
  return new Set([
    ...step.phases.flat().flatMap((m) => [m.from, m.to]),
    ...Object.keys(step.state),
  ]);
}

export function linksOf(scene: Scene): [string, string][] {
  const links = new Map<string, [string, string]>();
  for (const m of scene.scenarios.flatMap((s) => s.steps).flatMap((s) => s.phases.flat())) {
    const [a, b] = [m.from, m.to].toSorted();
    links.set(`${a}>${b}`, [a!, b!]);
  }
  return [...links.values()];
}
