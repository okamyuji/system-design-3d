import { stateAt } from "./player.ts";
import type { Move, NodeState, Step } from "./types.ts";

export const MOVE_MS = 900;
/** 次の動きが出発するまでの時間。届いたことが分かるように、少し間を置く */
export const PHASE_MS = 1100;

export function totalMs(step: Step): number {
  return step.phases.length === 0 ? 0 : (step.phases.length - 1) * PHASE_MS + MOVE_MS;
}

/** 今動いている順番と、その進み具合（0から1）。前の動きが届くまで次の番号にならない */
export function phaseAt(step: Step, elapsed: number): { index: number; t: number } {
  const index = Math.min(Math.floor(elapsed / PHASE_MS), step.phases.length - 1);
  return { index, t: Math.min((elapsed - index * PHASE_MS) / MOVE_MS, 1) };
}

/** そのノードの状態が変わる時刻。届く前に「受け取った」と見せないために分ける */
function changeAt(step: Step, id: string, state: NodeState, opening: boolean): number {
  const index = step.phases.findLastIndex((p) => p.some((m) => m.from === id || m.to === id));
  if (index < 0) return opening || state.down ? 0 : totalMs(step);
  const waitsForEnd = step.phases[index]!.some((m) =>
    m.status === "ok" ? m.to === id : m.from === id,
  );
  return index * PHASE_MS + (waitsForEnd && !state.down ? MOVE_MS : 0);
}

/** n 手順目が始まって elapsed ミリ秒後の状態 */
export function stateDuring(steps: Step[], n: number, elapsed: number): Record<string, NodeState> {
  const step = steps[n - 1];
  if (!step) return {};
  const changed = Object.entries(step.state).filter(
    ([id, state]) => elapsed >= changeAt(step, id, state, n === 1),
  );
  return { ...stateAt(steps, n - 1), ...Object.fromEntries(changed) };
}

/** 何番目の動きかを示す印。1つの手順に続きの動きがあるときだけ付ける */
export function orderMark(step: Step, index: number): string {
  return step.phases.length > 1 ? `${index + 1}. ` : "";
}

export function packetText(move: Move, order: string): string {
  return order + move.label + (move.status === "fail" ? " ×" : "");
}
