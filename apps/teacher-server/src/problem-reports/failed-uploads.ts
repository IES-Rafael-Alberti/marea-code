/**
 * Recent unidentified uploads that were read but never stored, per remote address. They count
 * against the address's hourly allowance, so a sender cannot spend upload slots without limit by
 * sending invalid, conflicting or never-finished bodies. Kept in memory only.
 */
export class FailedUploads {
  private readonly times = new Map<string | null, readonly number[]>();

  public constructor(
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** Addresses with a failure still inside the window. */
  public get addresses(): number {
    this.forgetExpired();
    return this.times.size;
  }

  /** Callers count an address before reading its upload, which also forgets expired ones. */
  public record(address: string | null): void {
    this.times.set(address, [...(this.times.get(address) ?? []), this.now()]);
  }

  public count(address: string | null): number {
    this.forgetExpired();
    return this.times.get(address)?.length ?? 0;
  }

  private forgetExpired(): void {
    const since = this.now() - this.windowMs;
    for (const [address, times] of this.times) {
      const recent = times.filter((time) => time > since);
      if (recent.length === 0) this.times.delete(address);
      else this.times.set(address, recent);
    }
  }
}
