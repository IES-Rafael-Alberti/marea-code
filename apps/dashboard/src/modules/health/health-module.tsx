import type { UsageHealthPort } from "@marea/protocol";
import type { DashboardLocale } from "../../messages.js";
import { HealthController } from "./health-controller.js";
import { HealthView } from "./health-view.js";
import type { ProblemReportsPort } from "./problem-reports-client.boundary.js";
import { ProblemReportsController } from "./problem-reports-controller.js";
import { ProblemReportsView } from "./problem-reports-view.js";

/** The health module: the class's service health, then the administrators' problem reports. */
export class HealthModuleController {
  readonly health: HealthController;
  readonly reports: ProblemReportsController;

  constructor(
    port: Pick<UsageHealthPort, "readHealth">,
    reports: ProblemReportsPort,
    changed: () => void,
    save: (blob: Blob, name: string) => void,
    subscribe: (changed: () => void) => () => void,
  ) {
    this.health = new HealthController(port, changed);
    this.reports = new ProblemReportsController(reports, changed, save, subscribe);
  }

  start(classId: string | null): Promise<void> {
    void this.reports.start();
    return this.health.start(classId);
  }

  dispose(): void {
    this.health.dispose();
    this.reports.dispose();
  }
}

export function HealthModuleView({
  locale,
  controller,
}: {
  readonly locale: DashboardLocale;
  readonly controller: HealthModuleController;
}) {
  const { health, reports } = controller;
  return (
    <>
      <HealthView locale={locale} state={health.state} refresh={() => void health.refresh()} />
      <ProblemReportsView
        locale={locale}
        state={reports.state}
        day={reports.day}
        message={reports.message}
        bundle={reports.bundle}
        actions={{
          selectDay: (day) => void reports.selectDay(day),
          setMessage: (message) => {
            reports.setMessage(message);
          },
          refresh: () => void reports.refresh(),
          downloadReport: (reportId) => void reports.downloadReport(reportId),
          downloadBundle: () => void reports.downloadBundle(),
        }}
      />
    </>
  );
}
