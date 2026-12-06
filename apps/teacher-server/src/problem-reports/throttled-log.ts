/** An operator-private refusal of a problem report upload; it never carries report content. */
export interface ProblemReportRefusal {
  readonly component: "problem-reports";
  readonly event: "report-refused";
  readonly reason: string;
  readonly identified: boolean;
}

/** Writes one operator-private JSON record. */
export type ProblemReportEventSink = (record: object) => void;

/**
 * Writes at most one refusal per reason and kind of sender per `intervalMs`. The next line written says how
 * many were suppressed since the previous one, so a flood of refusals cannot flood the log.
 */
export class ThrottledLog {
  private readonly last = new Map<string, { readonly at: number; readonly suppressed: number }>();

  public constructor(
    private readonly write: ProblemReportEventSink,
    private readonly now: () => number,
    private readonly intervalMs: number,
  ) {}

  public record(record: ProblemReportRefusal): void {
    const key = `${record.reason} ${String(record.identified)}`;
    const now = this.now();
    const previous = this.last.get(key);
    if (previous !== undefined && now - previous.at < this.intervalMs) {
      this.last.set(key, { at: previous.at, suppressed: previous.suppressed + 1 });
      return;
    }
    this.last.set(key, { at: now, suppressed: 0 });
    this.write({ ...record, suppressed: previous?.suppressed ?? 0 });
  }
}
