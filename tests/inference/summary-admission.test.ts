import { describe, expect, it } from "vitest";

import { HumanMessage } from "../../packages/deepagents-adapter/src/adapter.fixture.js";
import {
  SUMMARY_INSTRUCTIONS,
  summarize,
  type SummaryModel,
} from "../../packages/deepagents-adapter/src/compaction-summary.boundary.js";
import { createContextPreflight } from "../../packages/openai-compatible-inference/src/context-preflight.js";

/** OpenRouter's own admission for a 40,000-token model with the default output reservation. */
const preflight = createContextPreflight(() =>
  Promise.resolve([{ id: "m", name: "M", pricing: null, contextWindowTokens: 40_000 }]),
);

/** Summarizes `messages` within the 40,000-token window, returning every request sent. */
async function requests(messages: Parameters<typeof summarize>[1]): Promise<readonly string[]> {
  const sent: string[] = [];
  const model: SummaryModel = {
    invoke: (input) => {
      sent.push(input[1]?.text ?? "");
      return Promise.resolve("Resumen.");
    },
  };
  await summarize(model, messages, { tokens: 40_000 - 12_288, ledger: { calls: 8, pending: 0 } });
  return sent;
}

describe("summary requests against the provider's own admission", () => {
  it.each([
    ["quotes", '"'],
    ["backslashes", "\\"],
    ["control characters", "\u0001"],
    ["newlines and tabs", "\n\t"],
  ])("fits text full of %s, which escaping enlarges", async (_name, character) => {
    const text = character.repeat(50_000);
    const sent = await requests([new HumanMessage(text), new HumanMessage(text)]);
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent)
      await expect(
        preflight(
          {
            requestId: "summary",
            upstreamModel: "m",
            tools: [],
            messages: [
              { content: SUMMARY_INSTRUCTIONS, role: "system" },
              { content: request, role: "user" },
            ],
          },
          new AbortController().signal,
        ),
      ).resolves.toMatchObject({ contextWindowTokens: 40_000 });
  });
});
