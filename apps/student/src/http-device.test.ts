import {
  CloseRunRequestSchema,
  OpenRunRequestSchema,
  RequestIdSchema,
  RUN_CONTINUED_ELSEWHERE_HEADER,
  RUN_DEVICE_HEADER,
  RUN_TAKE_OVER_HEADER,
  SessionTokenSchema,
} from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { createHttpStudentServer } from "./http-client.boundary.js";
import { httpErrorFromResponse } from "./http-error.js";

const TOKEN = SessionTokenSchema.parse("s".repeat(32));
const DEVICE = "device-0123456789";
const open = OpenRunRequestSchema.parse({
  protocolVersion: "0.1",
  clientVersion: "1.0.0",
  requestId: "request:open",
  idempotencyKey: "open:1",
  clientSessionId: "client:1",
  project: { displayName: "Project" },
  intent: { kind: "new" },
});
const close = CloseRunRequestSchema.parse({
  protocolVersion: "0.1",
  requestId: RequestIdSchema.parse("request:close"),
  reason: "student-exit",
});

function refusingServer(device?: string) {
  const sent: (readonly (string | null)[])[] = [];
  const server = createHttpStudentServer({
    baseUrl: "https://teacher.example",
    device,
    fetch: (request) => {
      sent.push([
        new URL(request.url).pathname,
        request.headers.get(RUN_DEVICE_HEADER),
        request.headers.get(RUN_TAKE_OVER_HEADER),
      ]);
      return Promise.reject(new Error("offline"));
    },
  });
  return { sent, server };
}

describe("the computer a request comes from", () => {
  it("is named always, and takes the session over only when asked to", async () => {
    const { sent, server } = refusingServer(DEVICE);
    for (const takeOver of [undefined, true]) {
      await expect(server.openRun(TOKEN, open, takeOver)).rejects.toThrow();
      await expect(server.closeRunAuthenticated(TOKEN, close, takeOver)).rejects.toThrow();
    }
    expect(sent.map(([, device, takeOver]) => [device, takeOver])).toEqual([
      [DEVICE, null],
      [DEVICE, null],
      [DEVICE, "1"],
      [DEVICE, "1"],
    ]);
    expect(sent[2]?.[0]).toBe(sent[0]?.[0]);
    expect(sent[3]?.[0]).toBe(sent[1]?.[0]);
    expect(sent[0]?.[0]).not.toBe(sent[1]?.[0]);
  });

  it("is not mentioned when it has no name", async () => {
    const { sent, server } = refusingServer();
    await expect(server.openRun(TOKEN, open, true)).rejects.toThrow();
    expect(sent.map(([, device, takeOver]) => [device, takeOver])).toEqual([[null, null]]);
  });
});

describe("a session that went on at another computer", () => {
  it.each([
    ["run.unavailable", "true", true],
    ["run.unavailable", "false", false],
    ["run.unavailable", null, false],
    ["request.conflict", "true", false],
  ])("is told from %s with the hint %s", (code, hint, expected) => {
    const headers = new Headers(hint === null ? {} : { [RUN_CONTINUED_ELSEWHERE_HEADER]: hint });
    expect(httpErrorFromResponse(409, { code, retryable: false }, headers).continuedElsewhere).toBe(
      expected,
    );
  });
});
