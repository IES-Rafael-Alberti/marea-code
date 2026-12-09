import type { InferenceProviderEvent, InferenceProviderRequest } from "@marea/plugin-api";
import {
  collect,
  httpResponse,
  REQUEST,
  TestCancellation,
  TestHttp,
} from "@marea/openai-compatible-inference/testing";

import { createOpenRouterProviderWith } from "./provider.js";

/** The events of one OpenRouter answer whose HTTP response has `content` and `init`. */
export function answerFromOpenRouter(
  content: string,
  init: { readonly headers?: Readonly<Record<string, string>>; readonly status?: number } = {},
  request: InferenceProviderRequest = REQUEST,
): Promise<readonly InferenceProviderEvent[]> {
  const provider = createOpenRouterProviderWith(
    { apiKey: "server-secret", endpoint: "https://openrouter.example/api" },
    new TestHttp(httpResponse(content, init)),
  );
  return collect(provider.stream(request, new TestCancellation()));
}

/** A chunk of OpenRouter's stream with its own `fields` and one piece of answer text. */
export function openRouterChunk(fields: object, finish: string | null = null): string {
  return JSON.stringify({
    ...fields,
    choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: finish }],
  });
}
