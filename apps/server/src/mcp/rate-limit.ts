const WINDOW_MS = 60_000;

export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private prunedAt = 0;

  constructor(private readonly limit: number) {}

  /** Returns the seconds to wait when the key is over its limit, otherwise 0. */
  hit(key: string, now = Date.now()): number {
    this.prune(now);
    let window = this.windows.get(key);
    if (!window || now - window.start >= WINDOW_MS) {
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    window.count++;
    return window.count > this.limit ? Math.ceil((window.start + WINDOW_MS - now) / 1000) : 0;
  }

  /** Expired windows would otherwise pile up, one per distinct key ever seen. */
  private prune(now: number) {
    if (now - this.prunedAt < WINDOW_MS) return;
    this.prunedAt = now;
    for (const [key, window] of this.windows) {
      if (now - window.start >= WINDOW_MS) this.windows.delete(key);
    }
  }
}
