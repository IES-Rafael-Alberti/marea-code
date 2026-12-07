import { afterEach, expect, it, vi } from "vitest";
import { MAX_PROBLEM_REPORT_LIST_BYTES, PROBLEM_REPORT_DASHBOARD_PATH } from "@marea/protocol";
import { dashboardPost } from "../../dashboard-post.js";
import { UsageHealthRequestError } from "../usage-health-client.boundary.js";
import { createProblemReportsClient, saveDownload } from "./problem-reports-client.boundary.js";
import { problemList, REPORT_ID } from "./problem-reports.fixture.js";

const signal = new AbortController().signal;
const typed = (body: string, type: string) =>
  new Response(body, { headers: { "content-type": type } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("posts validated requests and returns the day's list and downloads", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(problemList)))
    .mockResolvedValueOnce(typed("{}", "application/json"))
    .mockResolvedValueOnce(typed("zip", "application/zip"))
    .mockResolvedValueOnce(typed("zip", "application/zip"));
  const port = createProblemReportsClient(fetch);
  expect(await port.list("2026-12-06", signal)).toEqual(problemList);
  expect(await (await port.report(REPORT_ID, signal)).text()).toBe("{}");
  expect(await (await port.bundle("2026-12-06", "  ", signal)).text()).toBe("zip");
  await port.bundle("2026-12-06", "No arranca", signal);
  expect(fetch.mock.calls).toEqual([
    [`${PROBLEM_REPORT_DASHBOARD_PATH}/list`, dashboardPost({ day: "2026-12-06" }, signal)],
    [`${PROBLEM_REPORT_DASHBOARD_PATH}/report`, dashboardPost({ reportId: REPORT_ID }, signal)],
    [`${PROBLEM_REPORT_DASHBOARD_PATH}/bundle`, dashboardPost({ day: "2026-12-06" }, signal)],
    [
      `${PROBLEM_REPORT_DASHBOARD_PATH}/bundle`,
      dashboardPost({ day: "2026-12-06", message: "No arranca" }, signal),
    ],
  ]);
});

it("asks for the server's today when no day is chosen, whatever day it answers", async () => {
  const other = { ...problemList, day: "2026-12-07" };
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(other)));
  expect(await createProblemReportsClient(fetch).list(undefined, signal)).toEqual(other);
  expect(fetch.mock.calls).toEqual([
    [`${PROBLEM_REPORT_DASHBOARD_PATH}/list`, dashboardPost({}, signal)],
  ]);
});

it("validates requests before any transport", async () => {
  const fetch = vi.fn();
  const port = createProblemReportsClient(fetch);
  await expect(port.list("6/12/2026", signal)).rejects.toThrow();
  await expect(port.report("report:x", signal)).rejects.toThrow();
  await expect(port.bundle("2026-12-06", "m".repeat(16_385), signal)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([401, 403, 404, 409, 500])("keeps HTTP %s as a status without reading", async (status) => {
  const response = new Response("private", { status });
  const port = createProblemReportsClient(vi.fn().mockResolvedValue(response));
  await expect(port.bundle("2026-12-06", "", signal)).rejects.toEqual(
    new UsageHealthRequestError(status),
  );
  expect(response.bodyUsed).toBe(false);
});

it("rejects missing, oversized, invalid, foreign and mistyped responses", async () => {
  const port = (response: Response) =>
    createProblemReportsClient(vi.fn().mockResolvedValue(response));
  await expect(port(new Response(null)).list("2026-12-06", signal)).rejects.toThrow(
    "Missing problem reports.",
  );
  await expect(
    port(new Response(" ".repeat(MAX_PROBLEM_REPORT_LIST_BYTES + 1))).list("2026-12-06", signal),
  ).rejects.toThrow("too large");
  await expect(
    port(new Response(JSON.stringify({ ...problemList, extra: 1 }))).list("2026-12-06", signal),
  ).rejects.toMatchObject({ name: "ZodError" });
  await expect(
    port(new Response(JSON.stringify(problemList))).list("2026-12-07", signal),
  ).rejects.toThrow("Problem reports mismatch.");
  await expect(port(typed("x", "text/html")).report(REPORT_ID, signal)).rejects.toThrow(
    "Invalid download.",
  );
  await expect(
    port(typed("x", "application/json")).bundle("2026-12-06", "", signal),
  ).rejects.toThrow("Invalid download.");
});

it("hands a download to the browser and releases its address later", () => {
  vi.useFakeTimers();
  const link = { href: "", download: "", click: vi.fn() };
  const createElement = vi.fn().mockReturnValue(link);
  vi.stubGlobal("document", { createElement });
  const createObjectURL = vi.fn().mockReturnValue("blob:one");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  const blob = new Blob(["zip"]);
  saveDownload(blob, "marea-report-2026-12-06.zip");
  expect(createObjectURL).toHaveBeenCalledWith(blob);
  expect(createElement).toHaveBeenCalledWith("a");
  expect(link).toMatchObject({ href: "blob:one", download: "marea-report-2026-12-06.zip" });
  expect(link.click).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(999);
  expect(revokeObjectURL).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:one");
});
