import { describe, expect, it } from "vitest";

import { installationFilter, stateFilter } from "./problem-report.boundary.js";

describe("filters", () => {
  it.each([
    ["preview.json", "read"],
    ["notes.txt", "read"],
    ["programs/active.json", "read"],
    ["programs/active.txt", "read"],
    ["programs/student-1.0.0/manifest.json", "read"],
    ["bin/marea", "read"],
    ["bin/marea-report.cmd", "read"],
    ["programs/student-1.0.0/marea", "skip"],
    ["programs/student-1.0.0/sub/manifest.json", "skip"],
    ["programs/other.json", "skip"],
    ["student-state/settings.json", "skip"],
    ["bin/nested/x", "skip"],
    ["preview.jsonl", "skip"],
    ["xpreview.json/y", "skip"],
  ])("the installation reads %s: %s", (path, decision) => {
    expect(installationFilter(path)).toBe(decision);
  });

  it.each([
    ["reports", "skip"],
    ["reports/marea-report-1.json", "skip"],
    ["reportsx/file", "read"],
    ["student/abc/credential.json", "list"],
    ["credential.json", "list"],
    ["student/abc/credential.json.bak", "read"],
    ["student/abc/session.json", "read"],
    ["client-log.jsonl", "read"],
  ])("the state reads %s: %s", (path, decision) => {
    expect(stateFilter(path)).toBe(decision);
  });
});
