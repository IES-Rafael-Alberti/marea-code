import { symlinkSync } from "node:fs";
import type * as FileSystem from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  byName,
  collectReportFiles,
  contentBytes,
  encodedBytes,
  LEAD_IN_BYTES,
  readTail,
  SCAN_SIZES,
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
/** How many more times a file opens before it is refused. */
const opensLeft = vi.hoisted(() => new Map<string, number>());
/** Folders that cannot be listed, though their own details can be read. */
const unlistable = vi.hoisted(() => new Set<string>());
/** Files still open, and whether folders list their entries in reverse. */
const handles = vi.hoisted(() => ({ open: 0, reversed: false }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FileSystem>();
  const refuse = (path: string) => {
    if (blocked.has(path)) throw Object.assign(new Error(`EACCES: ${path}`), { code: "EACCES" });
  };
  return {
    ...actual,
    readdir: async (path: string, options: { withFileTypes: true }) => {
      refuse(path);
      if (unlistable.has(path))
        throw Object.assign(new Error(`EACCES: ${path}`), { code: "EACCES" });
      const entries = await actual.readdir(path, options);
      return handles.reversed ? entries.toReversed() : entries;
    },
    lstat: async (path: string) => {
      refuse(path);
      return actual.lstat(path);
    },
    open: async (path: string, flags: string) => {
      refuse(path);
      const left = opensLeft.get(path);
      if (left === 0) throw Object.assign(new Error(`EACCES: ${path}`), { code: "EACCES" });
      if (left !== undefined) opensLeft.set(path, left - 1);
      const handle = await actual.open(path, flags);
      handles.open += 1;
      const grown = shrinking.has(path) ? 3 : 0;
      return {
        stat: async () => ({ size: (await handle.stat()).size + grown }),
        read: (buffer: Buffer, offset: number, length: number, position: number) =>
          handle.read(buffer, offset, trickling.has(path) ? Math.min(length, 1) : length, position),
        close: async () => {
          handles.open -= 1;
          await handle.close();
        },
      };
    },
  };
});

beforeEach(() => {
  handles.open = 0;
  handles.reversed = false;
});

afterEach(() => {
  blocked.clear();
  shrinking.clear();
  trickling.clear();
  opensLeft.clear();
  unlistable.clear();
  // Every file opened is closed again, whether it was read or not.
  expect(handles.open).toBe(0);
});

const folder = reportFolders("marea-report-files-");

const select = (
  limits: ReportFileSelection["limits"],
  filter: ReportFileSelection["filter"] = () => "read",
  rank: ReportFileSelection["rank"] = () => 0,
): ReportFileSelection => ({ filter, rank, limits });

/** A selection that records every text shown to learn from. */
function learning(limits: ReportFileSelection["limits"], filter?: ReportFileSelection["filter"]) {
  const seen: string[] = [];
  const selection: ReportFileSelection = {
    ...select(limits, filter),
    learn: (text) => {
      seen.push(text);
      return true;
    },
  };
  return { seen, selection };
}
const roomy = select({ fileBytes: 1_000, totalBytes: 10_000 });

describe("collectReportFiles", () => {
  it("reads every file in a stable order with forward slashes", async () => {
    const root = folder({ "b.txt": "B", "a/z.log": "Z", "a/c/d.json": "{}", "A.txt": "upper" });
    handles.reversed = true;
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

  it("keeps the newest part of a large file after a lead-in that starts on a whole line", async () => {
    const root = folder({
      "exact.log": "1234567890",
      "lines.log": "first\nsecond\nthird",
      "one.log": "12345678901",
    });
    const files = await collectReportFiles(root, select({ fileBytes: 10, totalBytes: 100 }));
    expect(files).toEqual([
      { path: "exact.log", bytes: 10, text: "1234567890" },
      { path: "lines.log", bytes: 18, text: "first\nsecond\nthird", truncated: true, leadIn: 6 },
      { path: "one.log", bytes: 11, text: "12345678901", truncated: true, leadIn: 1 },
    ]);
    expect(contentBytes(files)).toBe(12 + 15 + 12);
  });

  it("never cuts the lead-in inside a character", async () => {
    const root = folder({ "a.log": "ab😀cdef" });
    const files = await collectReportFiles(root, select({ fileBytes: 7, totalBytes: 100 }));
    expect(files).toEqual([
      { path: "a.log", bytes: 10, text: "ab😀cdef", truncated: true, leadIn: 4 },
    ]);
    expect(contentBytes(files)).toBe(6);
  });

  it("reads at most the lead-in before the tail", async () => {
    const root = folder({ "big.log": `${"x".repeat(LEAD_IN_BYTES + 5)}\nend` });
    const [file] = await collectReportFiles(root, select({ fileBytes: 4, totalBytes: 100 }));
    expect(file?.text).toBe(`${"x".repeat(LEAD_IN_BYTES)}\nend`);
    expect(file?.leadIn).toBe(LEAD_IN_BYTES);
  });

  it("shows whatever learns secrets every byte of every file, read or listed", async () => {
    const root = folder({
      "a.log": "first\nsecond\nthird",
      "b.bin": Buffer.from([65, 0, 66]),
      "c.json": "listed",
      "d.txt": "over budget",
    });
    const { seen, selection } = learning({ fileBytes: 10, totalBytes: 20 }, (path) =>
      path === "c.json" ? "list" : "read",
    );
    expect(await collectReportFiles(root, selection)).toEqual([
      { path: "a.log", bytes: 18, text: "first\nsecond\nthird", truncated: true, leadIn: 6 },
      { path: "b.bin", bytes: 3, omitted: "binary" },
      { path: "c.json", bytes: 6, omitted: "excluded" },
      { path: "d.txt", bytes: 11, omitted: "budget" },
    ]);
    expect(seen).toEqual([
      "first\nsecond\nthird",
      "first\nsecond\nthird",
      "A\u0000B",
      "listed",
      "over budget",
      "over budget",
    ]);
  });

  it("stops reading a file once nothing more can be learned", async () => {
    const root = folder({ "a.log": "first\nsecond\nthird", "b.json": "listed" });
    const learn = vi.fn().mockReturnValue(false);
    await collectReportFiles(root, {
      ...select({ fileBytes: 10, totalBytes: 100 }, (path) =>
        path === "b.json" ? "list" : "read",
      ),
      learn,
    });
    expect(learn.mock.calls).toEqual([
      ["first\nsecond\nthird", true],
      ["listed", true],
    ]);
  });

  it("marks every file it could not learn from whole", async () => {
    const root = folder({
      "closed/x.txt": "x",
      "locked.txt": "l",
      "listed.json": "{}",
      "long.log": "first\nsecond\nthird",
      "gone.json": "{}",
    });
    blocked.add(join(root, "closed"));
    blocked.add(join(root, "locked.txt"));
    opensLeft.set(join(root, "listed.json"), 0);
    opensLeft.set(join(root, "long.log"), 1);
    blocked.add(join(root, "gone.json"));
    const { selection } = learning({ fileBytes: 10, totalBytes: 100 }, (path) =>
      path.endsWith(".json") ? "list" : "read",
    );
    expect(await collectReportFiles(root, selection)).toEqual([
      { path: "closed", bytes: 0, omitted: "unreadable", unlearned: true },
      { path: "gone.json", bytes: 0, omitted: "unreadable", unlearned: true },
      { path: "listed.json", bytes: 2, omitted: "excluded", unlearned: true },
      { path: "locked.txt", bytes: 0, omitted: "unreadable", unlearned: true },
      {
        path: "long.log",
        bytes: 18,
        text: "first\nsecond\nthird",
        truncated: true,
        leadIn: 6,
        unlearned: true,
      },
    ]);
  });

  it("marks a file unlearned when learning from it fails", async () => {
    const root = folder({ "a.log": "text" });
    const files = await collectReportFiles(root, {
      ...select({ fileBytes: 10, totalBytes: 100 }),
      learn: () => {
        throw new Error("The end of the file is too long to search.");
      },
    });
    expect(files).toEqual([{ path: "a.log", bytes: 4, text: "text", unlearned: true }]);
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

  it("reports a folder it cannot list as unreadable, even where its files would be listed", async () => {
    const root = folder({ "closed/x.txt": "x" });
    unlistable.add(join(root, "closed"));
    expect(
      await collectReportFiles(
        root,
        select(roomy.limits, () => "list"),
      ),
    ).toEqual([{ path: "closed", bytes: 0, omitted: "unreadable" }]);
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
  const PARTS = { wholeBytes: 4, chunkBytes: 4, overlapBytes: 2 };
  const parts = async (content: string, sizes?: Parameters<typeof scanFile>[3], slow = false) => {
    const root = folder({ "f.txt": content });
    if (slow) trickling.add(join(root, "f.txt"));
    // The part that ends where the file does is marked with a "$".
    const seen: string[] = [];
    await scanFile(
      join(root, "f.txt"),
      Buffer.byteLength(content),
      (text, atEnd) => seen.push(atEnd ? `${text}$` : text) > 0,
      sizes,
    );
    return seen;
  };

  it("reads files of up to 20 MiB whole, and the last line of larger ones up to 1 MiB", () => {
    expect(SCAN_SIZES).toEqual({
      wholeBytes: 20 * 1_048_576,
      chunkBytes: 4 * 1_048_576,
      overlapBytes: 65_536,
      lineBytes: 1_048_576,
    });
  });

  it("reads a small file in one piece", async () => {
    expect(await parts("abcdef")).toEqual(["abcdef$"]);
    expect(await parts("")).toEqual(["$"]);
    const sizes = { wholeBytes: 4, chunkBytes: 2, overlapBytes: 1, lineBytes: 1 };
    expect(await parts("abcd", sizes)).toEqual(["abcd$"]);
  });

  it("reads a larger file in overlapping parts, then its last line again", async () => {
    const sizes = { ...PARTS, lineBytes: 10 };
    const chunks = ["abcd", "cdef", "efgh", "ghij"];
    expect(await parts("abcdefghij", sizes)).toEqual([...chunks, "abcdefghij$"]);
    const shorter = ["abcd", "cdef", "efgh", "ghi", "abcdefghi$"];
    expect(await parts("abcdefghi", sizes)).toEqual(shorter);
    expect(await parts("abcdefghi", sizes, true)).toEqual(shorter);
    // The last line comes after as much of what precedes it as the parts repeat.
    const broken = await parts("ab\ncdefghi", { ...sizes, lineBytes: 7 });
    expect(broken).toEqual(["ab\nc", "\ncde", "defg", "fghi", "b\ncdefghi$"]);
  });

  it("fails on a last line too long to read again", async () => {
    const sizes = { ...PARTS, lineBytes: 9 };
    await expect(parts("abcdefghij", sizes)).rejects.toThrow("too long");
    // Only the last line counts.
    const read = await parts("abcdefghi\nk", sizes);
    expect(read).toEqual(["abcd", "cdef", "efgh", "ghi\n", "i\nk", "i\nk$"]);
  });

  it("tells where what is read next starts, at a whole character", async () => {
    const root = folder({ "f.txt": "aébcdef\nij" });
    const visit = vi.fn().mockReturnValue(true);
    await scanFile(join(root, "f.txt"), 0, visit, { ...PARTS, lineBytes: 3 });
    // The next part, and then the last line, read again from a part's repeat before it.
    expect(visit.mock.calls).toEqual([
      ["aéb", false, 2],
      ["�bcd", false, 2],
      ["cdef", false, 2],
      ["ef\ni", false, 1],
      ["\nij", false, 0],
      ["f\nij", true],
    ]);
  });

  it("stops when nothing more can be learned", async () => {
    const root = folder({ "f.txt": "abcdefghij" });
    const visit = vi.fn().mockReturnValue(false);
    await scanFile(join(root, "f.txt"), 0, visit, { ...PARTS, lineBytes: 10 });
    expect(visit.mock.calls).toEqual([["abcd", false, 0]]);
  });

  it("reads all of a file that grew, and fails when it shrank, cannot open or ends early", async () => {
    const root = folder({ "f.txt": "abc" });
    const path = join(root, "f.txt");
    const visit = vi.fn().mockReturnValue(true);
    await scanFile(path, 2, visit);
    expect(visit.mock.calls).toEqual([["abc", true]]);
    await expect(scanFile(path, 4, visit)).rejects.toThrow("shrank");
    shrinking.add(path);
    await expect(scanFile(path, 6, visit)).rejects.toThrow("ended");
    blocked.add(path);
    await expect(scanFile(path, 3, visit)).rejects.toThrow("EACCES");
  });
});

describe("readTail", () => {
  it("reads until every byte is in, however the reads are split", async () => {
    const root = folder({ "log.txt": "abcdef" });
    trickling.add(join(root, "log.txt"));
    expect(await readTail(join(root, "log.txt"), 4)).toEqual({
      bytes: 6,
      content: Buffer.from("cdef"),
      leadBytes: 0,
      truncated: true,
    });
    expect(await readTail(join(root, "log.txt"), 4, 1)).toEqual({
      bytes: 6,
      content: Buffer.from("bcdef"),
      leadBytes: 1,
      truncated: true,
    });
    expect(await readTail(join(root, "log.txt"), 4, 9)).toEqual({
      bytes: 6,
      content: Buffer.from("abcdef"),
      leadBytes: 2,
      truncated: true,
    });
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
      { path: "d", bytes: 9, text: "dropped kept", leadIn: 8 },
    ];
    expect(contentBytes(files)).toBe(9 + 6);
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
