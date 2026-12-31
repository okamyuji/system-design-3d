export interface Bucket {
  tokens: number;
  /** 最後に補充した時刻（秒） */
  at: number;
}

export function take(
  bucket: Bucket,
  now: number,
  limit: { capacity: number; perSecond: number },
): { allowed: boolean; bucket: Bucket } {
  const refilled = bucket.tokens + (now - bucket.at) * limit.perSecond;
  const tokens = Math.min(limit.capacity, refilled);
  const allowed = tokens >= 1;
  return { allowed, bucket: { tokens: allowed ? tokens - 1 : tokens, at: now } };
}

/** 試行が n 回失敗した後の待ち時間。揺らぎは含まない */
export function backoff(n: number, base: number, max: number): number {
  return Math.min(base * 2 ** n, max);
}

export interface Breaker {
  mode: "closed" | "open" | "half-open";
  calls: number;
  failures: number;
  openedAt: number;
}

export interface BreakerRule {
  minCalls: number;
  maxFailureRate: number;
  coolDown: number;
  probes: number;
}

export function closed(): Breaker {
  return { mode: "closed", calls: 0, failures: 0, openedAt: 0 };
}

/** 相手へ送ったら成否は ok になる、という呼び出しを1回試みる */
export function call(
  breaker: Breaker,
  ok: boolean,
  now: number,
  rule: BreakerRule,
): { sent: boolean; breaker: Breaker } {
  if (breaker.mode === "open" && now - breaker.openedAt < rule.coolDown)
    return { sent: false, breaker };
  const probing = breaker.mode !== "closed";
  const calls = breaker.mode === "open" ? 1 : breaker.calls + 1;
  const failures = breaker.failures + (ok ? 0 : 1);
  const tooMany = calls >= rule.minCalls && failures / calls > rule.maxFailureRate;
  const next = (mode: Breaker["mode"], openedAt: number): { sent: boolean; breaker: Breaker } => ({
    sent: true,
    breaker: { mode, calls, failures, openedAt },
  });
  if (probing ? !ok : tooMany) return next("open", now);
  if (!probing) return next("closed", 0);
  return calls >= rule.probes ? { sent: true, breaker: closed() } : next("half-open", 0);
}
