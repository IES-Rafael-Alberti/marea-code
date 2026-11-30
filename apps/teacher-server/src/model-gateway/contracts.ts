import type { InferenceProvider, InferenceProviderError } from "@marea/plugin-api";
import type { ModelGatewayRequest, ModelGatewayStreamChunk } from "@marea/protocol";

export interface PrivateModelRoute {
  readonly provider: InferenceProvider;
  readonly upstreamModel: string;
}

export interface ModelGatewayClock {
  now(): string;
}

export interface ModelGatewayRetryScheduler {
  /** Waits before the attempt after `attempt`, which failed; the first attempt is 1. */
  wait(error: InferenceProviderError, signal: AbortSignal, attempt: number): Promise<void>;
}

export interface ModelGateway {
  stream(request: ModelGatewayRequest, signal: AbortSignal): AsyncIterable<ModelGatewayStreamChunk>;
}
