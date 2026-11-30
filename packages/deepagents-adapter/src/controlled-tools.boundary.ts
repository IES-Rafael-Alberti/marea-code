import { boundApprovalSummary } from "@marea/protocol";
import { tool, type WhenPredicate } from "langchain";

import { parameterSchema } from "./tool-parameters.boundary.js";
import { AgentAdapterError, type ApprovalTool } from "./contracts.js";
import { observeExecution, type ToolLifecycleEvent } from "./tool-events.boundary.js";
import { QUESTION_TOOL_NAME } from "./questions.boundary.js";
import { boundToolResult } from "./tool-output.js";

export function createControlledTools(
  effects: readonly ApprovalTool[],
  report: (event: ToolLifecycleEvent) => void,
  blocked?: WhenPredicate,
) {
  const names = new Set([QUESTION_TOOL_NAME]);
  const tools = effects.map((effect) => {
    if (names.has(effect.name))
      throw new AgentAdapterError(
        "invalid-runtime-dependency",
        "Runtime tool names must be unique.",
      );
    names.add(effect.name);
    const execute = (input: Readonly<Record<string, string>>) =>
      effect.execute(Object.freeze({ ...input }));
    const run =
      effect.lifecycle === "external" ? execute : observeExecution(effect.name, execute, report);
    return tool(
      async (input: Readonly<Record<string, string>>) => boundToolResult(await run(input)),
      {
        name: effect.name,
        description: effect.description,
        schema: parameterSchema(effect.name),
      },
    );
  });
  return {
    tools,
    interrupts: Object.fromEntries(
      effects.map((effect) => [
        effect.name,
        {
          allowedDecisions: ["approve", "edit", "reject"] as ("approve" | "edit" | "reject")[],
          description: boundApprovalSummary(effect.approvalSummary ?? effect.name),
          ...(blocked === undefined
            ? {}
            : { when: async (request: Parameters<WhenPredicate>[0]) => !(await blocked(request)) }),
        },
      ]),
    ),
  };
}
