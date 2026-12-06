import { ModelAnswerSchema, type ModelAnswer } from "@marea/protocol";
import type { SqliteApplicationDatabase, SqliteRow } from "@marea/sqlite-storage";
import * as z from "zod";

import { ProviderCallSchema, type ProviderCall } from "../../model-gateway/provider-call.js";
import { rowInteger, rowNullableText, rowText } from "./row-parser.boundary.js";

/**
 * One call the server made to an inference provider, as the usage ledger keeps it: Marea's own
 * identifiers (run, request, attempt) beside the provider's (`call.references`). Class reports
 * keep a separate ledger, where `runId` is the report account rather than a session.
 */
export interface ProviderAttempt extends ModelAnswer {
  readonly ledger: "sessions" | "class-reports";
  readonly runId: string;
  readonly purpose: string;
  readonly requestId: string;
  readonly attempt: number;
  /** The usage state: settled, breached, unknown, or reserved while it runs. */
  readonly state: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  /** Null for attempts recorded before the server kept it. */
  readonly call: ProviderCall | null;
}

const Instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

/** Every field narrows the result; `from` is inclusive and `to` exclusive, both UTC instants. */
export const ProviderAttemptQuerySchema = z
  .object({
    from: Instant.optional(),
    to: Instant.optional(),
    runId: z.string().min(1).optional(),
    requestId: z.string().min(1).optional(),
  })
  .strict();

export type ProviderAttemptQuery = z.input<typeof ProviderAttemptQuerySchema>;

/** Bounds one read; a day of a class stays far below it. */
export const MAX_PROVIDER_ATTEMPTS = 10_000;

const COLUMNS =
  "run_id, purpose, request_id, attempt, state, input_tokens, output_tokens, created_at, settled_at, response_json, provider_call_json";
const FILTER =
  "(?1 IS NULL OR created_at >= ?1) AND (?2 IS NULL OR created_at < ?2) AND (?3 IS NULL OR run_id = ?3) AND (?4 IS NULL OR request_id = ?4)";

function storedJson<T>(row: SqliteRow, key: string, schema: z.ZodType<T>): T | null {
  const text = row[key];
  // Null before the server kept the note, and absent on a schema that cannot hold it.
  if (typeof text !== "string") return null;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    // A damaged note must not hide the attempt itself.
    return null;
  }
}

/** The provider's own identifiers of an attempt's call, as `provider:id`. */
export function providerReferencesOf(row: SqliteRow): readonly string[] {
  return (
    storedJson(row, "provider_call_json", ProviderCallSchema)?.references.map(
      ({ provider, id }) => `${provider}:${id}`,
    ) ?? []
  );
}

function attemptOf(row: SqliteRow): ProviderAttempt {
  const state = rowText(row, "state");
  const settled = state === "settled" || state === "breached";
  const answer = storedJson(row, "response_json", ModelAnswerSchema);
  return {
    ledger: rowText(row, "ledger") === "sessions" ? "sessions" : "class-reports",
    runId: rowText(row, "run_id"),
    purpose: rowText(row, "purpose"),
    requestId: rowText(row, "request_id"),
    attempt: rowInteger(row, "attempt"),
    state,
    startedAt: rowText(row, "created_at"),
    finishedAt: rowNullableText(row, "settled_at"),
    inputTokens: settled ? rowInteger(row, "input_tokens") : null,
    outputTokens: settled ? rowInteger(row, "output_tokens") : null,
    servedBy: answer?.servedBy ?? null,
    servedModel: answer?.servedModel ?? null,
    finishReason: answer?.finishReason ?? null,
    call: storedJson(row, "provider_call_json", ProviderCallSchema),
  };
}

export class SqliteProviderAttemptRepository {
  public constructor(private readonly database: Pick<SqliteApplicationDatabase, "readAll">) {}

  /** Attempts in start order; `truncated` says that more than the bound matched. */
  public find(
    query: ProviderAttemptQuery,
    limit = MAX_PROVIDER_ATTEMPTS,
  ): { readonly attempts: readonly ProviderAttempt[]; readonly truncated: boolean } {
    const filter = ProviderAttemptQuerySchema.parse(query);
    const bound = z.number().int().positive().max(MAX_PROVIDER_ATTEMPTS).parse(limit);
    const rows = this.database.readAll(
      `SELECT 'sessions' AS ledger, ${COLUMNS} FROM marea_usage_attempts WHERE ${FILTER}
      UNION ALL SELECT 'class-reports' AS ledger, ${COLUMNS} FROM marea_educational_usage_attempts WHERE ${FILTER}
      ORDER BY created_at, ledger DESC, run_id, request_id, attempt LIMIT ?5`,
      [
        filter.from ?? null,
        filter.to ?? null,
        filter.runId ?? null,
        filter.requestId ?? null,
        bound + 1,
      ],
    );
    return { attempts: rows.slice(0, bound).map(attemptOf), truncated: rows.length > bound };
  }
}
