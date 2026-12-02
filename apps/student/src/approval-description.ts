import type { Translator } from "@marea/i18n";

import type { ApprovalPrompt } from "./contracts.js";

/**
 * What the student reads about a pending action, in the interface language. The summary kept with
 * the approval never changes language, because a restart compares it with the rebuilt request.
 */
export function describeApproval(
  prompt: Pick<ApprovalPrompt, "summary" | "toolName">,
  translator: Translator,
): string {
  switch (prompt.toolName) {
    case undefined:
      return translator.t("student.approval.summary.write");
    case "edit_file":
    case "delete":
      return translator.t(`student.approval.summary.${prompt.toolName}`);
    default:
      // A command is shown as it will run.
      return prompt.summary;
  }
}
