import { describe, expect, it } from "vitest";
import * as z from "zod";

import {
  parameterSchema,
  toInternalArguments,
  toPublicInputSchema,
} from "./tool-parameters.boundary.js";

const OFFSET =
  'Optional. Where to continue reading: the nextOffset of a previous result, as text such as "2000".';
const PROJECT_FILE = "Project file path such as /src/main.py; / is the project root.";
const BASE_DIRECTORY =
  "Optional. Project directory to search from; defaults to / (the project root).";

function described(tool: string) {
  return z.toJSONSchema(parameterSchema(tool));
}

const PROGRAM = "Identifier of the running program, from the result of execute.";

describe("tool parameter schemas", () => {
  it("asks for the directory to list and an optional offset", () => {
    expect(described("marea_list_project")).toMatchObject({
      properties: {
        path: {
          type: "string",
          description: "Project directory path; use / for the project root.",
        },
        offset: { type: "string" },
      },
      required: ["path"],
    });
  });

  it("asks for the command line to run", () => {
    expect(described("marea_execute")).toMatchObject({
      properties: {
        command: { type: "string", description: "The command line to run in the project root." },
      },
      required: ["command"],
    });
  });

  // The model only knows how to call a tool from these names, descriptions and requirements.
  it.each<[string, Record<string, string>, string[]]>([
    ["marea_read_project", { file_path: PROJECT_FILE, offset: OFFSET }, ["file_path"]],
    [
      "marea_list_project",
      { path: "Project directory path; use / for the project root.", offset: OFFSET },
      ["path"],
    ],
    [
      "marea_read_skill",
      {
        skillId: "Skill identifier from the run manifest.",
        path: "File inside the skill: SKILL.md or a resource file it names.",
        offset: OFFSET,
      },
      ["skillId", "path"],
    ],
    [
      "marea_glob_project",
      {
        pattern: "Glob pattern for file paths, such as **/*.py or src/*.ts.",
        path: BASE_DIRECTORY,
      },
      ["pattern"],
    ],
    [
      "marea_search_project",
      {
        pattern: "Literal text to find in project files (not a regular expression).",
        path: BASE_DIRECTORY,
      },
      ["pattern"],
    ],
    [
      "marea_write_file",
      { file_path: PROJECT_FILE, content: "Complete new text of the file." },
      ["file_path", "content"],
    ],
    [
      "marea_edit_file",
      {
        file_path: PROJECT_FILE,
        old_string: "Exact text to replace; it must appear once.",
        new_string: "Replacement text.",
      },
      ["file_path", "old_string", "new_string"],
    ],
    ["marea_delete", { file_path: PROJECT_FILE }, ["file_path"]],
    [
      "marea_execute",
      {
        command: "The command line to run in the project root.",
        background:
          'Optional. "true" for a program that does not finish on its own, such as a web server.',
      },
      ["command"],
    ],
    [
      "marea_read_command",
      {
        program: PROGRAM,
        wait_seconds: 'Optional. Seconds to wait for the program to finish, as text such as "30".',
      },
      ["program"],
    ],
    ["marea_stop_command", { program: PROGRAM }, ["program"]],
  ])("shows the model every parameter of %s", (tool, descriptions, required) => {
    const schema = toPublicInputSchema(tool, described(tool));
    expect(schema.properties).toEqual(
      Object.fromEntries(
        Object.entries(descriptions).map(([name, description]) => [
          name,
          { type: "string", description },
        ]),
      ),
    );
    expect(schema.required).toEqual(required);
  });

  it.each([
    ["marea_read_project", "file_path", "path"],
    ["marea_glob_project", "pattern", "query"],
    ["marea_search_project", "pattern", "query"],
  ])("gives %s its %s argument as %s", (tool, publicName, key) => {
    expect(toInternalArguments(tool, { [publicName]: "value" })).toEqual({ [key]: "value" });
  });

  it("keeps a free text record for a tool Marea does not describe", () => {
    expect(parameterSchema("other_tool").parse({ any: "text" })).toEqual({ any: "text" });
  });
});
