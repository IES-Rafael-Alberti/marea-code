import type { Translator } from "@marea/i18n";
import { approvalAction } from "@marea/protocol";

import type { ApprovalPrompt } from "./contracts.js";

/** What the student reads about a pending action, in the interface language. */
export function describeApproval(
  { summary, toolName }: Pick<ApprovalPrompt, "summary" | "toolName">,
  translator: Translator,
): string {
  // The summary of a command is the command itself, shown as it will run whatever it says.
  const action = toolName === "execute" ? undefined : approvalAction(summary);
  return action === undefined ? summary : translator.t(`student.approval.summary.${action}`);
}
