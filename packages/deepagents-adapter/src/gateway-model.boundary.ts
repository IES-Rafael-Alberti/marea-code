import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BindToolsInput,
} from "@langchain/core/language_models/chat_models";
import type { BaseLanguageModelInput } from "@langchain/core/language_models/base";
import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import type { Runnable } from "@langchain/core/runnables";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";
import {
  CURRENT_PROTOCOL_VERSION,
  ModelGatewayMessageSchema,
  ModelGatewayRequestSchema,
  RequestIdSchema,
  type ModelGatewayMessage,
  type ModelGatewayRequest,
  type ModelGatewayStreamChunk,
  type RequestId,
} from "@marea/protocol";
import * as z from "zod";

import { ModelStreamError, type MareaGatewayModelOptions } from "./contracts.js";
import { DEEPAGENTS_BUILT_IN_TOOLS, toInternalToolName, toPublicToolName } from "./tool-names.js";
import {
  toInternalArguments,
  toPublicArguments,
  toPublicInputSchema,
} from "./tool-parameters.boundary.js";

interface GatewayCallOptions extends BaseChatModelCallOptions {
  readonly tools?: readonly BindToolsInput[];
}

function textArguments(args: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === null || value === undefined) continue;
    result[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return result;
}

const toolCallSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    // History is replayed, never rejected: non-text values become text, as the provider does.
    args: z.record(z.string(), z.unknown()).transform(textArguments),
  })
  .readonly();

const openAiToolSchema = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z.string().min(1),
    description: z.string().min(1),
    parameters: z.record(z.string(), z.json()),
  }),
});

/** DeepAgents selects the Marea harness profile by this `provider:model` identifier. */
export const GATEWAY_MODEL_PROFILE_KEY = "marea:gateway";

export class MareaGatewayChatModel extends BaseChatModel<GatewayCallOptions> {
  readonly options: MareaGatewayModelOptions;
  readonly modelName = GATEWAY_MODEL_PROFILE_KEY;
  /** The model's context window, as the server last reported it. */
  contextWindowTokens: number | undefined;

  constructor(options: MareaGatewayModelOptions) {
    super({});
    this.options = options;
  }

  _llmType(): string {
    return "marea-gateway";
  }

  override bindTools(
    tools: BindToolsInput[],
  ): Runnable<BaseLanguageModelInput, AIMessageChunk, GatewayCallOptions> {
    return this.withConfig({ tools: Object.freeze([...tools]) });
  }

  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    let aggregate: ChatGenerationChunk | undefined;
    for await (const chunk of this._streamResponseChunks(messages, options)) {
      aggregate = aggregate === undefined ? chunk : aggregate.concat(chunk);
    }
    if (aggregate === undefined) {
      throw gatewayContractError();
    }
    return { generations: [aggregate] };
  }

  override async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): AsyncGenerator<ChatGenerationChunk> {
    const signal = options.signal ?? new AbortController().signal;
    const requestId = RequestIdSchema.parse(this.options.nextRequestId());
    const request = createRequest(requestId, messages, options.tools ?? []);
    const state = new GatewayStreamState(requestId);

    for await (const chunk of this.options.gateway.stream(request, signal)) {
      state.accept(chunk);
      if (chunk.event === "completed")
        this.contextWindowTokens = chunk.usage.contextWindowTokens ?? this.contextWindowTokens;
      const generation = generationFor(chunk, state);
      if (generation !== null) {
        yield generation;
      }
    }
    state.assertCompleted();
  }
}

/** The gateway contract's per-request message limit; compaction keeps sessions below it. */
export const GATEWAY_MESSAGE_LIMIT = 256;

function createRequest(
  requestId: RequestId,
  messages: readonly BaseMessage[],
  tools: readonly BindToolsInput[],
): ModelGatewayRequest {
  if (messages.length > GATEWAY_MESSAGE_LIMIT) {
    // Last-resort guard: compaction should make this unreachable in a real session.
    throw new ModelStreamError({
      code: "context-exceeded",
      message:
        "The conversation has more messages than the model gateway accepts in one request. Start a new session to continue. Nothing was truncated.",
      retryable: false,
    });
  }
  return ModelGatewayRequestSchema.parse({
    kind: "model-gateway-request",
    protocolVersion: CURRENT_PROTOCOL_VERSION,
    requestId,
    modelAlias: "marea",
    messages: translateMessages(messages),
    tools: translateTools(tools),
  });
}

/** Messages have no fixed size: the model context bounds them, and compaction keeps it. */
function translateMessages(messages: readonly BaseMessage[]): readonly ModelGatewayMessage[] {
  const toolNames = new Map<string, string>();
  return messages
    .filter((message) => !isEmptyAssistantMessage(message))
    .map((message) => translateMessage(message, toolNames));
}

/** Sessions saved before empty replies were refused hold such messages; the gateway rejects them. */
function isEmptyAssistantMessage(message: BaseMessage): boolean {
  return (
    AIMessage.isInstance(message) &&
    message.text.length === 0 &&
    (message.tool_calls ?? []).length === 0
  );
}

/** A tool message must carry text; older sessions may hold an empty one. */
const EMPTY_TOOL_RESULT = "The tool returned no content.";

function translateMessage(
  message: BaseMessage,
  toolNames: Map<string, string>,
): ModelGatewayMessage {
  if (SystemMessage.isInstance(message)) {
    return ModelGatewayMessageSchema.parse({ role: "system", content: message.text });
  }
  if (HumanMessage.isInstance(message)) {
    return ModelGatewayMessageSchema.parse({ role: "student", content: message.text });
  }
  if (AIMessage.isInstance(message)) {
    const toolCalls = (message.tool_calls ?? []).map((input) => {
      const parsed = parseToolCall(input);
      const publicName = toPublicToolName(parsed.name);
      toolNames.set(parsed.id, publicName);
      return {
        callId: parsed.id,
        tool: publicName,
        arguments: toPublicArguments(parsed.name, parsed.args),
      };
    });
    return ModelGatewayMessageSchema.parse({
      role: "assistant",
      content: message.text,
      toolCalls,
    });
  }
  if (ToolMessage.isInstance(message)) {
    return ModelGatewayMessageSchema.parse({
      role: "tool",
      callId: message.tool_call_id,
      tool:
        message.name === undefined
          ? toolNames.get(message.tool_call_id)
          : toPublicToolName(message.name),
      content: message.text.length === 0 ? EMPTY_TOOL_RESULT : message.text,
    });
  }
  throw gatewayContractError();
}

function parseToolCall(input: unknown): z.infer<typeof toolCallSchema> {
  return toolCallSchema.parse(input);
}

function translateTools(tools: readonly BindToolsInput[]) {
  return tools
    .map(parseTool)
    .filter((tool) => !DEEPAGENTS_BUILT_IN_TOOLS.has(tool.name))
    .map((tool) => ({
      ...tool,
      name: toPublicToolName(tool.name),
      inputSchema: publicSchema(tool.name, tool.inputSchema),
    }));
}

function publicSchema(
  tool: string,
  schema: z.infer<typeof openAiToolSchema>["function"]["parameters"],
) {
  return toPublicInputSchema(tool, schema);
}

function parseTool(tool: BindToolsInput) {
  const parsed = openAiToolSchema.parse(convertToOpenAITool(tool));
  return {
    name: parsed.function.name,
    description: parsed.function.description,
    inputSchema: parsed.function.parameters,
  };
}

function generationFor(
  chunk: ModelGatewayStreamChunk,
  state: GatewayStreamState,
): ChatGenerationChunk | null {
  if (chunk.event === "text-delta") {
    return generation(new AIMessageChunk({ content: chunk.delta }), chunk.delta);
  }
  if (chunk.event === "tool-call") {
    const tool = toInternalToolName(chunk.tool);
    return generation(
      new AIMessageChunk({
        content: "",
        tool_call_chunks: [
          {
            id: chunk.callId,
            name: tool,
            args: JSON.stringify(toInternalArguments(tool, chunk.arguments)),
            index: state.nextToolIndex(),
          },
        ],
      }),
      "",
    );
  }
  if (chunk.event === "completed") {
    return new ChatGenerationChunk({
      message: new AIMessageChunk({
        content: "",
        response_metadata: {
          finish_reason: chunk.finishReason,
          usage: {
            input_tokens: chunk.usage.inputTokens,
            output_tokens: chunk.usage.outputTokens,
            total_tokens: chunk.usage.inputTokens + chunk.usage.outputTokens,
          },
        },
      }),
      text: "",
      generationInfo: {
        usage: {
          input_tokens: chunk.usage.inputTokens,
          output_tokens: chunk.usage.outputTokens,
          total_tokens: chunk.usage.inputTokens + chunk.usage.outputTokens,
        },
      },
    });
  }
  if (chunk.event === "failed") {
    throw new ModelStreamError({
      code: chunk.code,
      message: chunk.message,
      retryable: chunk.retryable,
    });
  }
  return null;
}

function generation(message: AIMessageChunk, text: string): ChatGenerationChunk {
  return new ChatGenerationChunk({ message, text });
}

class GatewayStreamState {
  readonly requestId: RequestId;
  private nextSequence = 0;
  // LangChain's v3 compatibility stream reserves content block 0 for string text.
  private toolIndex = 1;
  private started = false;
  private completed = false;
  private produced = false;

  constructor(requestId: RequestId) {
    this.requestId = requestId;
  }

  accept(chunk: ModelGatewayStreamChunk): void {
    if (
      chunk.requestId !== this.requestId ||
      chunk.sequence !== this.nextSequence ||
      this.completed
    ) {
      throw gatewayContractError();
    }
    this.nextSequence += 1;
    if (chunk.event === "started") {
      if (this.started) {
        throw gatewayContractError();
      }
      this.started = true;
      return;
    }
    if (!this.started) {
      throw gatewayContractError();
    }
    if (chunk.event === "text-delta" || chunk.event === "tool-call") {
      this.produced = true;
    }
    if (chunk.event === "completed") {
      if (!this.produced) {
        // Nothing was said or asked: saving that turn would poison every later request.
        throw new ModelStreamError({
          code: "empty-response",
          message: "The model finished without any text or tool call.",
          retryable: true,
        });
      }
      this.completed = true;
    }
  }

  nextToolIndex(): number {
    const current = this.toolIndex;
    this.toolIndex += 1;
    return current;
  }

  assertCompleted(): void {
    if (!this.completed) {
      throw gatewayContractError();
    }
  }
}

function gatewayContractError(): Error {
  return new Error("The Marea gateway returned an unsupported model stream.");
}
