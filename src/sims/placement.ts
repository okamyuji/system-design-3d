/** 上限の一覧で範囲を分け、何番目の範囲に入るかを返す */
export function byRange(id: number, limits: number[]): number {
  return limits.filter((limit) => id > limit).length;
}

export function byModulo(hash: number, nodes: number): number {
  return hash % nodes;
}

/** リング上の位置から時計回りに進み、最初に当たるノードを返す */
export function byRing(hash: number, ring: Record<string, number>): string {
  const nodes = Object.entries(ring).sort(([, a], [, b]) => a - b);
  const owner = nodes.find(([, at]) => hash <= at) ?? nodes[0];
  if (!owner) throw new Error("リングにノードがありません");
  return owner[0];
}

export function moved<T>(
  keys: number[],
  before: (key: number) => T,
  after: (key: number) => T,
): number[] {
  return keys.filter((k) => before(k) !== after(k));
}

export function roundRobin(servers: string[], turn: number): string {
  return servers[turn % servers.length]!;
}

export function leastConnected(connections: Record<string, number>): string {
  const [first] = Object.entries(connections).sort(([, a], [, b]) => a - b);
  if (!first) throw new Error("サーバーがありません");
  return first[0];
}
