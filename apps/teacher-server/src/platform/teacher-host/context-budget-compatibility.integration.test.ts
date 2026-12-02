import { expect, it, vi } from "vitest";
import {
  CredentialLoginResponseSchema,
  OpenRunRequestSchema,
  OpenRunResponseSchema,
} from "@marea/protocol";
vi.mock("bun:sqlite", () => import("../operations/retention/retention-bun-sqlite.fixture.js"));
import { syntheticOperatorPolicy } from "../../teaching/configuration/dashboard-module.fixture.js";
import { openRequest, request } from "../../product-http/product-http.fixture.js";
import { teachingConfiguration } from "../../../test-support/teaching-fixture.js";
import { composedHost, login, seededDatabase } from "./teacher-services.fixture.js";

/** A host whose class freezes `compactionPercent` into new tutoring snapshots. */
async function hostWith(compactionPercent: number | undefined) {
  const base = teachingConfiguration("tutoring");
  const host = await composedHost(
    seededDatabase({
      ...base,
      publicTemplate: {
        ...base.publicTemplate,
        ...(compactionPercent === undefined ? {} : { compactionPercent }),
      },
      providerRoute: syntheticOperatorPolicy.route.providerRoute,
    }),
  );
  const logged = await host.call("/v1/auth/login", login("student", "student-password"));
  const token = CredentialLoginResponseSchema.parse(logged.body).session.token;
  const open = async (supported?: string, body: object = openRequest) =>
    OpenRunResponseSchema.parse(
      await (
        await host.app.fetch(
          request(
            "/v1/runs/open",
            body,
            token,
            supported === undefined ? {} : { "x-marea-context-budget": supported },
          ),
        )
      ).json(),
    );
  return { open, runs: host.composed.services.runs };
}

it("sends the class compaction percentage only to clients that opt in", async () => {
  const h = await hostWith(45);
  for (const header of [undefined, "0", "true"])
    expect((await h.open(header)).snapshot).not.toHaveProperty("compactionPercent");
  const opened = await h.open("1");
  expect(opened.snapshot.compactionPercent).toBe(45);
  const resumed = await h.open("1", {
    ...openRequest,
    intent: { kind: "resume" },
    runId: opened.lease.runId,
    idempotencyKey: "resume:context",
  });
  expect(resumed.snapshot).toEqual(opened.snapshot);
});

it("leaves a configuration without a percentage to the client default", async () => {
  const h = await hostWith(undefined);
  expect((await h.open("1")).snapshot).not.toHaveProperty("compactionPercent");
});

it("keeps the baseline snapshot when a caller does not say the client opted in", async () => {
  const h = await hostWith(45);
  const opened = h.runs.open(
    { role: "student", userId: "s1", classId: "class:one", displayName: "Student" },
    OpenRunRequestSchema.parse(openRequest),
  );
  expect(opened.snapshot).not.toHaveProperty("compactionPercent");
});
