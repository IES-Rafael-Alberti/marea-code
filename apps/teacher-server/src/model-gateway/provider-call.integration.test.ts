import {
  InferenceProviderError,
  type InferenceProvider,
  type InferenceProviderEvent,
} from "@marea/plugin-api";
import { inferenceProviderCatalog } from "@marea/plugin-runtime";
import { createProviderCallMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { USAGE_REQUEST as request } from "../../test-support/usage-fixture.js";
import { SqliteProviderAttemptRepository } from "../platform/persistence/sqlite-provider-attempts.js";
import { BudgetedInferenceProvider } from "./budgeted-provider.boundary.js";
import {
  cancellation,
  collect,
  collectAttempts,
  completed,
  fixture,
  usage,
} from "./budgeted-provider.fixture.js";

const opened: ReturnType<typeof fixture>["database"][] = [];
afterEach(() => {
  for (const database of opened.splice(0)) database.close();
  vi.restoreAllMocks();
});

const reference = (id: string): InferenceProviderEvent => ({
  type: "provider-reference",
  provider: "openrouter",
  id,
});

/** `provider` metered on the current schema, with the provider calls the ledger keeps. */
function ledger(provider: InferenceProvider, providerInputTokenCeiling?: number) {
  const f = fixture();
  opened.push(f.database);
  for (const migration of createProviderCallMigrationCatalog().slice(8))
    for (const sql of migration.statements) f.database.executeScript(sql);
  const repository = new SqliteProviderAttemptRepository(f.database);
  return {
    f,
    provider: new BudgetedInferenceProvider({
      ...f.options,
      ...(providerInputTokenCeiling === undefined ? {} : { providerInputTokenCeiling }),
      provider,
    }),
    calls: () =>
      repository.find({ runId: "run:a" }).attempts.map(({ attempt: number, call }) => ({
        attempt: number,
        call,
      })),
  };
}

/** A metered provider whose attempts follow `scripts`, one per attempt. */
function metered(
  scripts: readonly (readonly (InferenceProviderEvent | Error)[])[],
  providerInputTokenCeiling?: number,
) {
  let attempt = 0;
  const subject = ledger(
    {
      async *stream(received) {
        const script = scripts[attempt] ?? [];
        attempt += 1;
        received.onDispatch?.();
        await Promise.resolve();
        for (const event of script) {
          if (event instanceof Error) throw event;
          yield event;
        }
      },
    },
    providerInputTokenCeiling,
  );
  return { ...subject, sent: () => attempt };
}

const ROUTE = { providerId: "openrouter", model: request.upstreamModel };

describe("provider calls in the usage ledger", () => {
  it("records the references of a completed call without streaming them", async () => {
    const subject = metered([
      [
        reference("gen-1"),
        { type: "text-delta", text: "Hi" },
        reference("gen-1"),
        usage,
        completed,
      ],
    ]);
    const events = await collect(subject.provider.stream(request, cancellation()));
    expect(events).toEqual([{ type: "text-delta", text: "Hi" }, usage, completed]);
    expect(subject.calls()).toEqual([
      {
        attempt: 1,
        call: {
          ...ROUTE,
          outcome: "completed",
          failure: null,
          references: [{ provider: "openrouter", id: "gen-1" }],
        },
      },
    ]);
  });

  it("keeps the reference as soon as it arrives, before the call ends", async () => {
    const subject = metered([[reference("gen-early"), { type: "text-delta", text: "a" }]]);
    const iterator = subject.provider.stream(request, cancellation())[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({
      done: false,
      value: { type: "text-delta", text: "a" },
    });
    expect(subject.calls()[0]?.call).toEqual({
      ...ROUTE,
      outcome: null,
      failure: null,
      references: [{ provider: "openrouter", id: "gen-early" }],
    });
    await iterator.return?.();
    expect(subject.calls()[0]?.call).toMatchObject({
      outcome: "cancelled",
      failure: { code: "aborted", message: "The inference request was cancelled." },
    });
  });

  it("records one row per retried attempt, each with its own reference and failure", async () => {
    const subject = metered([
      [
        new InferenceProviderError({
          code: "unavailable",
          message: "The inference provider is unavailable.",
          reference: { provider: "openrouter", id: "gen-a" },
          retryable: true,
        }),
      ],
      [reference("gen-b"), usage, completed],
    ]);
    const results = await collectAttempts({ ...subject.f, metered: subject.provider }, () =>
      Promise.resolve(),
    );
    expect(results.at(-1)).toEqual({ event: completed, type: "event" });
    expect(subject.calls()).toEqual([
      {
        attempt: 1,
        call: {
          ...ROUTE,
          outcome: "failed",
          failure: { code: "unavailable", message: "The inference provider is unavailable." },
          references: [{ provider: "openrouter", id: "gen-a" }],
        },
      },
      {
        attempt: 2,
        call: {
          ...ROUTE,
          outcome: "completed",
          failure: null,
          references: [{ provider: "openrouter", id: "gen-b" }],
        },
      },
    ]);
  });

  it("records a call Marea refused for its budget as failed, keeping its reference", async () => {
    const subject = metered([
      [reference("gen-1"), { type: "usage", inputTokens: 99, outputTokens: 1 }],
    ]);
    await expect(collect(subject.provider.stream(request, cancellation()))).rejects.toMatchObject({
      code: "budget-exhausted",
    });
    expect(subject.calls()[0]?.call).toEqual({
      ...ROUTE,
      outcome: "failed",
      failure: {
        code: "budget-exhausted",
        message: "The session has insufficient inference budget.",
      },
      references: [{ provider: "openrouter", id: "gen-1" }],
    });
  });

  it("records no provider call when Marea refused the route before sending it", async () => {
    const subject = metered([[reference("gen-1"), usage, completed]], 11);
    await expect(collect(subject.provider.stream(request, cancellation()))).rejects.toMatchObject({
      code: "budget-exhausted",
    });
    expect(subject.sent()).toBe(0);
    expect(subject.calls()).toEqual([{ attempt: 1, call: null }]);
  });

  it("keeps the real failure and its outcome when the failure names the call badly", async () => {
    const failure = new InferenceProviderError({
      code: "unavailable",
      message: "The inference provider is unavailable.",
      reference: { provider: "openrouter", id: "gen 1\nprivate text" },
      retryable: false,
    });
    const subject = metered([[reference("gen-1"), failure]]);
    await expect(collect(subject.provider.stream(request, cancellation()))).rejects.toBe(failure);
    expect(subject.calls()[0]?.call).toEqual({
      ...ROUTE,
      outcome: "failed",
      failure: { code: "unavailable", message: "The inference provider is unavailable." },
      references: [{ provider: "openrouter", id: "gen-1" }],
    });
  });

  it("records no provider call when OpenRouter's own admission refused it before sending", async () => {
    const openrouter = inferenceProviderCatalog.find(
      ({ manifest }) => manifest.id === "org.marea.openrouter",
    );
    if (openrouter === undefined) throw new Error("OpenRouter is not in the catalog.");
    const fetch = vi.spyOn(globalThis, "fetch");
    const subject = ledger(
      openrouter.create({
        apiKey: "synthetic-secret-key",
        models: () =>
          Promise.resolve([
            { id: request.upstreamModel, name: "Model", pricing: null, contextWindowTokens: 100 },
          ]),
      }),
    );
    await expect(collect(subject.provider.stream(request, cancellation()))).rejects.toMatchObject({
      code: "context-exceeded",
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(subject.calls()).toEqual([{ attempt: 1, call: null }]);
  });
});
