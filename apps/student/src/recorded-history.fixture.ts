import { RunHistoryResponseSchema, type RunHistoryQuery } from "@marea/protocol";
import { vi } from "vitest";

import { snapshot } from "./student-snapshot.fixture.js";
import type { FixtureServer } from "./student.fixture.js";

/** Serves what the server holds in pages of at most `page` events. */
export function recordedHistory(server: FixtureServer, page = 32) {
  return {
    readRun: vi.fn((_token: string, query: RunHistoryQuery) => {
      const through = query.throughSequence ?? server.events.size;
      const events = [...server.events.values()]
        .filter((event) => event.sequence > query.afterSequence && event.sequence <= through)
        .slice(0, Math.min(page, query.limit));
      const last = events.at(-1)?.sequence ?? through;
      return Promise.resolve(
        RunHistoryResponseSchema.parse({
          kind: "run-history-response",
          protocolVersion: "0.1",
          requestId: query.requestId,
          runId: query.runId,
          snapshot,
          state: "active",
          afterSequence: query.afterSequence,
          throughSequence: through,
          nextSequence: last < through ? last : null,
          events,
        }),
      );
    }),
  };
}
