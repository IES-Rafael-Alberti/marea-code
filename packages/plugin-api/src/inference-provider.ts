import type { ProviderSettingsDescriptor } from "./provider-settings.js";
import type { ProviderModel } from "./provider-models.js";
import type { ModelCatalog } from "./model-catalog.js";
import * as z from "zod";

import {
  createCommonManifestShape,
  hasSafeRelationships,
  safeRelationshipMessage,
} from "./manifest-fields.js";

export function createInferenceProviderManifestSchema() {
  return z
    .object({
      ...createCommonManifestShape(),
      kind: z.literal("inference-provider"),
      apiVersion: z.literal("1.0"),
      capabilities: z
        .array(
          z.enum([
            "image-input",
            "prompt-caching",
            "reasoning-controls",
            "streaming",
            "structured-output",
            "tool-calls",
          ]),
        )
        .refine((values) => new Set(values).size === values.length, "Capabilities must be unique.")
        .readonly(),
      runtimeTargets: z.tuple([z.literal("teacher-server")]).readonly(),
      dataClassifications: z
        .array(z.enum(["student-content", "student-identifier", "usage-metadata"]))
        .min(1)
        .refine(
          (values) => new Set(values).size === values.length,
          "Data classifications must be unique.",
        )
        .readonly(),
    })
    .strict()
    .refine(hasSafeRelationships, safeRelationshipMessage())
    .readonly();
}

export type InferenceProviderManifest = z.infer<
  ReturnType<typeof createInferenceProviderManifestSchema>
>;

export interface InferenceProviderCatalogEntry {
  readonly settings?: ProviderSettingsDescriptor;
  readonly manifest: InferenceProviderManifest;
  readonly create: InferenceProviderFactory;
  readonly listModels?: (
    configuration: InferenceProviderConfiguration,
    signal: AbortSignal,
  ) => Promise<readonly ProviderModel[]>;
}

export type InferenceMessageRole = "assistant" | "system" | "tool" | "user";

export interface InferenceMessageToolCall {
  readonly arguments: Readonly<Record<string, string>>;
  readonly callId: string;
  readonly name: string;
}

export interface InferenceMessage {
  readonly content: string;
  readonly role: InferenceMessageRole;
  readonly toolCallId?: string;
  readonly toolCalls?: readonly InferenceMessageToolCall[];
}

export type InferenceJsonValue = z.infer<ReturnType<typeof z.json>>;

export interface InferenceToolDefinition {
  readonly description: string;
  readonly inputSchema: InferenceJsonValue;
  readonly name: string;
}

/** Who is answering a request, when the provider is a router or the model is an alias. */
export interface InferenceOrigin {
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
}

export interface InferenceProviderRequest {
  /** Told once per response, as soon as the provider says who answers. Purely informative. */
  readonly onOrigin?: ((origin: InferenceOrigin) => void) | undefined;
  /**
   * Told right before the request leaves for the provider, after any local admission check, so
   * the host records only calls the provider could have received. Purely informative; a provider
   * that never tells it is taken as dispatched by its first event.
   */
  readonly onDispatch?: (() => void) | undefined;
  /** Output room to ask for; with `preferModelMaxOutput` it is only the fallback. */
  readonly maxOutputTokens?: number;
  /**
   * Asks for the largest output the model declares in its catalog (`ProviderModel.maxOutputTokens`).
   * `maxOutputTokens` applies instead when the model declares none. Providers still fit the result
   * to the model context. Absent means the request's own `maxOutputTokens`, capped by the model.
   */
  readonly preferModelMaxOutput?: boolean;
  readonly messages: readonly InferenceMessage[];
  readonly requestId: string;
  readonly tools: readonly InferenceToolDefinition[];
  readonly upstreamModel: string;
}

export type InferenceFinishReason = "length" | "stop" | "tool-call";

/** Why a provider adapter rewrote a malformed tool call instead of failing the whole response. */
export type InferenceToolCallRepairCause =
  | "non-string-argument"
  | "malformed-arguments"
  | "missing-id"
  | "invalid-id"
  | "duplicate-id"
  | "missing-name"
  | "invalid-name";

/** The call as the model sent it, bounded, for operator diagnosis; never shown to students. */
export interface InferenceToolCallRepair {
  readonly causes: readonly InferenceToolCallRepairCause[];
  readonly rawName: string | null;
  readonly rawArguments: string;
}

/**
 * The provider's own identifier for one call (OpenRouter's generation id `gen-…`, a request id),
 * so an operator can find the same call in the provider's logs. `provider` names who issued it.
 * Purely informative: hosts record it and never show it to students as output.
 */
export interface InferenceProviderReference {
  readonly provider: string;
  readonly id: string;
}

/** Bounded to characters that cannot carry text from the conversation. */
const REFERENCE_PROVIDER = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const REFERENCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

/** A reference when both parts have a safe identifier shape; anything else is dropped. */
export function inferenceProviderReference(
  provider: string,
  id: string | null | undefined,
): InferenceProviderReference | undefined {
  return typeof id === "string" && REFERENCE_PROVIDER.test(provider) && REFERENCE_ID.test(id)
    ? Object.freeze({ provider, id })
    : undefined;
}

export type InferenceProviderEvent =
  | { readonly type: "text-delta"; readonly text: string }
  /** Sent as soon as the provider identifies the call; it may come again with another id. */
  | ({ readonly type: "provider-reference" } & InferenceProviderReference)
  | {
      readonly type: "tool-call";
      readonly arguments: Readonly<Record<string, string>>;
      readonly callId: string;
      readonly name: string;
      readonly repair?: InferenceToolCallRepair;
    }
  | {
      readonly type: "usage";
      readonly inputTokens: number;
      readonly outputTokens: number;
      /** The model's context window, when the provider knows it. */
      readonly contextWindowTokens?: number;
    }
  | { readonly type: "completed"; readonly finishReason: InferenceFinishReason };

export interface InferenceProvider {
  stream(
    request: InferenceProviderRequest,
    cancellation: InferenceCancellation,
  ): AsyncIterable<InferenceProviderEvent>;
}

export interface InferenceCancellation {
  readonly aborted: boolean;
  subscribe(listener: () => void): () => void;
}

export interface InferenceProviderConfiguration {
  readonly settings?: Readonly<Record<string, string>>;
  readonly apiKey: string;
  readonly endpoint?: string;
  /**
   * The host's shared catalog for this connection, so admission and the host's own context
   * lookups keep one last-good list and one refresh. Providers load their own without it.
   */
  readonly models?: ModelCatalog;
}

export type InferenceProviderFactory = (
  configuration: InferenceProviderConfiguration,
) => InferenceProvider;

export type InferenceProviderErrorCode =
  | "aborted"
  | "authentication-failed"
  | "invalid-response"
  | "rate-limited"
  | "unavailable"
  | "context-exceeded"
  | "context-unavailable"
  /** The provider account has no credit left; only the teacher can fix it. */
  | "credit-exhausted"
  /** The provider refused this request as invalid; sending it again fails the same way. */
  | "request-rejected"
  /** The provider has no route for the selected model; the teacher must select another. */
  | "model-unavailable";

/**
 * What happened to the network connection, when that is why a request failed. `none`: it was never
 * established, so the provider received nothing and charged nothing. `lost`: it broke afterwards.
 */
export type InferenceConnectionFailure = "none" | "lost";

export class InferenceProviderError extends Error {
  public readonly code: InferenceProviderErrorCode;
  public readonly connection: InferenceConnectionFailure | undefined;
  public readonly retryAfterMs: number | undefined;
  public readonly retryable: boolean;
  /** The provider's identifier of the failed call, when it gave one before failing. */
  public readonly reference: InferenceProviderReference | undefined;

  public constructor(options: {
    readonly code: InferenceProviderErrorCode;
    readonly connection?: InferenceConnectionFailure | undefined;
    readonly message: string;
    readonly reference?: InferenceProviderReference | undefined;
    readonly retryAfterMs?: number | undefined;
    readonly retryable: boolean;
  }) {
    super(options.message);
    this.name = "InferenceProviderError";
    this.code = options.code;
    this.connection = options.connection;
    this.reference = options.reference;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
  }

  /** The same failure naming the call the provider identified; a reference it has is kept. */
  public withReference(reference: InferenceProviderReference | undefined): InferenceProviderError {
    if (reference === undefined || this.reference !== undefined) return this;
    return new InferenceProviderError({
      code: this.code,
      connection: this.connection,
      message: this.message,
      reference,
      retryAfterMs: this.retryAfterMs,
      retryable: this.retryable,
    });
  }
}

export function defineInferenceProviderCatalogEntry(
  entry: InferenceProviderCatalogEntry,
): InferenceProviderCatalogEntry {
  return entry;
}
