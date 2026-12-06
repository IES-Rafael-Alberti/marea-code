/** How many uploads one sender may start per rolling window. */
export interface AdmissionLimit {
  readonly attempts: number;
  readonly windowMs: number;
}

/** Why a sender may not start another upload now. */
export type AdmissionRefusal = "sender-limit" | "sender-capacity";

/**
 * Upload attempts per sender, in memory only, so a restart starts every sender afresh. The
 * route records every attempt it admits, before any lookup, whatever happens next: read or
 * refused unread, stored or not. Memory stays bounded: a sender keeps at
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

  /** Attempts kept for `sender`; never more than its limit. */
  public recorded(sender: Sender): number {
    return this.senders.get(sender)?.length ?? 0;
  }

  /** Why `sender` may not start an upload now, or null when it may. Records nothing. */
  public refusal(sender: Sender): AdmissionRefusal | null {
    const since = this.now() - this.limit.windowMs;
    this.forgetIdle(since);
    if (this.recent(sender, since).length >= this.limit.attempts) return "sender-limit";
    if (!this.senders.has(sender) && this.senders.size >= this.capacity) return "sender-capacity";
    return null;
  }

  /** Records an upload by a sender that `refusal` just admitted. */
  public record(sender: Sender): void {
    const now = this.now();
    const recent = this.recent(sender, now - this.limit.windowMs);
    this.senders.delete(sender);
    this.senders.set(sender, [...recent, now]);
  }

  private recent(sender: Sender, since: number): readonly number[] {
    return (this.senders.get(sender) ?? []).filter((time) => time > since);
  }

  /** Drops senders with no attempt in the window; only those at the front need looking at. */
  private forgetIdle(since: number): void {
    for (const [sender, times] of this.senders) {
      if (times.some((time) => time > since)) return;
      this.senders.delete(sender);
    }
  }
}
