export type Policy = "lru" | "lfu";

export interface Access {
  key: string;
  hit: boolean;
  evicted: string | undefined;
  kept: string[];
}

/** キーを順に読んだときの、ヒット、追い出し、残ったキーを1回ずつ返す */
export function runCache(capacity: number, policy: Policy, keys: string[]): Access[] {
  // Map は入れた順を保つ。使うたびに入れ直すので、先頭が最も長く使われていないキーになる
  const uses = new Map<string, number>();
  return keys.map((key) => {
    const hit = uses.has(key);
    let evicted: string | undefined;
    if (!hit && uses.size === capacity) {
      const entries = [...uses];
      if (policy === "lfu") entries.sort(([, a], [, b]) => a - b);
      evicted = entries[0]![0];
      uses.delete(evicted);
    }
    const used = uses.get(key) ?? 0;
    uses.delete(key);
    uses.set(key, used + 1);
    return { key, hit, evicted, kept: [...uses.keys()] };
  });
}
