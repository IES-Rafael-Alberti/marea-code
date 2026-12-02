const digest = `sha256:${"a".repeat(64)}`;

/** A complete, valid open-run response for protocol tests. */
export const validOpenResponse = {
  protocolVersion: "0.1",
  requestId: "request-1",
  highestDurableSequence: 1,
  lease: {
    runId: "run-1",
    token: "base64url_token_value_with_safe_length_1234",
    issuedAt: "2026-09-03T10:00:00.000Z",
    expiresAt: "2026-09-03T10:10:00.000Z",
  },
  snapshot: {
    id: "snapshot-1",
    agentMode: "tutoring",
    modelAlias: "marea",
    prompt: {
      version: "prompt-1",
      digest,
      content: "Guide the student with questions.",
    },
    didacticSkills: [
      { id: "marea/testing", digest },
      { id: "teacher/t-1/api-testing", digest },
      { id: "center/center-1/refactoring", digest },
    ],
    teacherToolPolicy: {
      version: "policy-1",
      restrictions: [
        { tool: "write_file", effect: "require-approval" },
        { tool: "execute", effect: "deny" },
      ],
    },
  },
} as const;
