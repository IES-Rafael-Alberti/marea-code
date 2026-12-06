import { PROBLEM_REPORT_ID_HEADER } from "@marea/protocol";
import { vi } from "vitest";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import { TeacherDomainError } from "../identity/errors.js";
import { SqliteProblemReportStore } from "../platform/persistence/sqlite-problem-report-store.js";
import {
  PROBLEM_REPORT_STORAGE_LIMITS,
  type ProblemReportReceiver,
  type ProblemReportStorageLimits,
} from "../problem-reports/contracts.js";
import {
  gzip,
  REPORT_ID,
  reportDatabase,
  reportJson,
} from "../problem-reports/problem-reports.fixture.js";
import type { NodeSqliteTestDatabase } from "../../test-support/node-sqlite-database.boundary.js";
import {
  BASE_URL,
  createApplication,
  createServices,
  fetchJson,
  RecordingProvider,
  SESSION_TOKEN,
  TEACHER_TOKEN,
} from "./product-http.fixture.js";
import { rememberRemoteAddress } from "./remote-address.js";

export const NOW = "2026-12-06T10:00:00.000Z";
const student: AuthenticatedIdentity = {
  classId: "class:one",
  displayName: "Student One",
  role: "student",
  userId: "s1",
};
const teacher: AuthenticatedIdentity = { ...student, role: "teacher", userId: "t1" };
const second: AuthenticatedIdentity = { ...student, userId: "s2" };
// A user id that looks like an address key; slot keys must still tell them apart.
const third: AuthenticatedIdentity = { ...student, userId: "address:s1" };
export const SECOND_TOKEN = "second_student_session_token_00000000000000";
export const THIRD_TOKEN = "third_student_session_token_000000000000000";
const open: NodeSqliteTestDatabase[] = [];

/** Restores timers and spies and closes every database `setup` opened; call it after each test. */
export function cleanUp(): void {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const database of open.splice(0)) database.close();
}

export function setup(
  reports?: ProblemReportReceiver,
  limits: Partial<ProblemReportStorageLimits> = {},
) {
  const database = reportDatabase();
  open.push(database);
  const store = new SqliteProblemReportStore(
    database,
    { now: () => NOW },
    { ...PROBLEM_REPORT_STORAGE_LIMITS, ...limits },
  );
  const base = createServices(new RecordingProvider());
  const authenticate = vi.fn((token: string) => {
    if (token === SESSION_TOKEN) return { identity: student, principal: student };
    if (token === TEACHER_TOKEN) return { identity: teacher, principal: teacher };
    if (token === SECOND_TOKEN) return { identity: second, principal: second };
    if (token === THIRD_TOKEN) return { identity: third, principal: third };
    throw new TeacherDomainError("auth.invalid");
  });
  const app = createApplication({
    ...base,
    identity: { ...base.identity, authenticate },
    problemReports: reports ?? store,
  });
  return { app, authenticate, database, store };
}

export function upload(
  body: BodyInit,
  headers: Readonly<Record<string, string>> = {},
  credential?: string,
): Request {
  return new Request(`${BASE_URL}/v1/reports`, {
    method: "POST",
    body,
    duplex: "half",
    headers: {
      host: "teacher.test",
      "content-type": "application/gzip",
      ...(credential === undefined ? {} : { authorization: `Bearer ${credential}` }),
      ...headers,
    },
  } as RequestInit);
}

export function numbered(index: number): Uint8Array<ArrayBuffer> {
  const id = `report:${index.toString(16).padStart(8, "0")}-d9cb-469f-a165-70867728950e`;
  return gzip(reportJson({ reportId: id }));
}

export function rememberedUpload(
  body: BodyInit,
  address: string,
  headers: Readonly<Record<string, string>> = {},
): Request {
  const input = upload(body, headers);
  rememberRemoteAddress(input, address);
  return input;
}

export const named = (id: string) => ({ [PROBLEM_REPORT_ID_HEADER]: id });

/** A receiver that admits everything and answers every report with `outcome`. */
export function stub(outcome: ReturnType<ProblemReportReceiver["receive"]>): ProblemReportReceiver {
  return { has: () => false, hasUnidentifiedRoom: () => true, receive: () => outcome };
}

export const receipt = (identified: boolean) => ({
  reportId: REPORT_ID,
  receivedAt: NOW,
  identified,
});
export const error = (code: string, retryable: boolean) => ({
  error: { code, retryable },
  protocolVersion: "0.1",
});

export async function send(app: ReturnType<typeof setup>["app"], input: Request) {
  const { response, text } = await fetchJson(app, input);
  return { status: response.status, body: JSON.parse(text) as object };
}

/**
 * Starts uploads whose bodies stay open, holding their slots, until each `releases` entry sends
 * the numbered report and closes the body.
 */
export function holder(app: ReturnType<typeof setup>["app"]) {
  const releases: (() => void)[] = [];
  const hold = (index: number, address: string, credential?: string) => {
    const input = upload(
      new ReadableStream<Uint8Array>({
        start(controller) {
          releases.push(() => {
            controller.enqueue(numbered(index));
            controller.close();
          });
        },
      }),
      {},
      credential,
    );
    rememberRemoteAddress(input, address);
    return app.fetch(input);
  };
  return { releases, hold };
}
