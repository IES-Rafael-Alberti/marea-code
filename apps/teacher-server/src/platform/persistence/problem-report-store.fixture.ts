import {
  PROBLEM_REPORT_STORAGE_LIMITS,
  type ProblemReportStorageLimits,
  type ReceivedProblemReport,
} from "../../problem-reports/contracts.js";
import {
  received,
  reportDatabase,
  reportJson,
} from "../../problem-reports/problem-reports.fixture.js";
import type { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { SqliteProblemReportStore } from "./sqlite-problem-report-store.js";

export const NOW = "2026-12-06T10:00:00.000Z";
const open: NodeSqliteTestDatabase[] = [];

/** Closes every database opened by `setup`; call it after each test. */
export function closeStores(): void {
  for (const database of open.splice(0)) database.close();
}

/** Without `limits` the store uses its defaults; with them, only the given ones change. */
export function setup(limits?: Partial<ProblemReportStorageLimits>) {
  const database = reportDatabase();
  open.push(database);
  let now = NOW;
  const clock = { now: () => now };
  const store =
    limits === undefined
      ? new SqliteProblemReportStore(database, clock)
      : new SqliteProblemReportStore(database, clock, {
          ...PROBLEM_REPORT_STORAGE_LIMITS,
          ...limits,
        });
  return {
    database,
    store,
    at(value: string) {
      now = value;
    },
  };
}

export type StoreFixture = ReturnType<typeof setup>;

export function id(index: number): string {
  return `report:${index.toString(16).padStart(8, "0")}-d9cb-469f-a165-70867728950e`;
}

export function numbered(
  index: number,
  overrides: Parameters<typeof received>[0] = {},
  message?: string | null,
) {
  return received(
    overrides,
    reportJson({ reportId: id(index), ...(message === undefined ? {} : { message }) }),
  );
}

/** A server-local time in December 2026, so day boundaries hold in any time zone. */
export function localTime(day: number, hour: number, milliseconds = 0): string {
  return new Date(2026, 11, day, hour, 0, 0, milliseconds).toISOString();
}
/** Before and after the protection window that starts on the previous local day. */
export const EARLY = localTime(6, 12);
export const LATER = localTime(8, 0);

export function shift(milliseconds: number): string {
  return new Date(Date.parse(NOW) + milliseconds).toISOString();
}

export const S1 = { userId: "s1", classId: "class:one" };

/** A report whose body has `bytes` bytes; it then counts `bytes` + 10 (message) + 1024. */
export function sized(
  index: number,
  bytes: number,
  overrides: Parameters<typeof received>[0] = {},
  message?: string | null,
) {
  return numbered(index, { compressed: new Uint8Array(bytes).fill(1), ...overrides }, message);
}
export const SIZE = 100 + 10 + 1_024;

export const full = (reason: string) => ({ state: "full", reason });

export function sizeOf(report: ReceivedProblemReport): number {
  return report.compressed.byteLength + Buffer.byteLength(report.envelope.message ?? "") + 1_024;
}

export function stored(f: StoreFixture): string[] {
  return f.database
    .readAll("SELECT report_id FROM marea_problem_reports ORDER BY received_at, report_id")
    .map((row) => String(row.report_id));
}

export function usedDatabaseBytes(f: StoreFixture): number {
  return Number(
    f.database.readOne(
      "SELECT (page_count - freelist_count) * page_size AS bytes FROM pragma_page_count(), pragma_freelist_count(), pragma_page_size()",
    )?.bytes,
  );
}
