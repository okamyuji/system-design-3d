export interface Arrival {
  /** 起きた時刻（分） */
  event: number;
  /** 届いた時刻（分） */
  arrival: number;
}

/** 重ならない一定幅の窓で数える。窓が閉じて猶予も過ぎてから届いた分は late に分ける */
export function tumble(
  events: Arrival[],
  size: number,
  grace: number,
): { counts: Map<number, number>; late: Arrival[] } {
  const counts = new Map<number, number>();
  const late: Arrival[] = [];
  for (const e of events) {
    const start = Math.floor(e.event / size) * size;
    if (e.arrival >= start + size + grace) late.push(e);
    else counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  return { counts, late };
}
