import { describe, expect, it, vi } from "vitest";
import { UsageHealthRequestError } from "../usage-health-client.boundary.js";
import type { ProblemReportsPort } from "./problem-reports-client.boundary.js";
import { ProblemReportsController } from "./problem-reports-controller.js";
import { problemList, REPORT_ID } from "./problem-reports.fixture.js";

function setup(
  list = vi.fn<ProblemReportsPort["list"]>().mockResolvedValue(problemList),
  // Null starts without a day, as the module does.
  day: string | null = "2026-12-06",
) {
  const port = {
    list,
    report: vi.fn<ProblemReportsPort["report"]>().mockResolvedValue(new Blob(["{}"])),
    bundle: vi.fn<ProblemReportsPort["bundle"]>().mockResolvedValue(new Blob(["zip"])),
  };
  const changed = vi.fn();
  const save = vi.fn();
  const unsubscribe = vi.fn();
  const listeners: (() => void)[] = [];
  const subscribe = vi.fn((listener: () => void) => {
    listeners.push(listener);
    return unsubscribe;
  });
  const controller = new ProblemReportsController(port, changed, save, subscribe, day ?? undefined);
  return {
    port,
    changed,
    save,
    unsubscribe,
    subscribe,
    controller,
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
}

describe("problem reports controller", () => {
  it("starts on the server's today and offers no bundle before knowing it", async () => {
    const f = setup(undefined, null);
    expect(f.controller.day).toBeUndefined();
    await f.controller.downloadBundle();
    expect(f.port.bundle).not.toHaveBeenCalled();
    expect(f.controller.bundle).toBe("idle");
    expect(f.changed).not.toHaveBeenCalled();
    await f.controller.start();
    expect(f.port.list).toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
    expect(f.controller.day).toBe("2026-12-06");
    // Past midnight the panel keeps the day it shows until another one is chosen.
    f.port.list.mockResolvedValueOnce({ ...problemList, day: "2026-12-07" });
    await f.controller.refresh();
    expect(f.controller.day).toBe("2026-12-06");
    const failed = setup(vi.fn().mockRejectedValue(new UsageHealthRequestError(500)), null);
    await failed.controller.start();
    expect(failed.controller.day).toBeUndefined();
  });

  it("loads the day, follows live changes without flashing and loads another day", async () => {
    const f = setup();
    expect(f.controller.state).toEqual({ status: "loading" });
    const started = f.controller.start();
    expect(f.subscribe).toHaveBeenCalledOnce();
    expect(f.changed).toHaveBeenCalledOnce();
    await started;
    expect(f.controller.state).toEqual({ status: "ready", response: problemList });
    expect(f.port.list).toHaveBeenCalledWith("2026-12-06", expect.any(AbortSignal));
    f.changed.mockClear();
    f.notify();
    expect(f.controller.state.status).toBe("ready");
    await vi.waitFor(() => {
      expect(f.port.list).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(f.changed).toHaveBeenCalledOnce();
    });
    const other = { ...problemList, day: "2026-12-05", reports: [] };
    f.port.list.mockResolvedValueOnce(other);
    const selecting = f.controller.selectDay("2026-12-05");
    expect(f.controller.day).toBe("2026-12-05");
    expect(f.controller.state).toEqual({ status: "loading" });
    await selecting;
    expect(f.controller.state).toEqual({ status: "ready", response: other });
  });

  it("hides itself for good from anyone who does not administer the server", async () => {
    for (const status of [401, 403]) {
      const f = setup(vi.fn().mockRejectedValue(new UsageHealthRequestError(status)));
      await f.controller.start();
      expect(f.controller.state).toEqual({ status: "hidden" });
      expect(f.unsubscribe).toHaveBeenCalledOnce();
      f.notify();
      await f.controller.refresh();
      expect(f.port.list).toHaveBeenCalledOnce();
    }
  });

  it("hides itself even when refreshed before it started listening", async () => {
    const f = setup(vi.fn().mockRejectedValue(new UsageHealthRequestError(403)));
    await f.controller.refresh();
    expect(f.controller.state).toEqual({ status: "hidden" });
    expect(f.subscribe).not.toHaveBeenCalled();
  });

  it("shows a failed list as an error and retries it", async () => {
    const f = setup(vi.fn().mockRejectedValueOnce(new UsageHealthRequestError(500)));
    await f.controller.start();
    expect(f.controller.state).toEqual({ status: "error" });
    expect(f.unsubscribe).not.toHaveBeenCalled();
    f.port.list.mockResolvedValueOnce(problemList);
    f.changed.mockClear();
    await f.controller.refresh();
    expect(f.changed).toHaveBeenCalledTimes(2);
    expect(f.controller.state.status).toBe("ready");
  });

  it("downloads one report under its own name", async () => {
    const f = setup();
    await f.controller.downloadReport(REPORT_ID);
    expect(f.port.report).toHaveBeenCalledWith(REPORT_ID, expect.any(AbortSignal));
    expect(f.save).toHaveBeenCalledWith(
      expect.any(Blob),
      "report-7f8c2a10-d9cb-469f-a165-70867728950e.json",
    );
    f.port.report.mockRejectedValueOnce(new Error("gone"));
    f.changed.mockClear();
    await f.controller.downloadReport(REPORT_ID);
    expect(f.controller.state).toEqual({ status: "error" });
    expect(f.changed).toHaveBeenCalledOnce();
    expect(f.save).toHaveBeenCalledOnce();
  });

  it("downloads the day's bundle with the message, once at a time", async () => {
    const f = setup();
    f.controller.setMessage("Falla todo");
    expect(f.controller.message).toBe("Falla todo");
    expect(f.changed).toHaveBeenCalledOnce();
    const pending = Promise.withResolvers<Blob>();
    f.port.bundle.mockReturnValueOnce(pending.promise);
    const first = f.controller.downloadBundle();
    expect(f.controller.bundle).toBe("busy");
    expect(f.changed).toHaveBeenCalledTimes(2);
    await f.controller.downloadBundle();
    expect(f.port.bundle).toHaveBeenCalledOnce();
    expect(f.port.bundle).toHaveBeenCalledWith("2026-12-06", "Falla todo", expect.any(AbortSignal));
    pending.resolve(new Blob(["zip"]));
    await first;
    expect(f.save).toHaveBeenCalledWith(expect.any(Blob), "marea-report-2026-12-06.zip");
    expect(f.controller.bundle).toBe("done");
    expect(f.changed).toHaveBeenCalledTimes(3);
    f.port.bundle.mockRejectedValueOnce(new UsageHealthRequestError(409));
    await f.controller.downloadBundle();
    expect(f.controller.bundle).toBe("conflict");
    f.port.bundle.mockRejectedValueOnce(new UsageHealthRequestError(500));
    await f.controller.downloadBundle();
    expect(f.controller.bundle).toBe("failed");
    f.port.bundle.mockRejectedValueOnce(new Error("offline"));
    await f.controller.downloadBundle();
    expect(f.controller.bundle).toBe("failed");
  });

  it("stops requesting, notifying and listening once disposed", async () => {
    const f = setup();
    const pending = Promise.withResolvers<typeof problemList>();
    f.port.list.mockReturnValueOnce(pending.promise);
    void f.controller.start();
    const bundling = Promise.withResolvers<Blob>();
    f.port.bundle.mockReturnValueOnce(bundling.promise);
    const bundle = f.controller.downloadBundle();
    f.controller.dispose();
    f.changed.mockClear();
    expect(f.unsubscribe).toHaveBeenCalledOnce();
    expect(f.port.list.mock.calls[0]?.[1].aborted).toBe(true);
    pending.resolve(problemList);
    bundling.resolve(new Blob(["zip"]));
    await bundle;
    expect(f.save).toHaveBeenCalledOnce();
    await f.controller.refresh();
    expect(f.port.list).toHaveBeenCalledOnce();
    expect(f.changed).not.toHaveBeenCalled();
    expect(f.controller.state).toEqual({ status: "loading" });
    new ProblemReportsController(f.port, vi.fn(), vi.fn(), vi.fn()).dispose();
  });
});
