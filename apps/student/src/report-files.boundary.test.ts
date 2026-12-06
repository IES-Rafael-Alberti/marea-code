import { chmodSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  byName,
  collectReportFiles,
  contentBytes,
  type ReportFile,
} from "./report-files.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";

const folder = reportFolders("marea-report-files-");

const readAll = () => "read" as const;
const roomy = { fileBytes: 1_000, totalBytes: 10_000 };

describe("collectReportFiles", () => {
  it("reads every file in a stable order with forward slashes", async () => {
    const root = folder({ "b.txt": "B", "a/z.log": "Z", "a/c/d.json": "{}", "A.txt": "upper" });
    expect(await collectReportFiles(root, readAll, roomy)).toEqual([
      { path: "A.txt", bytes: 5, text: "upper" },
      { path: "a/c/d.json", bytes: 2, text: "{}" },
      { path: "a/z.log", bytes: 1, text: "Z" },
      { path: "b.txt", bytes: 1, text: "B" },
    ]);
  });

  it("skips, lists or reads each path as the filter says", async () => {
    const root = folder({ "keep.txt": "k", "list.json": "secret!", "skip/x.txt": "x" });
    const seen: string[] = [];
    const files = await collectReportFiles(
      root,
      (path) => {
        seen.push(path);
        if (path.startsWith("skip")) return "skip";
        return path === "list.json" ? "list" : "read";
      },
      roomy,
    );
    expect(files).toEqual([
      { path: "keep.txt", bytes: 1, text: "k" },
      { path: "list.json", bytes: 7, omitted: "excluded" },
    ]);
    expect(seen).toEqual(["keep.txt", "list.json", "skip/x.txt"]);
  });

  it("keeps the newest part of a file over the per-file limit", async () => {
    const root = folder({ "exact.log": "12345", "long.log": "123456" });
    expect(await collectReportFiles(root, readAll, { fileBytes: 5, totalBytes: 100 })).toEqual([
      { path: "exact.log", bytes: 5, text: "12345" },
      { path: "long.log", bytes: 6, text: "23456", truncated: true },
    ]);
  });

  it("lists binary files without content", async () => {
    const root = folder({ "data.bin": Buffer.from([65, 0, 66]) });
    expect(await collectReportFiles(root, readAll, roomy)).toEqual([
      { path: "data.bin", bytes: 3, omitted: "binary" },
    ]);
  });

  it("stops adding content once the total budget is spent", async () => {
    const root = folder({ "1.txt": "aaa", "2.txt": "bb", "3.txt": "c", "4.txt": "" });
    expect(await collectReportFiles(root, readAll, { fileBytes: 10, totalBytes: 5 })).toEqual([
      { path: "1.txt", bytes: 3, text: "aaa" },
      { path: "2.txt", bytes: 2, text: "bb" },
      { path: "3.txt", bytes: 1, omitted: "budget" },
      { path: "4.txt", bytes: 0, text: "" },
    ]);
  });

  it("has no files for a missing folder", async () => {
    expect(
      await collectReportFiles(join(tmpdir(), "marea-missing-folder"), readAll, roomy),
    ).toEqual([]);
  });

  it("never follows links", async () => {
    const root = folder({ "real.txt": "r" });
    const outside = folder({ "private.txt": "p" });
    symlinkSync(join(outside, "private.txt"), join(root, "link.txt"));
    symlinkSync(outside, join(root, "linked-folder"));
    expect(await collectReportFiles(root, readAll, roomy)).toEqual([
      { path: "real.txt", bytes: 1, text: "r" },
    ]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "reports folders and files it cannot read, and lists sizes it can see",
    async () => {
      const root = folder({ "closed/x.txt": "x", "locked.txt": "l", "listed.json": "{}" });
      chmodSync(join(root, "closed"), 0o000);
      chmodSync(join(root, "locked.txt"), 0o000);
      try {
        expect(
          await collectReportFiles(
            root,
            (path) => (path === "listed.json" ? "list" : "read"),
            roomy,
          ),
        ).toEqual([
          { path: "closed", bytes: 0, omitted: "unreadable" },
          { path: "listed.json", bytes: 2, omitted: "excluded" },
          { path: "locked.txt", bytes: 0, omitted: "unreadable" },
        ]);
      } finally {
        chmodSync(join(root, "closed"), 0o700);
        chmodSync(join(root, "locked.txt"), 0o600);
      }
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "skips an unreadable folder when the filter skips it",
    async () => {
      const root = folder({ "closed/x.txt": "x" });
      chmodSync(join(root, "closed"), 0o000);
      try {
        expect(await collectReportFiles(root, () => "skip", roomy)).toEqual([]);
      } finally {
        chmodSync(join(root, "closed"), 0o700);
      }
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "marks a listed file whose folder hides its size as unreadable",
    async () => {
      const root = folder({ "dir/listed.json": "{}" });
      // Listing works, looking inside does not: the entry is found but cannot be measured.
      chmodSync(join(root, "dir"), 0o444);
      try {
        expect(await collectReportFiles(root, () => "list", roomy)).toEqual([
          { path: "dir/listed.json", bytes: 0, omitted: "unreadable" },
        ]);
      } finally {
        chmodSync(join(root, "dir"), 0o700);
      }
    },
  );
});

describe("contentBytes", () => {
  it("counts the encoded bytes of file content only", () => {
    const files: ReportFile[] = [
      { path: "a", bytes: 9, text: "ñ" },
      { path: "b", bytes: 9, omitted: "binary" },
      { path: "c", bytes: 9, text: "ab" },
    ];
    expect(contentBytes(files)).toBe(4);
    expect(contentBytes([])).toBe(0);
  });
});

describe("byName", () => {
  it("orders by code point, capitals first", () => {
    expect(byName({ name: "a" }, { name: "b" })).toBe(-1);
    expect(byName({ name: "b" }, { name: "a" })).toBe(1);
    expect(byName({ name: "B" }, { name: "a" })).toBe(-1);
    expect(byName({ name: "a" }, { name: "a" })).toBe(1);
  });
});
