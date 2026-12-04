import { createMiddleware, tool } from "langchain";
import * as z from "zod";

import { parameterSchema } from "./tool-parameters.boundary.js";

import { AgentAdapterError, ReadOnlyToolInputError, type ReadOnlyTool } from "./contracts.js";
import { observeExecution, type ToolLifecycleEvent } from "./tool-events.boundary.js";
import { boundToolResult } from "./tool-output.js";

const ToolNameSchema = z.enum([
  "marea_read_project",
  "marea_list_project",
  "marea_read_skill",
  "marea_search_project",
  "marea_glob_project",
  "marea_read_command",
  "marea_stop_command",
]);

/** Built-in filesystem access stays denied; only host-supplied readers are admitted. */
export function createReadOnlyTools(
  tools: readonly ReadOnlyTool[],
  approvalName: string,
  report: (event: ToolLifecycleEvent) => void,
) {
  const names = new Set<string>([approvalName]);
  return tools.map((reader) => {
    const name = ToolNameSchema.parse(reader.name);
    if (names.has(name)) {
      throw new AgentAdapterError(
        "invalid-runtime-dependency",
        "Runtime tool names must be unique.",
      );
    }
    names.add(name);
    const observed = observeExecution(
      name,
      (input) => reader.execute(Object.freeze({ ...input })),
      report,
    );
    return tool(
      async (input) => {
        try {
          return boundToolResult(await observed(input));
        } catch (error) {
          if (error instanceof ReadOnlyToolInputError)
            return boundToolResult(`Error: ${error.message}`);
          // Invalid arguments are the model's to correct, never a reason to lose the turn.
          if (error instanceof z.ZodError)
            return `Error: invalid arguments (${error.issues.map((issue) => issue.message).join("; ")}).`;
          throw error;
        }
      },
      {
        name,
        description: reader.description,
        schema: parameterSchema(name),
      },
    );
  });
}

/** Tutor startup offers the model only the read tools; nothing else is bound to that call. */
export function createReadOnlyStartupMiddleware(readers: readonly ReadOnlyTool[]) {
  return createMiddleware({
    name: "MareaReadOnlyStartup",
    wrapModelCall: (request, handler) =>
      handler({
        ...request,
        tools: request.tools.filter((candidate) =>
          readers.some((reader) => reader.name === candidate.name),
        ),
      }),
  });
}
