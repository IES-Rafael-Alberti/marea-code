import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readActivePointer, writeActivePointer } from "./active-pointer.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("replaces the plain-text pointer atomically, privately, and removes it on deactivation", () => {
  const programs = mkdtempSync(join(tmpdir(), "marea-pointer-"));
  roots.push(programs);
  expect(readActivePointer(programs)).toBeUndefined();
  writeActivePointer(programs, "student-0.1.0-preview.1");
  writeActivePointer(programs, "student-0.1.0-preview.2");
  expect(readActivePointer(programs)).toBe("student-0.1.0-preview.2\r\n");
  expect(readdirSync(programs)).toEqual(["active.txt"]);
  expect(statSync(join(programs, "active.txt")).mode & 0o777).toBe(0o600);
  writeActivePointer(programs, null);
  writeActivePointer(programs, null);
  expect(readdirSync(programs)).toEqual([]);
});
