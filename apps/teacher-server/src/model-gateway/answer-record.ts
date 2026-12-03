import type { InferenceFinishReason, InferenceOrigin } from "@marea/plugin-api";
import { ModelAnswerSchema } from "@marea/protocol";

import type { UsageLedger } from "./usage-ledger.js";

/** What is known about who answered one model call. It only informs: it can never fail a turn. */
export class AnswerRecord {
  finishReason: InferenceFinishReason | null = null;
  private origin: InferenceOrigin = {};

  readonly from = (origin: InferenceOrigin): void => {
    this.origin = origin;
  };

  save(ledger: Pick<UsageLedger, "recordAnswer">, reservationId: string): void {
    const answer = ModelAnswerSchema.safeParse({
      servedBy: this.origin.provider ?? null,
      servedModel: this.origin.model ?? null,
      finishReason: this.finishReason,
    });
    if (!answer.success || Object.values(answer.data).every((value) => value === null)) return;
    try {
      ledger.recordAnswer(reservationId, answer.data);
    } catch {
      // The call is already settled; losing this note must not change its outcome.
    }
  }
}
