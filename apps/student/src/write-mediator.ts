import { translate } from "@marea/i18n";
import type { ApprovalTool } from "@marea/deepagents-adapter";

import { parseWriteRequest, StudentAgentBridgeError } from "./bridge-parsing.js";
import type { WorkspaceWrite } from "./contracts.js";
import { writeRequestProblem, type WriteRequest } from "./write-request.js";

export const INTERNAL_WRITE_TOOL_NAME = "marea_write_file";

interface AuthorizedWrite extends WriteRequest {
  readonly result: WorkspaceWrite;
}
/** The write tool the model calls; it only applies writes the student approved. */
export class ApprovalToolMediator implements ApprovalTool {
  readonly name = INTERNAL_WRITE_TOOL_NAME;
  readonly approvalSummary = translate("student.approval.summary.write");
  readonly description =
    "Write approved text content to a file in the student workspace. Arguments: file_path, content. Use a project-relative path such as main.py or src/main.py; /main.py also refers to the project root. Parent traversal is not allowed.";
  /** Every approved write of one turn; a batch may approve several. */
  // Stryker disable next-line ArrayDeclaration: an entry that is not a write never matches one.
  private authorized: AuthorizedWrite[] = [];

  authorize(request: WriteRequest, result: WorkspaceWrite): void {
    this.authorized.push({ content: request.content, path: request.path, result });
  }

  clearAuthorization(): void {
    // Stryker disable next-line ArrayDeclaration: see the field.
    this.authorized = [];
  }

  validate(arguments_: Readonly<Record<string, string>>): string | null {
    return writeRequestProblem(arguments_);
  }

  // The upstream tool contract is asynchronous even though this mediator performs no I/O.
  // eslint-disable-next-line @typescript-eslint/require-await
  async execute(arguments_: Readonly<Record<string, string>>): Promise<string> {
    const request = parseWriteRequest(arguments_);
    const index = this.authorized.findIndex(
      (write) => write.path === request.path && write.content === request.content,
    );
    const authorized = this.authorized[index];
    if (authorized === undefined) {
      // Stryker disable next-line ArrayDeclaration: see the field.
      this.authorized = [];
      throw new StudentAgentBridgeError(
        "DeepAgents attempted a workspace write that was not approved.",
      );
    }
    this.authorized.splice(index, 1);
    return JSON.stringify(authorized.result);
  }
}
