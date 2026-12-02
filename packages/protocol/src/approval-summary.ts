/**
 * What an approval stores instead of a sentence: one fixed identifier per action, the same in every
 * language. Whoever shows it translates it. A published identifier never changes, because recorded
 * sessions and pending approvals keep it; the words are plain enough for a reader that predates it.
 */
export const APPROVAL_SUMMARIES = {
  write: "write-project-file",
  edit_file: "edit-project-file",
  execute: "run-project-command",
  delete: "delete-project-file",
} as const;

export type ApprovalAction = keyof typeof APPROVAL_SUMMARIES;

const ACTIONS: ReadonlyMap<string, ApprovalAction> = new Map(
  (Object.keys(APPROVAL_SUMMARIES) as ApprovalAction[]).map((action) => [
    APPROVAL_SUMMARIES[action],
    action,
  ]),
);

/** The action a stored summary identifies; any other text has none and is shown as stored. */
export function approvalAction(summary: string): ApprovalAction | undefined {
  return ACTIONS.get(summary);
}
