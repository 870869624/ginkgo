/**
 * 单实例内的登录尝试节流。账号级锁定写在数据库（多实例同样生效），
 * 这里补一层按来源 IP 的滑动窗口，挡住同一出口 IP 轮换账号的暴力尝试。
 */
export type IpLimiter = {
  check(key: string, now?: number): { allowed: boolean; retryAfterMs: number };
  recordFailure(key: string, now?: number): void;
  reset(key: string): void;
  size(): number;
};

export function createIpLimiter(options: { windowMs: number; max: number }): IpLimiter {
  const entries = new Map<string, number[]>();

  function prune(key: string, now: number) {
    const list = entries.get(key);
    if (!list) return [] as number[];
    const kept = list.filter((ts) => now - ts < options.windowMs);
    if (kept.length) entries.set(key, kept);
    else entries.delete(key);
    return kept;
  }

  return {
    check(key, now = Date.now()) {
      const list = prune(key, now);
      if (list.length < options.max) return { allowed: true, retryAfterMs: 0 };
      return { allowed: false, retryAfterMs: Math.max(0, list[0] + options.windowMs - now) };
    },
    recordFailure(key, now = Date.now()) {
      const list = prune(key, now);
      list.push(now);
      entries.set(key, list);
      // 防止大量伪造来源把内存撑大。
      if (entries.size > 10_000) {
        entries.forEach((timestamps, candidate) => {
          if (timestamps.every((timestamp) => now - timestamp >= options.windowMs)) entries.delete(candidate);
        });
      }
    },
    reset(key) {
      entries.delete(key);
    },
    size() {
      return entries.size;
    },
  };
}

/** 只取代理链中最靠近应用的一跳（需配合 TRUST_PROXY 正确配置）。 */
export function clientIp(headers: Record<string, unknown>, socketAddress?: string): string {
  const forwarded = headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof raw === "string" && raw.trim()) {
    return raw.split(",")[0]!.trim();
  }
  const real = headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  return socketAddress || "unknown";
}
