import {
  inferenceProviderReference,
  type InferenceProviderEvent,
  type InferenceProviderReference,
} from "@marea/plugin-api";
import * as z from "zod";

/** A provider names a call once or twice; more than this is a broken plugin, not more evidence. */
const MAX_REFERENCES = 8;
const MAX_MESSAGE_LENGTH = 1_024;

const ReferenceSchema = z
  .object({ provider: z.string().min(1).max(64), id: z.string().min(1).max(128) })
  .strict();

/** Whatever a plugin sent as a reference, kept only when it has a safe identifier shape. */
const ReceivedReferenceSchema = z
  .object({ provider: z.string(), id: z.string() })
  .transform(({ provider, id }) => inferenceProviderReference(provider, id));

/**
 * What one provider attempt was and how it ended, beside its usage row: where it went, the
 * provider's own identifiers of the call, and the failure Marea saw. `outcome` is null while the
 * attempt runs, and stays null when the server stopped before it ended.
 */
export const ProviderCallSchema = z
  .object({
    providerId: z.string().min(1).max(128),
    model: z.string().min(1).max(256),
    outcome: z.enum(["completed", "failed", "cancelled"]).nullable(),
    failure: z
      .object({ code: z.string().min(1).max(64), message: z.string().max(MAX_MESSAGE_LENGTH) })
      .strict()
      .nullable(),
    references: z.array(ReferenceSchema).max(MAX_REFERENCES),
  })
  .strict();

export type ProviderCall = z.infer<typeof ProviderCallSchema>;

export interface ProviderCallLedger {
  /** Replaces what is known about the call of a reserved attempt; informative only. */
  recordProviderCall(reservationId: string, call: ProviderCall): void;
}

type AnswerEvent = Exclude<InferenceProviderEvent, { readonly type: "provider-reference" }>;

function outcomeOf(code: string): NonNullable<ProviderCall["outcome"]> {
  if (code === "completed") return "completed";
  return code === "aborted" ? "cancelled" : "failed";
}

/** How an attempt ended: its gateway code and the message Marea saw. */
interface CallEnd {
  readonly code: string;
  readonly message: string;
}

/**
 * Collects the provider's identifiers of one attempt. Each new one is saved at once, so a call the
 * server never finishes can still be found in the provider's logs. The last place is kept for the
 * reference a failure carries. Nothing is recorded for an attempt that never left for the
 * provider (told by `dispatched`, or by any event from it), and saving never fails a turn.
 */
export class ProviderCallRecord {
  private readonly references: InferenceProviderReference[] = [];
  private sent = false;

  public constructor(
    private readonly ledger: ProviderCallLedger,
    private readonly reservationId: string,
    private readonly route: { readonly providerId: string; readonly model: string },
  ) {}

  /** The provider's `onDispatch`: the request is leaving for the provider. */
  public readonly dispatched = (): void => {
    this.sent = true;
  };

  /** The provider's events without its references, which are recorded instead of streamed. */
  public async *recorded(
    events: AsyncIterable<InferenceProviderEvent>,
  ): AsyncIterable<AnswerEvent> {
    for await (const event of events) {
      this.sent = true;
      if (event.type !== "provider-reference") yield event;
      else if (this.add(event, MAX_REFERENCES - 1)) this.save(null);
    }
  }

  /** Saves how the attempt ended, with the reference its failure carried, if any. */
  public finish(code: string, message: string, reference?: InferenceProviderReference): void {
    if (!this.sent) return;
    try {
      this.add(reference, MAX_REFERENCES);
    } catch {
      // A reference that cannot even be read is dropped; the outcome is still saved.
    }
    this.save({ code, message });
  }

  private add(received: InferenceProviderReference | undefined, room: number): boolean {
    const reference = ReceivedReferenceSchema.safeParse(received).data;
    if (
      reference === undefined ||
      this.references.length >= room ||
      this.references.some(
        ({ provider, id }) => provider === reference.provider && id === reference.id,
      )
    )
      return false;
    this.references.push(reference);
    return true;
  }

  /** Without an end the attempt is still running. */
  private save(end: CallEnd | null): void {
    try {
      this.ledger.recordProviderCall(
        this.reservationId,
        ProviderCallSchema.parse({
          ...this.route,
          outcome: end === null ? null : outcomeOf(end.code),
          failure:
            end === null || end.code === "completed"
              ? null
              : { code: end.code, message: end.message.slice(0, MAX_MESSAGE_LENGTH) },
          references: this.references,
        }),
      );
    } catch {
      // The attempt's outcome and charge never depend on this note.
    }
  }
}
