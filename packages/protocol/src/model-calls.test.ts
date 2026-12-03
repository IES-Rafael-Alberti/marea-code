import { expect, it } from "vitest";
import {
  MAX_MODEL_CALLS,
  ModelAnswerSchema,
  ModelCallsQuerySchema,
  ModelCallsResponseSchema,
} from "./model-calls.js";

const ANSWER = { servedBy: "Provider One", servedModel: "vendor/model", finishReason: "length" };
const CALL = {
  ...ANSWER,
  id: "attempt:1",
  startedAt: "2026-12-03T08:00:00.000Z",
  purpose: "tutoring",
  inputTokens: 0,
  outputTokens: null,
};

it("accepts everything or nothing known about an answer, within bounds", () => {
  const unknown = { servedBy: null, servedModel: null, finishReason: null };
  for (const value of [
    ANSWER,
    unknown,
    { ...ANSWER, finishReason: "stop" },
    { ...ANSWER, finishReason: "tool-call" },
    { ...ANSWER, servedBy: "x".repeat(128), servedModel: "x".repeat(256) },
  ])
    expect(ModelAnswerSchema.parse(value)).toEqual(value);
  for (const value of [
    {},
    { ...ANSWER, extra: true },
    { ...ANSWER, finishReason: "error" },
    { ...ANSWER, servedBy: "" },
    { ...ANSWER, servedModel: "" },
    { ...ANSWER, servedBy: "x".repeat(129) },
    { ...ANSWER, servedModel: "x".repeat(257) },
  ])
    expect(ModelAnswerSchema.safeParse(value).success).toBe(false);
});

it("closes the query and the bounded list of calls", () => {
  expect(ModelCallsQuerySchema.parse({ runId: "run:one" })).toEqual({ runId: "run:one" });
  for (const value of [{}, { runId: "run:one", extra: true }])
    expect(ModelCallsQuerySchema.safeParse(value).success).toBe(false);
  const calls = (count: number) => ({ calls: Array.from({ length: count }, () => CALL) });
  expect(MAX_MODEL_CALLS).toBe(200);
  expect(ModelCallsResponseSchema.parse(calls(200)).calls[199]).toEqual(CALL);
  expect(
    ModelCallsResponseSchema.parse({ calls: [{ ...CALL, purpose: "evaluation" }] }).calls,
  ).toHaveLength(1);
  for (const value of [
    calls(201),
    { ...calls(1), extra: true },
    ...[
      { extra: true },
      { id: "" },
      { purpose: "other" },
      { inputTokens: -1 },
      { outputTokens: -1 },
      { outputTokens: 1.5 },
    ].map((change) => ({ calls: [{ ...CALL, ...change }] })),
  ])
    expect(ModelCallsResponseSchema.safeParse(value).success).toBe(false);
});
