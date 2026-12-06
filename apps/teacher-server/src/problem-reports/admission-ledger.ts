/** How many uploads one sender may start per rolling window. */
export interface AdmissionLimit {
  readonly attempts: number;
  readonly windowMs: number;
}

/**
 * Upload attempts per sender, in memory only, so a restart starts every sender afresh. Every
 * upload whose body is read counts, whatever its outcome. Memory stays bounded: a sender keeps at
 * most `limit.attempts` times, and at most `capacity` senders are tracked; while that many are
 * active, new senders are refused.
 */
export class AdmissionLedger<Sender> {
  /** Ordered by each sender's latest attempt, oldest first. */
  private readonly senders = new Map<Sender, readonly number[]>();

  public constructor(
    private readonly limit: AdmissionLimit,
    private readonly now: () => number,
    private readonly capacity: number,
  ) {}

  /** Senders still tracked. */
  public get size(): number {
    return this.senders.size;
  }

  /** Records an attempt by `sender` and returns true, or returns false when it is over its limit. */
  public admit(sender: Sender): boolean {
    const now = this.now();
    const since = now - this.limit.windowMs;
    this.forgetIdle(since);
    const recent = (this.senders.get(sender) ?? []).filter((time) => time > since);
    if (recent.length >= this.limit.attempts) return false;
    if (!this.senders.has(sender) && this.senders.size >= this.capacity) return false;
    this.senders.delete(sender);
    this.senders.set(sender, [...recent, now]);
    return true;
  }

  /** Drops senders with no attempt in the window; only those at the front need looking at. */
  private forgetIdle(since: number): void {
    for (const [sender, times] of this.senders) {
      if (times.some((time) => time > since)) return;
      this.senders.delete(sender);
    }
  }
}
