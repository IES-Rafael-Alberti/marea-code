import type { InferenceProvider } from "@marea/plugin-api";
import {
  contextLengthExceeded,
  createOpenAiCompatibleProvider,
  type ChatCompletionsHttpPort,
  type OpenAiCompatibleDialect,
  type Preflight,
} from "@marea/openai-compatible-inference";

import { openRouterChunkMetadata } from "./chunk-metadata.boundary.js";
import type { OpenRouterConfiguration } from "./configuration.js";

const OPENROUTER_DIALECT: OpenAiCompatibleDialect = Object.freeze({
  chunkMetadata: openRouterChunkMetadata,
  // OpenRouter reports a request that does not fit the model as HTTP 400 with the typed reason
  // `context_length_exceeded`, like OpenAI.
  contextExceeded: contextLengthExceeded,
  // OpenRouter sends the generation id of every response in this header, errors included.
  references: Object.freeze({ provider: "openrouter", header: "x-generation-id" }),
});

export function createOpenRouterProviderWith(
  configuration: OpenRouterConfiguration,
  http: ChatCompletionsHttpPort,
  preflight?: Preflight,
): InferenceProvider {
  return createOpenAiCompatibleProvider({
    configuration,
    dialect: OPENROUTER_DIALECT,
    http,
    preflight,
  });
}
