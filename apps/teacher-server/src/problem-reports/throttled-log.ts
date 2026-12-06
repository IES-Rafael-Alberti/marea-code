/** An operator-private problem report event; it never carries report content. */
export interface ProblemReportEvent {
  readonly component: "problem-reports";
  readonly event: "report-refused" | "report-evicted";
  readonly reason: string;
  readonly [field: string]: string | boolean | number;
}

export type ProblemReportEventSink = (
  record: ProblemReportEvent & { readonly suppressed: number },
) => void;

/**
 * Writes at most one line per event and reason per `intervalMs`. The next line written says how
 * many were suppressed since the previous one, so a flood of refusals cannot flood the log.
 */
export class ThrottledLog {
  private readonly last = new Map<string, { readonly at: number; readonly suppressed: number }>();

  public constructor(
    private readonly write: ProblemReportEventSink,
    private readonly now: () => number,
    private readonly intervalMs: number,
  ) {}

  public record(record: ProblemReportEvent): void {
    const key = `${record.event} ${record.reason}`;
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
