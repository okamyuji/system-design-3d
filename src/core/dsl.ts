import type { Move, MoveStatus, NodeKind, NodeState, Scene, Step } from "./types.ts";

const STATUS: Record<string, MoveStatus> = { "": "ok", "!": "fail", "?": "wait" };

/** "from>to 荷物" を読む。"!>" は届かない動き、"?>" は途中で待つ動き */
export function move(text: string): Move {
  const m = /^(\w+)([!?]?)>(\w+)(?: (.+))?$/.exec(text);
  if (!m) throw new Error(`動きの書き方が違います: ${text}`);
  const [, from, mark, to, label] = m;
  return { from: from!, to: to!, label: label ?? "", status: STATUS[mark!]! };
}

export function count(n: number, text: string): NodeState {
  return { text, count: n };
}

export function down(text: string): NodeState {
  return { text, down: true };
}

/** moves は順番に起きる。同時に起きる動きだけを内側の配列にまとめる */
export function step(
  title: string,
  log: string,
  moves: (string | string[])[] = [],
  state: Record<string, string | NodeState> = {},
): Step {
  return {
    title,
    log,
    phases: moves.map((m) => [m].flat().map(move)),
    state: Object.fromEntries(
      Object.entries(state).map(([id, s]) => [id, typeof s === "string" ? { text: s } : s]),
    ),
  };
}

type NodeSpec = [kind: NodeKind, label: string, col: number, row: number];

export function scene(
  id: string,
  section: string,
  change: string,
  nodes: Record<string, NodeSpec>,
  scenarios: Record<string, [label: string, steps: Step[]]>,
): Scene {
  return {
    id,
    section,
    change,
    nodes: Object.entries(nodes).map(([key, [kind, label, col, row]]) => ({
      id: key,
      kind,
      label,
      col,
      row,
    })),
    scenarios: Object.entries(scenarios).map(([key, [label, steps]]) => ({
      id: key,
      label,
      steps,
    })),
  };
}
