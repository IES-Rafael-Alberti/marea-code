import { createProblemReportsMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import { expect, it } from "vitest";

import { PROBLEM_REPORT_STORAGE_LIMITS } from "../../problem-reports/contracts.js";
import { gzip, REPORT_ID, reportJson } from "../../problem-reports/problem-reports.fixture.js";
import { BASE_URL, capabilitiesRequest } from "../../product-http/product-http.fixture.js";
import { localDay } from "../problem-bundle/day.js";
import { NOW, composedHost, login, seededDatabase } from "./teacher-services.fixture.js";

function schemaNineteen() {
  const database = seededDatabase();
  for (const migration of createProblemReportsMigrationCatalog().slice(8))
    for (const sql of migration.statements) database.executeScript(sql);
  return database;
}

function insertReceived(database: ReturnType<typeof seededDatabase>, reportId: string, at: string) {
  database.execute(
    `INSERT INTO marea_problem_reports (report_id, received_at, created_at, compressed_bytes,
      raw_bytes, content_sha256, report) VALUES (?1, ?2, ?2, 1, 1, ?3, ?4)`,
    [reportId, at, "0".repeat(64), new Uint8Array([1])],
  );
}

it("keeps problem reports unavailable on a database without their table", async () => {
  const host = await composedHost();
  expect(host.composed.services.problemReports).toBeUndefined();
  const capabilities = await host.call("/v1/capabilities", capabilitiesRequest);
  expect(capabilities.body.capabilities).not.toContain("marea.reports");
  host.composed.evaluations.recoverAfterExclusiveStartup();
});

it("stores a signed-in student's report end to end and purges old reports on startup", async () => {
  const host = await composedHost(schemaNineteen());
  const capabilities = await host.call("/v1/capabilities", capabilitiesRequest);
  expect(capabilities.body.capabilities).toContain("marea.reports");
  const student = await host.call("/v1/auth/login", login("student", "student-password"));
  const token = (student.body.session as { token: string }).token;
  const response = await host.app.fetch(
    new Request(`${BASE_URL}/v1/reports`, {
      method: "POST",
      body: gzip(reportJson()),
      headers: {
        host: "teacher.test",
        "content-type": "application/gzip",
        authorization: `Bearer ${token}`,
      },
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ reportId: REPORT_ID, receivedAt: NOW, identified: true });
  expect(host.database.readOne("SELECT student_id, class_id FROM marea_problem_reports")).toEqual({
    student_id: "s1",
    class_id: "class:one",
  });
  const expired = new Date(
    Date.parse(NOW) - PROBLEM_REPORT_STORAGE_LIMITS.retentionMs - 1,
  ).toISOString();
  insertReceived(host.database, "report:expired", expired);
  host.composed.evaluations.recoverAfterExclusiveStartup();
  expect(
    host.database.readAll("SELECT report_id FROM marea_problem_reports ORDER BY report_id"),
  ).toEqual([{ report_id: REPORT_ID }]);
  await host.composed.evaluations.stop();
});

it("offers the day's reports to administrators only when the host knows its installation", async () => {
  const settings = { read: () => ({ administrators: ["t1"] }) as never, write: () => undefined };
  const hosts = [
    await composedHost(schemaNineteen(), new Map(), undefined, settings),
    await composedHost(
      schemaNineteen(),
      new Map(),
      undefined,
      undefined,
      undefined,
      undefined,
      "/srv/marea",
    ),
    await composedHost(
      schemaNineteen(),
      new Map(),
      undefined,
      settings,
      undefined,
      undefined,
      "/srv/marea",
    ),
  ];
  expect(hosts.map((host) => host.composed.services.problemReportDashboard === undefined)).toEqual([
    true,
    true,
    false,
  ]);
  const [, , host] = hosts;
  if (host === undefined) throw new Error("No host.");
  insertReceived(host.database, REPORT_ID, NOW);
  const teacher = { userId: "t1", role: "teacher", classId: null, displayName: "T" } as const;
  const day = localDay(new Date(NOW));
  const list = host.composed.services.problemReportDashboard?.list(
    teacher,
    new TextEncoder().encode(JSON.stringify({ day })),
  );
  expect(list).toMatchObject({ day, reports: [{ reportId: REPORT_ID, receivedAt: NOW }] });
  for (const each of hosts) await each.composed.evaluations.stop();
});
