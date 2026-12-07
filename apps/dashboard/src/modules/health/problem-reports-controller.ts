import type { ProblemReportListResponse } from "@marea/protocol";
import { LatestRequest } from "../latest-request.js";
import { UsageHealthRequestError } from "../usage-health-client.boundary.js";
import type { ProblemReportsPort } from "./problem-reports-client.boundary.js";

/** `hidden` is a refusal: the panel is only for the server administrators. */
export type ProblemReportsState =
  | { readonly status: "loading" | "hidden" | "error" }
  | { readonly status: "ready"; readonly response: ProblemReportListResponse };

export type BundleStatus = "idle" | "busy" | "done" | "failed" | "conflict";

/**
 * The administrators' problem reports of one server-local day and the downloads they offer. A
 * live change notification reloads the list; a refusal hides the panel for good.
 */
export class ProblemReportsController {
  state: ProblemReportsState = { status: "loading" };
  bundle: BundleStatus = "idle";
  message = "";
  private readonly request = new LatestRequest();
  private unsubscribe: (() => void) | undefined;
  private disposed = false;

  constructor(
    private readonly port: ProblemReportsPort,
    private readonly changed: () => void,
    private readonly save: (blob: Blob, name: string) => void,
    private readonly subscribe: (changed: () => void) => () => void,
    /** Undefined until the server says which day is its today. */
    public day?: string,
  ) {}

  start(): Promise<void> {
    this.unsubscribe = this.subscribe(() => {
      // Once hidden, refreshing does nothing.
      void this.refresh();
    });
    return this.refresh();
  }

  selectDay(day: string): Promise<void> {
    this.day = day;
    return this.refresh();
  }

  setMessage(message: string): void {
    this.message = message;
    this.changed();
  }

  async refresh(): Promise<void> {
    if (this.disposed || this.state.status === "hidden") return;
    const { day } = this;
    // A refresh keeps showing the current list until the new one arrives.
    if (this.state.status !== "ready" || this.state.response.day !== day) {
      this.state = { status: "loading" };
      this.changed();
    }
    await this.request.run(
      (signal) => this.port.list(day, signal),
      (outcome) => {
        if (outcome.ok) this.day ??= outcome.value.day;
        this.state = outcome.ok
          ? { status: "ready", response: outcome.value }
          : { status: outcome.status === "denied" ? "hidden" : "error" };
        if (this.state.status === "hidden") this.unsubscribe?.();
        this.changed();
      },
    );
  }

  async downloadReport(reportId: string): Promise<void> {
    try {
      const blob = await this.port.report(reportId, new AbortController().signal);
      this.save(blob, `${reportId.replace(":", "-")}.json`);
    } catch {
      this.state = { status: "error" };
      this.changed();
    }
  }

  async downloadBundle(): Promise<void> {
    const { day } = this;
    if (this.bundle === "busy" || day === undefined) return;
    this.bundle = "busy";
    this.changed();
    try {
      const blob = await this.port.bundle(day, this.message, new AbortController().signal);
      this.save(blob, `marea-report-${day}.zip`);
      this.bundle = "done";
    } catch (error) {
      this.bundle =
        error instanceof UsageHealthRequestError && error.status === 409 ? "conflict" : "failed";
    }
    if (!this.disposed) this.changed();
  }

  dispose(): void {
    this.disposed = true;
    this.request.cancel();
    this.unsubscribe?.();
  }
}
