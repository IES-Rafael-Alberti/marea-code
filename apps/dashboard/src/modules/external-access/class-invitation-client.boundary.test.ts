import { ClassInvitationRequestSchema } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import { classInvitation } from "./class-invitation-client.boundary.js";

const query = ClassInvitationRequestSchema.parse({
  kind: "class-invitation-query",
  protocolVersion: "0.1",
  requestId: "r:1",
  classId: "class:a",
});
const answer = {
  kind: "class-invitation",
  protocolVersion: "0.1",
  requestId: "r:1",
  classId: "class:a",
  available: true,
  invitation: {
    code: "ABCD-EFGH-JKMN",
    capacity: 30,
    used: 3,
    updatedAt: "2026-12-16T10:00:00.000Z",
  },
};
const json = (value: object, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const signal = new AbortController().signal;

describe("class invitation client", () => {
  it("posts the validated request with dashboard credentials and parses the answer", async () => {
    const fetchRequest = vi.fn(() => Promise.resolve(json(answer)));
    await expect(classInvitation(fetchRequest, query, signal)).resolves.toEqual({
      ok: true,
      value: answer,
    });
    expect(fetchRequest).toHaveBeenCalledWith("/api/v1/dashboard/class-invitation", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(query),
    });
  });

  it.each([
    [404, "missing"],
    [409, "conflict"],
    [403, "error"],
    [500, "error"],
  ] as const)("answers %s as %s and releases the body", async (status, reason) => {
    const response = json({}, status);
    const cancel = vi.spyOn(response.body as ReadableStream, "cancel");
    await expect(classInvitation(() => Promise.resolve(response), query, signal)).resolves.toEqual({
      ok: false,
      reason,
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("tells a missing endpoint even when the refusal has no body", async () => {
    await expect(
      classInvitation(() => Promise.resolve(new Response(null, { status: 404 })), query, signal),
    ).resolves.toEqual({ ok: false, reason: "missing" });
  });

  it.each([
    ["an empty answer", new Response(null, { status: 200 })],
    ["another request", json({ ...answer, requestId: "r:other" })],
    ["another class", json({ ...answer, classId: "class:other" })],
    ["a malformed answer", json({ ...answer, extra: true })],
    ["an oversized answer", new Response("x".repeat(4_097))],
  ])("refuses %s", async (_name, response) => {
    await expect(classInvitation(() => Promise.resolve(response), query, signal)).resolves.toEqual({
      ok: false,
      reason: "error",
    });
  });

  it("reads an answer of exactly the size limit", async () => {
    const padded = JSON.stringify(answer);
    const body = `${padded}${" ".repeat(4_096 - padded.length)}`;
    await expect(
      classInvitation(() => Promise.resolve(new Response(body)), query, signal),
    ).resolves.toEqual({ ok: true, value: answer });
  });

  it("treats a failed fetch as an error and never sends an invalid request", async () => {
    await expect(
      classInvitation(() => Promise.reject(new TypeError("offline")), query, signal),
    ).resolves.toEqual({ ok: false, reason: "error" });
    const fetchRequest = vi.fn();
    await expect(
      classInvitation(fetchRequest, { ...query, classId: "" }, signal),
    ).rejects.toThrow();
    expect(fetchRequest).not.toHaveBeenCalled();
  });
});
