import { symlinkSync } from "node:fs";
import type * as FileSystem from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  byName,
  collectReportFiles,
  contentBytes,
  encodedBytes,
  readTail,
  scanFile,
  type ReportFile,
  type ReportFileSelection,
} from "./report-files.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";

/** Paths the mocked file system refuses, and files that shrink between measuring and reading. */
const blocked = vi.hoisted(() => new Set<string>());
const shrinking = vi.hoisted(() => new Set<string>());
/** Files read one byte per call, as a slow file system may. */
const trickling = vi.hoisted(() => new Set<string>());

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FileSystem>();
  const refuse = (path: string) => {
    if (blocked.has(path)) throw Object.assign(new Error(`EACCES: ${path}`), { code: "EACCES" });
  };
  return {
    ...actual,
    readdir: async (path: string, options: { withFileTypes: true }) => {
      refuse(path);
      return actual.readdir(path, options);
    },
    lstat: async (path: string) => {
      refuse(path);
      return actual.lstat(path);
    },
    open: async (path: string, flags: string) => {
      refuse(path);
      const handle = await actual.open(path, flags);
      if (!shrinking.has(path) && !trickling.has(path)) return handle;
      const grown = shrinking.has(path) ? 3 : 0;
      return {
        stat: async () => ({ size: (await handle.stat()).size + grown }),
        read: (buffer: Buffer, offset: number, length: number, position: number) =>
          handle.read(buffer, offset, trickling.has(path) ? Math.min(length, 1) : length, position),
        close: handle.close.bind(handle),
      };
    },
  };
});

afterEach(() => {
  blocked.clear();
  shrinking.clear();
  trickling.clear();
});

const folder = reportFolders("marea-report-files-");

const select = (
  limits: ReportFileSelection["limits"],
  filter: ReportFileSelection["filter"] = () => "read",
  rank: ReportFileSelection["rank"] = () => 0,
): ReportFileSelection => ({ filter, rank, limits });
const roomy = select({ fileBytes: 1_000, totalBytes: 10_000 });

describe("collectReportFiles", () => {
  it("reads every file in a stable order with forward slashes", async () => {
    const root = folder({ "b.txt": "B", "a/z.log": "Z", "a/c/d.json": "{}", "A.txt": "upper" });
    expect(await collectReportFiles(root, roomy)).toEqual([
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
      select(roomy.limits, (path) => {
        seen.push(path);
        if (path.startsWith("skip")) return "skip";
        return path === "list.json" ? "list" : "read";
      }),
    );
    expect(files).toEqual([
      { path: "keep.txt", bytes: 1, text: "k" },
      { path: "list.json", bytes: 7, omitted: "excluded" },
    ]);
    expect(seen).toEqual(["keep.txt", "list.json", "skip/x.txt"]);
  });

  it("reads lower ranks first, so they keep their content when the budget runs out", async () => {
    const root = folder({ "a.txt": "aaaa", "b.txt": "bbbb", "c.txt": "cccc", "d.txt": "dddd" });
    const rank = (path: string) => ({ "a.txt": 2, "b.txt": 1, "c.txt": 0 })[path] ?? 1;
    expect(
      await collectReportFiles(root, select({ fileBytes: 10, totalBytes: 18 }, undefined, rank)),
    ).toEqual([
      { path: "c.txt", bytes: 4, text: "cccc" },
      { path: "b.txt", bytes: 4, text: "bbbb" },
      { path: "d.txt", bytes: 4, text: "dddd" },
      { path: "a.txt", bytes: 4, omitted: "budget" },
    ]);
  });

  it("keeps the newest whole lines of a file over the per-file limit", async () => {
    const root = folder({
      "exact.log": "1234567890",
      "lines.log": "first\nsecond\nthird",
      "one.log": "12345678901",
    });
    expect(await collectReportFiles(root, select({ fileBytes: 10, totalBytes: 100 }))).toEqual([
      { path: "exact.log", bytes: 10, text: "1234567890" },
      { path: "lines.log", bytes: 18, text: "third", truncated: true },
      { path: "one.log", bytes: 11, text: "", truncated: true },
    ]);
  });

  it("lists binary files without content", async () => {
    const root = folder({ "data.bin": Buffer.from([65, 0, 66]) });
    expect(await collectReportFiles(root, roomy)).toEqual([
      { path: "data.bin", bytes: 3, omitted: "binary" },
    ]);
  });

  it("spends the budget on content as written in JSON", async () => {
    const root = folder({ "1.txt": "aaa", "2.txt": "bb", "3.txt": "c", "4.txt": "" });
    expect(await collectReportFiles(root, select({ fileBytes: 10, totalBytes: 11 }))).toEqual([
      { path: "1.txt", bytes: 3, text: "aaa" },
      { path: "2.txt", bytes: 2, text: "bb" },
      { path: "3.txt", bytes: 1, omitted: "budget" },
      { path: "4.txt", bytes: 0, text: "" },
    ]);
    const escaped = folder({ "q.txt": 'a"b\n' });
    expect(await collectReportFiles(escaped, select({ fileBytes: 10, totalBytes: 7 }))).toEqual([
      { path: "q.txt", bytes: 4, omitted: "budget" },
    ]);
    expect(await collectReportFiles(escaped, select({ fileBytes: 10, totalBytes: 8 }))).toEqual([
      { path: "q.txt", bytes: 4, text: 'a"b\n' },
    ]);
  });

  it("has no files for a missing folder", async () => {
    expect(await collectReportFiles(join(tmpdir(), "marea-missing-folder"), roomy)).toEqual([]);
  });

  it("never follows links", async () => {
    const root = folder({ "real.txt": "r" });
    const outside = folder({ "private.txt": "p" });
    symlinkSync(join(outside, "private.txt"), join(root, "link.txt"));
    symlinkSync(outside, join(root, "linked-folder"));
    expect(await collectReportFiles(root, roomy)).toEqual([
      { path: "real.txt", bytes: 1, text: "r" },
    ]);
  });

  it("reports folders and files it cannot read, and lists sizes it can see", async () => {
    const root = folder({ "closed/x.txt": "x", "locked.txt": "l", "listed.json": "{}" });
    blocked.add(join(root, "closed"));
    blocked.add(join(root, "locked.txt"));
    expect(
      await collectReportFiles(
        root,
        select(roomy.limits, (path) => (path === "listed.json" ? "list" : "read")),
      ),
    ).toEqual([
      { path: "closed", bytes: 0, omitted: "unreadable" },
      { path: "listed.json", bytes: 2, omitted: "excluded" },
      { path: "locked.txt", bytes: 0, omitted: "unreadable" },
    ]);
  });

  it("skips an unreadable folder when the filter skips it", async () => {
    const root = folder({ "closed/x.txt": "x" });
    blocked.add(join(root, "closed"));
    expect(
      await collectReportFiles(
        root,
        select(roomy.limits, () => "skip"),
      ),
    ).toEqual([]);
  });

  it("marks a listed file whose size cannot be read as unreadable", async () => {
    const root = folder({ "dir/listed.json": "{}" });
    blocked.add(join(root, "dir", "listed.json"));
    expect(
      await collectReportFiles(
        root,
        select(roomy.limits, () => "list"),
      ),
    ).toEqual([{ path: "dir/listed.json", bytes: 0, omitted: "unreadable" }]);
  });
});

describe("scanFile", () => {
  const parts = async (content: string, sizes?: Parameters<typeof scanFile>[3], slow = false) => {
    const root = folder({ "f.txt": content });
    if (slow) trickling.add(join(root, "f.txt"));
    const seen: string[] = [];
    await scanFile(
      join(root, "f.txt"),
      Buffer.byteLength(content),
      (text) => {
        seen.push(text);
      },
      sizes,
    );
    return seen;
  };

  it("reads a small file in one piece", async () => {
    expect(await parts("abcdef")).toEqual(["abcdef"]);
    expect(await parts("")).toEqual([""]);
    expect(await parts("abcd", { wholeBytes: 4, chunkBytes: 2, overlapBytes: 1 })).toEqual([
      "abcd",
    ]);
  });

  it("reads a larger file in overlapping parts, to the end", async () => {
    const sizes = { wholeBytes: 4, chunkBytes: 4, overlapBytes: 2 };
    expect(await parts("abcdefghij", sizes)).toEqual(["abcd", "cdef", "efgh", "ghij"]);
    expect(await parts("abcdefghi", sizes)).toEqual(["abcd", "cdef", "efgh", "ghi"]);
    expect(await parts("abcdefghi", sizes, true)).toEqual(["abcd", "cdef", "efgh", "ghi"]);
  });

  it("fails when the file cannot be opened, changed size or ended early", async () => {
    const root = folder({ "f.txt": "abc" });
    const path = join(root, "f.txt");
    await expect(scanFile(path, 4, vi.fn())).rejects.toThrow("changed");
    shrinking.add(path);
    await expect(scanFile(path, 6, vi.fn())).rejects.toThrow("ended");
    blocked.add(path);
    await expect(scanFile(path, 3, vi.fn())).rejects.toThrow("EACCES");
  });
});

describe("readTail", () => {
  it("reads until every byte is in, however the reads are split", async () => {
    const root = folder({ "log.txt": "abcdef" });
    trickling.add(join(root, "log.txt"));
    const tail = await readTail(join(root, "log.txt"), 4);
    expect(tail).toEqual({ bytes: 6, content: Buffer.from("cdef"), truncated: true });
  });

  it("treats a file that ends while it is read as unreadable", async () => {
    const root = folder({ "log.txt": "abc" });
    shrinking.add(join(root, "log.txt"));
    await expect(readTail(join(root, "log.txt"), 100)).rejects.toThrow("ended");
    expect(await collectReportFiles(root, roomy)).toEqual([
      { path: "log.txt", bytes: 0, omitted: "unreadable" },
    ]);
  });
});

describe("contentBytes", () => {
  it("counts file content as written in JSON, and nothing else", () => {
    const files: ReportFile[] = [
      { path: "a", bytes: 9, text: "ñ" },
      { path: "b", bytes: 9, omitted: "binary" },
      { path: "c", bytes: 9, text: 'a"' },
    ];
    expect(contentBytes(files)).toBe(9);
    expect(contentBytes([])).toBe(0);
    expect(encodedBytes("\n")).toBe(4);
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
