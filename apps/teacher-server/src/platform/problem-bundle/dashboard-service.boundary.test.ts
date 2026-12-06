import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedIdentity } from "../../identity/contracts.js";
import { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { id } from "../persistence/problem-report-store.fixture.js";
import { SqliteProblemReportStore } from "../persistence/sqlite-problem-report-store.js";

vi.mock("bun:sqlite", () => import("../operator-cli/bun-sqlite.fixture.js"));
const mocks = vi.hoisted(() => ({ build: vi.fn() }));
vi.mock("./collect.boundary.js", () => ({ buildProblemBundle: mocks.build }));

import {
  ProblemReportDashboardError,
  ProblemReportDashboardService,
} from "./dashboard-service.boundary.js";
import { bundleDay } from "./day.js";
import { evidenceDatabase } from "./problem-bundle.fixture.js";

const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  for (const database of open.splice(0)) database.close();
  vi.resetAllMocks();
});
const ADMIN: AuthenticatedIdentity = {
  classId: null,
  displayName: "A",
  role: "teacher",
  userId: "t1",
};
const NOW = new Date("2026-12-06T12:00:00.000Z");
const body = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

function service(options: { reports?: boolean; administrators?: string[] | null } = {}) {
  const database = evidenceDatabase();
  open.push(database);
  const settings =
    options.administrators === null
      ? undefined
      : { administrators: options.administrators ?? ["t1"] };
  return {
    database,
    service: new ProblemReportDashboardService({
      installationRoot: "/srv/marea",
      settings: { read: () => settings as never },
      reports:
        options.reports === false
          ? undefined
          : new SqliteProblemReportStore(database, { now: () => NOW.toISOString() }),
      now: () => NOW,
    }),
  };
}
async function status(action: () => unknown): Promise<number | undefined> {
  try {
    await action();
  } catch (error) {
    if (error instanceof ProblemReportDashboardError) return error.status;
    throw error;
  }
  return undefined;
}

describe("problem reports in the dashboard", () => {
  it("lists the day's reports for an administrator", () => {
    const { service: subject } = service();
    const day = bundleDay("2026-12-06", NOW);
    expect(subject.list(ADMIN, body({ day: "2026-12-06" }))).toEqual({
      ...day,
      reports: [
        expect.objectContaining({
          reportId: id(1),
          receivedAt: "2026-12-06T11:00:00.000Z",
          identified: true,
          studentName: "Ben",
          message: "No arranca",
          messageTruncated: false,
        }),
        expect.objectContaining({
          reportId: id(2),
          identified: false,
          studentName: null,
          message: "Bearer planted-r2-token1",
          messageTruncated: false,
        }),
      ],
    });
    expect(subject.list(ADMIN, body({ day: "2026-12-04" })).reports).toEqual([]);
    // Without a day, the server's own today.
    expect(subject.list(ADMIN, body({})).day).toBe("2026-12-06");
    expect(
      service({ reports: false }).service.list(ADMIN, body({ day: "2026-12-06" })).reports,
    ).toEqual([]);
  });

  it("downloads one report exactly as it was stored", async () => {
    const { service: subject } = service();
    const download = await subject.report(ADMIN, body({ reportId: id(1) }));
    expect(download.name).toBe(`${id(1).replace(":", "-")}.json`);
    expect(JSON.parse(new TextDecoder().decode(download.bytes))).toMatchObject({ reportId: id(1) });
    expect(await status(() => subject.report(ADMIN, body({ reportId: id(9) })))).toBe(404);
    expect(
      await status(() =>
        service({ reports: false }).service.report(ADMIN, body({ reportId: id(1) })),
      ),
    ).toBe(404);
  });

  it("builds one bundle at a time from the installation", async () => {
    const { service: subject } = service();
    let finish: (value: unknown) => void = () => undefined;
    mocks.build.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const first = subject.bundle(ADMIN, body({ day: "2026-12-06", message: "  No va  " }));
    expect(await status(() => subject.bundle(ADMIN, body({ day: "2026-12-06" })))).toBe(409);
    finish({ name: "bundle.zip", bytes: new Uint8Array([1]) });
    expect(await first).toEqual({ name: "bundle.zip", bytes: new Uint8Array([1]) });
    expect(mocks.build).toHaveBeenCalledWith({
      installation: "/srv/marea",
      day: bundleDay("2026-12-06", NOW),
      message: "No va",
      now: NOW,
    });
    mocks.build.mockRejectedValueOnce(new Error("disk"));
    await expect(subject.bundle(ADMIN, body({ day: "2026-12-06", message: " " }))).rejects.toThrow(
      "disk",
    );
    expect(mocks.build.mock.lastCall?.[0]).toMatchObject({ message: null });
    mocks.build.mockResolvedValue({ name: "b.zip", bytes: new Uint8Array() });
    await subject.bundle(ADMIN, body({ day: "2026-12-06" }));
    expect(mocks.build.mock.lastCall?.[0]).toMatchObject({ message: null });
  });

  it("refuses anyone but a server administrator and requests it cannot read", async () => {
    const { service: subject } = service();
    const day = body({ day: "2026-12-06" });
    for (const identity of [
      { ...ADMIN, userId: "t2" },
      { ...ADMIN, role: "student" as const },
    ]) {
      expect(await status(() => subject.list(identity, day))).toBe(403);
      expect(await status(() => subject.report(identity, body({ reportId: id(1) })))).toBe(403);
      expect(await status(() => subject.bundle(identity, day))).toBe(403);
    }
    expect(await status(() => service({ administrators: null }).service.list(ADMIN, day))).toBe(
      403,
    );
    for (const input of [
      body({ day: "2026-02-30" }),
      body({ day: "6/12/2026" }),
      body({ day: "2026-12-06", extra: 1 }),
      new Uint8Array([0xff]),
      new TextEncoder().encode("{"),
    ])
      expect(await status(() => subject.list(ADMIN, input))).toBe(400);
    expect(await status(() => subject.bundle(ADMIN, body({ day: "2026-13-01" })))).toBe(400);
    // A message that is not UTF-8 is refused, not repaired.
    const encode = (text: string) => [...new TextEncoder().encode(text)];
    const broken = new Uint8Array([
      ...encode('{"day":"2026-12-06","message":"'),
      0xff,
      ...encode('"}'),
    ]);
    expect(await status(() => subject.bundle(ADMIN, broken))).toBe(400);
    expect(await status(() => subject.report(ADMIN, body({ reportId: "x" })))).toBe(400);
    expect(mocks.build).not.toHaveBeenCalled();
    expect(new ProblemReportDashboardError(409).message).toBe("Problem report request failed.");
  });
});
