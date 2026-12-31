export function majority(nodes: number): number {
  return Math.floor(nodes / 2) + 1;
}

/** 各ノードに届いたログの位置から、確定してよい位置を求める */
export function committedIndex(received: number[]): number {
  return received.toSorted((a, b) => b - a)[majority(received.length) - 1]!;
}
