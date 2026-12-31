export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelBox extends Box {
  id: string;
  /** 今の手順に関係するラベル。必ず表示する */
  must: boolean;
}

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

const STEP = 12;
const REACH = 40;
// これより遠くへ動かすと、どのノードの名前か分からなくなる
const NEAR = 48;

function range(limit: number): number[] {
  return Array.from({ length: limit * 2 + 1 }, (_, i) => (i - limit) * STEP);
}

const OFFSETS = range(REACH)
  .flatMap((dx) => range(REACH).map((dy) => ({ dx, dy, far: Math.hypot(dx, dy) })))
  .sort((a, b) => a.far - b.far);
const NEAR_OFFSETS = OFFSETS.filter((o) => o.far <= NEAR);

function clamp(value: number, max: number): number {
  return Math.max(0, Math.min(value, max));
}

/** 重ならず画面からも出ない位置を、頼まれた位置に近い順に探す */
export function placeLabels(items: LabelBox[], view: { w: number; h: number }): Map<string, Box> {
  const placed = new Map<string, Box>();
  for (const item of [...items.filter((i) => i.must), ...items.filter((i) => !i.must)]) {
    for (const { dx, dy } of item.must ? OFFSETS : NEAR_OFFSETS) {
      const x = clamp(item.x + dx, view.w - item.w);
      const y = clamp(item.y + dy, view.h - item.h);
      const box = { x, y, w: item.w, h: item.h };
      if ([...placed.values()].some((p) => overlaps(p, box))) continue;
      placed.set(item.id, box);
      break;
    }
  }
  return placed;
}
