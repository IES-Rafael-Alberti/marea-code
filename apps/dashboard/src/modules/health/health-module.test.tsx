import type { ReactElement } from "react";
import type { UsageHealthPort } from "@marea/protocol";
import { expect, it, vi } from "vitest";
import { UsageHealthRequestError } from "../usage-health-client.boundary.js";
import { healthResult } from "../usage-health.fixture.js";
import { HealthView } from "./health-view.js";
import { HealthModuleController, HealthModuleView } from "./health-module.js";
import { ProblemReportsView } from "./problem-reports-view.js";
import { problemList, REPORT_ID } from "./problem-reports.fixture.js";

function setup() {
  const health = {
    readHealth: vi.fn<UsageHealthPort["readHealth"]>((request) =>
      Promise.resolve({ ...healthResult, requestId: request.requestId }),
    ),
  };
  const reports = {
    list: vi.fn().mockResolvedValue(problemList),
    report: vi.fn().mockResolvedValue(new Blob(["{}"])),
    bundle: vi.fn().mockResolvedValue(new Blob(["zip"])),
  };
  const unsubscribe = vi.fn();
  const subscribe = vi.fn().mockReturnValue(unsubscribe);
  const save = vi.fn();
  const changed = vi.fn();
  const controller = new HealthModuleController(health, reports, changed, save, subscribe);
  return { health, reports, unsubscribe, subscribe, save, changed, controller };
}

it("starts and stops the class health and the administrators' reports together", async () => {
  const f = setup();
  await f.controller.start("class:a");
  expect(f.health.readHealth.mock.calls[0]?.[0]).toMatchObject({ classId: "class:a" });
  await vi.waitFor(() => {
    expect(f.controller.reports.state.status).toBe("ready");
  });
  expect(f.controller.health.state.status).toBe("ready");
  expect(f.subscribe).toHaveBeenCalledOnce();
  f.controller.dispose();
  expect(f.unsubscribe).toHaveBeenCalledOnce();
  // A disposed class health reads nothing more.
  await f.controller.health.refresh();
  expect(f.health.readHealth).toHaveBeenCalledOnce();
  const idle = setup();
  idle.reports.list.mockRejectedValue(new UsageHealthRequestError(403));
  await idle.controller.start(null);
  expect(idle.health.readHealth).not.toHaveBeenCalled();
  await vi.waitFor(() => {
    expect(idle.controller.reports.state.status).toBe("hidden");
  });
});

it("renders both views and binds every report action to its controller", async () => {
  const f = setup();
  await f.controller.start("class:a");
  await vi.waitFor(() => {
    expect(f.controller.reports.state.status).toBe("ready");
  });
  const fragment = HealthModuleView({ locale: "es", controller: f.controller }) as ReactElement<{
    children: readonly ReactElement[];
  }>;
  const [health, reports] = fragment.props.children as [
    ReactElement<Parameters<typeof HealthView>[0]>,
    ReactElement<Parameters<typeof ProblemReportsView>[0]>,
  ];
  expect(health.type).toBe(HealthView);
  expect(health.props).toMatchObject({ locale: "es", state: { status: "ready" } });
  health.props.refresh();
  expect(f.health.readHealth).toHaveBeenCalledTimes(2);
  expect(reports.type).toBe(ProblemReportsView);
  expect(reports.props).toMatchObject({
    locale: "es",
    state: { status: "ready", response: problemList },
    day: f.controller.reports.day,
    message: "",
    bundle: "idle",
  });
  const { actions } = reports.props;
  actions.setMessage("Hola");
  expect(f.controller.reports.message).toBe("Hola");
  actions.refresh();
  expect(f.reports.list).toHaveBeenCalledTimes(2);
  // Another day than the server's today, which is already selected.
  expect(f.controller.reports.day).toBe("2026-12-06");
  actions.selectDay("2026-12-05");
  expect(f.controller.reports.day).toBe("2026-12-05");
  actions.downloadReport(REPORT_ID);
  expect(f.reports.report).toHaveBeenCalledWith(REPORT_ID, expect.any(AbortSignal));
  actions.downloadBundle();
  expect(f.reports.bundle).toHaveBeenCalledWith("2026-12-05", "Hola", expect.any(AbortSignal));
  await vi.waitFor(() => {
    expect(f.save).toHaveBeenCalledTimes(2);
  });
});
