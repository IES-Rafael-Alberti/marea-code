import { createTranslator } from "@marea/i18n";
import { expect, it } from "vitest";

import { describeApproval } from "./approval-description.js";

it.each([
  ["es", undefined, "write-project-file", "Escribir un fichero del proyecto"],
  ["es", "edit_file", "edit-project-file", "Modificar un fichero del proyecto"],
  ["es", "delete", "delete-project-file", "Borrar un fichero del proyecto"],
  ["en", undefined, "write-project-file", "Write a project file"],
  ["en", "edit_file", "edit-project-file", "Change a project file"],
  ["en", "delete", "delete-project-file", "Delete a project file"],
  ["eu", undefined, "write-project-file", "Proiektuko fitxategi bat idatzi"],
  ["eu", "edit_file", "edit-project-file", "Proiektuko fitxategi bat aldatu"],
  ["eu", "delete", "delete-project-file", "Proiektuko fitxategi bat ezabatu"],
] as const)("words an approval in %s for %s", (locale, toolName, summary, expected) => {
  const prompt = { summary, ...(toolName === undefined ? {} : { toolName }) };
  expect(describeApproval(prompt, createTranslator(locale))).toBe(expected);
});

it.each(["python main.py", "delete-project-file"])(
  "shows the command %s exactly as it will run",
  (command) => {
    const prompt = { summary: command, toolName: "execute" };
    expect(describeApproval(prompt, createTranslator("en"))).toBe(command);
  },
);

it("shows a summary stored by an older client exactly as stored", () => {
  const summary = "Tool execution requires approval\n\nTool: marea_write_file";
  expect(describeApproval({ summary }, createTranslator("eu"))).toBe(summary);
});
