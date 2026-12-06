import { MAX_PROBLEM_REPORT_REQUEST_BYTES } from "@marea/protocol";
import { Hono } from "hono";
import { expect, it, vi } from "vitest";

import { teacher } from "../../test-support/teaching-integration.fixture.js";
import { TeacherDomainError } from "../identity/errors.js";
import { ProblemReportDashboardError } from "../platform/problem-bundle/dashboard-service.boundary.js";
import { registerProblemReportDashboardRoutes } from "./problem-report-dashboard-http.boundary.js";

vi.mock("bun:sqlite", () => import("../platform/operator-cli/bun-sqlite.fixture.js"));

type Service = Parameters<typeof registerProblemReportDashboardRoutes>[0]["service"];

function fixture(service: Service, failure?: Error) {
  const app = new Hono();
  const policy = vi.fn((_c, next: () => Promise<void>) => next());
  const authenticate = vi.fn((): typeof teacher => {
    if (failure !== undefined) throw failure;
    return teacher;
  });
  registerProblemReportDashboardRoutes({ app, policy, authenticate, service });
  const post = (action = "list", body = "{}", json = true) =>
    app.request(`/api/v1/dashboard/problem-reports/${action}`, {
      method: "POST",
      headers: json ? { "Content-Type": "application/json" } : {},
      body,
    });
  return { post, policy, authenticate };
}
const LIST = { day: "2026-12-06", zone: "UTC", from: "a", to: "b", reports: [] };

it("lists reports and sends a report or the day's bundle as a private download", async () => {
  const service = {
    list: vi.fn(() => LIST as never),
    report: vi.fn(() =>
      Promise.resolve({ name: "report-1.json", bytes: new TextEncoder().encode("{}") }),
    ),
    bundle: vi.fn(() =>
      Promise.resolve({ name: "marea-report.zip", bytes: new Uint8Array([80, 75]) }),
    ),
  };
  const f = fixture(service);
  const list = await f.post("list", '{"day":"2026-12-06"}');
  expect(list.status).toBe(200);
  expect(await list.json()).toEqual(LIST);
  expect(service.list).toHaveBeenCalledWith(
    teacher,
    new TextEncoder().encode('{"day":"2026-12-06"}'),
  );
  for (const [action, type, name, bytes] of [
    ["report", "application/json", "report-1.json", [123, 125]],
    ["bundle", "application/zip", "marea-report.zip", [80, 75]],
  ] as const) {
    const response = await f.post(action, '{"x":1}');
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(type);
    expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="${name}"`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(bytes);
    expect(service[action]).toHaveBeenCalledWith(teacher, new TextEncoder().encode('{"x":1}'));
  }
  expect(f.policy).toHaveBeenCalledTimes(3);
  expect(f.authenticate).toHaveBeenCalledTimes(3);
});

it("bounds requests and sanitizes every failure", async () => {
  const list = vi.fn(() => LIST as never);
  const service = { list, report: vi.fn(), bundle: vi.fn() };
  expect((await fixture(service).post("list", "{}", false)).status).toBe(400);
  expect(
    (await fixture(service).post("list", "x".repeat(MAX_PROBLEM_REPORT_REQUEST_BYTES + 1))).status,
  ).toBe(413);
  expect(
    (await fixture(service).post("list", "x".repeat(MAX_PROBLEM_REPORT_REQUEST_BYTES))).status,
  ).toBe(200);
  expect(list).toHaveBeenCalledTimes(1);
  const unavailable = await fixture(undefined).post("bundle");
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({
    error: { code: "server.error", retryable: false },
  });
  for (const [error, status, code, retryable] of [
    [new TeacherDomainError("auth.invalid"), 401, "auth.invalid", false],
    [new ProblemReportDashboardError(403), 403, "request.invalid", false],
    [new ProblemReportDashboardError(404), 404, "request.invalid", false],
    [new ProblemReportDashboardError(409), 409, "request.invalid", true],
    [new Error("private-detail"), 500, "server.error", false],
  ] as const) {
    const failing = {
      list,
      report: vi.fn(),
      bundle: vi.fn(() => Promise.reject(error)),
    };
    const response = await fixture(failing).post("bundle");
    expect(response.status).toBe(status);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ error: { code, retryable } });
    expect(text).not.toContain("private-detail");
  }
  const refused = await fixture(service, new TeacherDomainError("auth.invalid")).post("report");
  expect(refused.status).toBe(401);
  expect(service.report).not.toHaveBeenCalled();
});
