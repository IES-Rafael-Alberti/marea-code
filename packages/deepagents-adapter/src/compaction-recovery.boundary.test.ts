import { HumanMessage } from "@langchain/core/messages";
import { expect, it } from "vitest";

import { Recovery } from "./compaction-recovery.boundary.js";
import { ModelStreamError } from "./contracts.js";

const refusal = () =>
  new ModelStreamError({ code: "context-exceeded", message: "Too large.", retryable: false });

it("lowers the window below a refused request, by at least a quarter", () => {
  const recovery = new Recovery(256_000);
  recovery.refused(refusal(), [new HumanMessage("a")], 45_000);
  expect([recovery.window, recovery.refusals]).toEqual([44_999, 1]);
  // A small refused request cannot shrink it below room for a 4,096-token summary request.
  recovery.refused(refusal(), [new HumanMessage("b")], 1_000);
  expect(recovery.window).toBe(12_288 + 4_096);
  recovery.refused(refusal(), [new HumanMessage("c")], 99_999);
  expect(recovery.window).toBe(Math.floor((12_288 + 4_096) * 0.75));
});

it("learns from a summary the model refused, reserve included, on one shared ledger", () => {
  const recovery = new Recovery(256_000);
  const allowance = recovery.allowance(5_000);
  expect(allowance).toEqual({ tokens: 5_000, ledger: { calls: 8, pending: 0 } });
  expect(recovery.allowance(1).ledger).toBe(allowance.ledger);
  allowance.ledger.calls = 6;
  allowance.ledger.pending = 20_000;
  expect(recovery.summaryRefused(refusal())).toBe(true);
  expect(recovery.window).toBe(20_000 + 12_288 - 1);
  expect(recovery.ledger).toEqual({ calls: 6, pending: 0 });
});

it("skips a summary that never reached the model, without learning or counting a refusal", () => {
  const recovery = new Recovery(256_000);
  expect(recovery.summaryRefused(refusal())).toBe(false);
  expect([recovery.window, recovery.refusals]).toEqual([256_000, 0]);
});

it("keeps every other failure final", () => {
  const recovery = new Recovery(256_000);
  const failure = new Error("network down");
  expect(() => {
    recovery.refused(failure, [], 1);
  }).toThrow(failure);
  expect(() => {
    recovery.summaryRefused(failure);
  }).toThrow(failure);
  expect(recovery.refusals).toBe(0);
});

it("gives up after six refusals and never resends a refused request unchanged", () => {
  const recovery = new Recovery(256_000);
  const last = refusal();
  for (let index = 0; index < 6; index += 1)
    recovery.refused(refusal(), [new HumanMessage(String(index))], 200_000);
  expect(() => {
    recovery.refused(last, [], 200_000);
  }).toThrow(last);
  expect(() => {
    recovery.assertChanged([new HumanMessage("5")]);
  }).toThrow();
  expect(() => {
    recovery.assertChanged([new HumanMessage("6")]);
  }).not.toThrow();
});
