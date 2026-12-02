import { createTranslator } from "@marea/i18n";
import { expect, it } from "vitest";

import { describeApproval } from "./approval-description.js";

const STORED = "Escribir un fichero del proyecto";

it.each([
  ["es", undefined, "Escribir un fichero del proyecto"],
  ["es", "edit_file", "Modificar un fichero del proyecto"],
  ["en", undefined, "Write a project file"],
  ["en", "edit_file", "Change a project file"],
  ["en", "delete", "Delete a project file"],
  ["eu", undefined, "Proiektuko fitxategi bat idatzi"],
  ["eu", "edit_file", "Proiektuko fitxategi bat aldatu"],
  ["eu", "delete", "Proiektuko fitxategi bat ezabatu"],
] as const)("words an approval in %s for %s", (locale, toolName, expected) => {
  const prompt = { summary: STORED, ...(toolName === undefined ? {} : { toolName }) };
  expect(describeApproval(prompt, createTranslator(locale))).toBe(expected);
});

it("shows a command exactly as it will run", () => {
  const prompt = { summary: "python main.py", toolName: "execute" };
  expect(describeApproval(prompt, createTranslator("en"))).toBe("python main.py");
});
