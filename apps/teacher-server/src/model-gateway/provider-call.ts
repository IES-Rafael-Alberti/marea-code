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

/**
 * Collects the provider's identifiers of one attempt. Each new one is saved at once, so a call the
 * server never finishes can still be found in the provider's logs. Saving never fails a turn.
 */
export class ProviderCallRecord {
  private readonly references: InferenceProviderReference[] = [];

  public constructor(
    private readonly ledger: ProviderCallLedger,
    private readonly reservationId: string,
    private readonly route: { readonly providerId: string; readonly model: string },
  ) {}

  /** The provider's events without its references, which are recorded instead of streamed. */
  public async *recorded(
    events: AsyncIterable<InferenceProviderEvent>,
  ): AsyncIterable<AnswerEvent> {
    for await (const event of events) {
      if (event.type !== "provider-reference") yield event;
      else if (this.add(inferenceProviderReference(event.provider, event.id)))
        this.save(null, null);
    }
  }

  /** Saves how the attempt ended, with the reference its failure carried, if any. */
  public finish(code: string, message: string, reference?: InferenceProviderReference): void {
    this.add(reference);
    this.save(
      outcomeOf(code),
      code === "completed" ? null : { code, message: message.slice(0, MAX_MESSAGE_LENGTH) },
    );
  }

  private add(reference: InferenceProviderReference | undefined): boolean {
    if (
      reference === undefined ||
      this.references.length === MAX_REFERENCES ||
      this.references.some(
        ({ provider, id }) => provider === reference.provider && id === reference.id,
      )
    )
      return false;
    this.references.push({ provider: reference.provider, id: reference.id });
    return true;
  }

  private save(outcome: ProviderCall["outcome"], failure: ProviderCall["failure"]): void {
    try {
      this.ledger.recordProviderCall(
        this.reservationId,
        ProviderCallSchema.parse({ ...this.route, outcome, failure, references: this.references }),
      );
    } catch {
      // The attempt's outcome and charge never depend on this note.
    }
  }
}
