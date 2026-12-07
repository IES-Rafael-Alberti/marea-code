import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  logEntry,
  oldestLogsFirst,
  persistWrites,
  SERVER_LOG_DIRECTORY,
  SERVER_LOG_LIMITS,
  serverLogFile,
  ServerLog,
  type WritableText,
} from "./server-log.boundary.js";

beforeAll(() => {
  vi.stubEnv("TZ", "Europe/Madrid");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function directory(): string {
  const root = mkdtempSync(join(tmpdir(), "marea-server-log-"));
  roots.push(root);
  return join(root, SERVER_LOG_DIRECTORY);
}
const AT = new Date("2026-12-06T10:00:00.000Z");
const lines = (path: string) =>
  readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as object);

describe("persisted server log entries", () => {
  it("names files by day and keeps records apart from their time", () => {
    expect(SERVER_LOG_DIRECTORY).toBe("logs");
    expect(SERVER_LOG_LIMITS).toEqual({
      fileBytes: 8_388_608,
      totalBytes: 268_435_456,
      retentionDays: 30,
      lineCharacters: 65_536,
    });
    expect(serverLogFile("2026-12-06")).toBe("server-2026-12-06.jsonl");
    expect(serverLogFile("2026-12-06", true)).toBe("server-2026-12-06.1.jsonl");
    expect(logEntry('{"at":"x","apiKey":"k","detail":"Bearer tok-12345678"}', AT, 100)).toBe(
      '{"at":"2026-12-06T10:00:00.000Z","record":{"at":"x","apiKey":"[REDACTED]","detail":"Bearer [REDACTED]"}}\n',
    );
    expect(logEntry("Teacher host did not start: Bearer tok-12345678.", AT, 100)).toBe(
      '{"at":"2026-12-06T10:00:00.000Z","text":"Teacher host did not start: Bearer [REDACTED]"}\n',
    );
    for (const text of ["[1,2]", "null", "3", '"s"'])
      expect(JSON.parse(logEntry(text, AT, 100))).toEqual({ at: AT.toISOString(), text });
  });

  it("cuts a long line, even valid JSON, and says so", () => {
    expect(JSON.parse(logEntry('{"a":"bcdef"}', AT, 13))).toEqual({
      at: AT.toISOString(),
      record: { a: "bcdef" },
    });
    expect(JSON.parse(logEntry('{"a":"bcdefg"}', AT, 13))).toEqual({
      at: AT.toISOString(),
      text: '{"a":"bcdefg"',
      truncated: true,
    });
  });

  it("redacts a line of the longest length in linear time, whatever it holds", () => {
    const length = SERVER_LOG_LIMITS.lineCharacters;
    const lines = [
      "a".repeat(length),
      "a=".repeat(length / 2),
      `token=${"a ".repeat(length / 2 - 3)}`,
      `token="${"a".repeat(length - 7)}`,
      '"'.repeat(length),
      " ".repeat(length),
      `Bearer ${"a".repeat(length - 7)}`,
      "sk-".repeat(length / 4),
      `{"token":"${"\\\\".repeat(length / 2 - 6)}`,
      JSON.stringify({ detail: "password: x ".repeat(length / 13) }),
    ];
    const started = performance.now();
    for (const line of lines) logEntry(line, AT, length);
    // A few milliseconds each; a quadratic expression would take minutes on 64k characters.
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("the rotated server log", () => {
  it("dates lines with the current time by default", () => {
    const logs = directory();
    const before = Date.now();
    new ServerLog(logs).write("now\n");
    const [name] = readdirSync(logs);
    const [entry] = lines(join(logs, String(name)));
    const at = new Date((entry as { at: string }).at).getTime();
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
  });

  it("writes complete non-blank lines into a private file of the local day", () => {
    const logs = directory();
    let now = AT;
    const log = new ServerLog(logs, () => now);
    log.write('{"event":"a"}\n\n  \npartial');
    log.write(" line\nnext");
    now = new Date("2026-12-06T23:30:00.000Z");
    log.write("\n");
    expect(lines(join(logs, "server-2026-12-06.jsonl"))).toEqual([
      { at: AT.toISOString(), record: { event: "a" } },
      { at: AT.toISOString(), text: "partial line" },
    ]);
    expect(lines(join(logs, "server-2026-12-07.jsonl"))).toEqual([
      { at: "2026-12-06T23:30:00.000Z", text: "next" },
    ]);
    if (process.platform !== "win32") {
      expect(statSync(logs).mode & 0o777).toBe(0o700);
      expect(statSync(join(logs, "server-2026-12-06.jsonl")).mode & 0o777).toBe(0o600);
    }
  });

  it("keeps at most the line limit of a line that never ends", () => {
    const logs = directory();
    const log = new ServerLog(logs, () => AT, { ...SERVER_LOG_LIMITS, lineCharacters: 4 });
    log.write("abc");
    log.write("defgh");
    // Only what the line can keep stays in memory, and one more character to tell it was cut.
    expect(String(Reflect.get(log, "pending"))).toBe("abcde");
    log.write("ij\n");
    expect(lines(join(logs, "server-2026-12-06.jsonl"))).toEqual([
      { at: AT.toISOString(), text: "abcd", truncated: true },
    ]);
  });

  it("moves a full day file aside, replacing what was moved before", () => {
    const logs = directory();
    const entry = logEntry("x1", AT, 10).length;
    const log = new ServerLog(logs, () => AT, { ...SERVER_LOG_LIMITS, fileBytes: entry * 2 });
    for (const text of ["x1", "x2", "x3", "x4", "x5"]) log.write(`${text}\n`);
    const text = (name: string) =>
      lines(join(logs, name)).map((line) => (line as { text: string }).text);
    expect(text("server-2026-12-06.1.jsonl")).toEqual(["x3", "x4"]);
    expect(text("server-2026-12-06.jsonl")).toEqual(["x5"]);
  });

  it("starts a file even when one line is larger than the file limit", () => {
    const logs = directory();
    const log = new ServerLog(logs, () => AT, { ...SERVER_LOG_LIMITS, fileBytes: 1 });
    log.write("first\nsecond\n");
    expect(lines(join(logs, "server-2026-12-06.jsonl"))).toEqual([
      { at: AT.toISOString(), text: "second" },
    ]);
    expect(lines(join(logs, "server-2026-12-06.1.jsonl"))).toEqual([
      { at: AT.toISOString(), text: "first" },
    ]);
  });

  it("orders day files oldest first, whatever order the folder lists them in", () => {
    expect(
      oldestLogsFirst([
        "server-2026-11-08.jsonl",
        "other.txt",
        "server-2026-11-07.jsonl",
        "server-2026-11-01.jsonl.bak",
        "server-2026-11-07.1.jsonl",
        "server-2026-11-07.2.jsonl",
        "server-2026-10-30.jsonl",
      ]),
    ).toEqual([
      { name: "server-2026-10-30.jsonl", day: "2026-10-30" },
      { name: "server-2026-11-07.1.jsonl", day: "2026-11-07" },
      { name: "server-2026-11-07.jsonl", day: "2026-11-07" },
      { name: "server-2026-11-08.jsonl", day: "2026-11-08" },
    ]);
  });

  it("deletes days past retention, keeping the oldest day still within it, once a day", () => {
    const logs = directory();
    mkdirSync(logs);
    for (const name of ["server-2026-11-05.jsonl", "server-2026-11-06.jsonl", "other.txt"])
      writeFileSync(join(logs, name), "x");
    let now = AT;
    // Pruning runs before the day's first line is written.
    const log = new ServerLog(logs, () => now);
    log.write("today\n");
    expect(readdirSync(logs).sort()).toEqual([
      "other.txt",
      "server-2026-11-06.jsonl",
      "server-2026-12-06.jsonl",
    ]);
    writeFileSync(join(logs, "server-2026-11-01.jsonl"), "x");
    log.write("again\n");
    expect(existsSync(join(logs, "server-2026-11-01.jsonl"))).toBe(true);
    now = new Date("2026-12-07T12:00:00.000Z");
    log.write("tomorrow\n");
    expect(existsSync(join(logs, "server-2026-11-01.jsonl"))).toBe(false);
  });

  it("deletes the oldest files while all of them are over the total", () => {
    const logs = directory();
    mkdirSync(logs);
    const files: Record<string, number> = {
      "server-2026-12-01.jsonl": 1,
      "server-2026-12-02.1.jsonl": 3,
      "server-2026-12-02.jsonl": 4,
      "server-2026-12-03.jsonl": 5,
      "other.txt": 50,
    };
    for (const [name, size] of Object.entries(files))
      writeFileSync(join(logs, name), "x".repeat(size));
    new ServerLog(logs, () => AT, { ...SERVER_LOG_LIMITS, totalBytes: 9 }).write("today\n");
    expect(readdirSync(logs).sort()).toEqual([
      "other.txt",
      "server-2026-12-02.jsonl",
      "server-2026-12-03.jsonl",
      "server-2026-12-06.jsonl",
    ]);
  });

  it("keeps a total exactly at its limit", () => {
    const logs = directory();
    const entry = logEntry("today", AT, 10).length;
    const first = new ServerLog(logs, () => AT);
    first.write("x\n");
    writeFileSync(join(logs, "server-2026-12-05.jsonl"), "x".repeat(entry));
    rmSync(join(logs, "server-2026-12-06.jsonl"));
    new ServerLog(logs, () => AT, { ...SERVER_LOG_LIMITS, totalBytes: entry }).write("today\n");
    expect(readdirSync(logs).sort()).toEqual([
      "server-2026-12-05.jsonl",
      "server-2026-12-06.jsonl",
    ]);
  });

  it("never throws when the log cannot be written", () => {
    const logs = directory();
    writeFileSync(join(logs, "..", "blocker"), "");
    const log = new ServerLog(join(logs, "..", "blocker", "logs"), () => AT);
    expect(() => {
      log.write("lost\n");
    }).not.toThrow();
  });

  it("checks the folder and file again after a failed write", () => {
    const logs = directory();
    const log = new ServerLog(logs, () => AT, { ...SERVER_LOG_LIMITS, fileBytes: 200 });
    log.write("first\n");
    rmSync(logs, { recursive: true });
    log.write("lost\n");
    log.write("again\n");
    log.write("more\n");
    expect(lines(join(logs, "server-2026-12-06.jsonl"))).toEqual([
      { at: AT.toISOString(), text: "again" },
      { at: AT.toISOString(), text: "more" },
    ]);
    // The cached size still rotates the file at its limit.
    log.write(`${"x".repeat(100)}\n`);
    expect(readdirSync(logs).sort()).toEqual([
      "server-2026-12-06.1.jsonl",
      "server-2026-12-06.jsonl",
    ]);
  });

  it("prunes once a day, even when a write failed in between", () => {
    const logs = directory();
    const today = join(logs, "server-2026-12-06.jsonl");
    const log = new ServerLog(logs, () => AT);
    log.write("first\n");
    rmSync(today);
    mkdirSync(today);
    log.write("lost\n");
    rmSync(today, { recursive: true });
    // The day was already pruned: a file to prune is left for tomorrow.
    writeFileSync(join(logs, "server-2026-10-01.jsonl"), "x");
    log.write("again\n");
    expect(readdirSync(logs).sort()).toEqual([
      "server-2026-10-01.jsonl",
      "server-2026-12-06.jsonl",
    ]);
    expect(lines(today)).toEqual([{ at: AT.toISOString(), text: "again" }]);
  });

  it("keeps a last unfinished line when flushed, and nothing for blank text", () => {
    const logs = directory();
    const log = new ServerLog(logs, () => AT);
    log.write("   ");
    log.flush();
    expect(existsSync(logs)).toBe(false);
    log.write("last words");
    log.flush();
    log.flush();
    expect(lines(join(logs, "server-2026-12-06.jsonl"))).toEqual([
      { at: AT.toISOString(), text: "last words" },
    ]);
  });
});

describe("copying a stream into the log", () => {
  it("copies text and bytes while the stream writes exactly as before", () => {
    const written: unknown[][] = [];
    const copied: string[] = [];
    const stream: WritableText & { readonly name: string } = {
      name: "stderr",
      write(this: { readonly name: string }, ...args: unknown[]) {
        written.push([this.name, ...args]);
        return false;
      },
    };
    const original = stream.write;
    let flushed = 0;
    const stop = persistWrites(stream, {
      write: (chunk) => copied.push(chunk),
      flush: () => {
        flushed++;
      },
    });
    const callback = () => undefined;
    expect(stream.write("text", ...([callback] as never[]))).toBe(false);
    const bytes = new TextEncoder().encode("é\n");
    stream.write(bytes.subarray(0, 1));
    stream.write(bytes.subarray(1));
    expect(copied).toEqual(["text", "", "é\n"]);
    expect(written).toEqual([
      ["stderr", "text", callback],
      ["stderr", bytes.subarray(0, 1)],
      ["stderr", bytes.subarray(1)],
    ]);
    stream.write(bytes.subarray(0, 1));
    expect(flushed).toBe(0);
    stop();
    expect(stream.write).toBe(original);
    expect(copied.slice(3)).toEqual(["", "\uFFFD"]);
    expect(flushed).toBe(1);
    stream.write("after");
    expect(copied).toHaveLength(5);
  });

  it("still writes when the copy fails", () => {
    const written: unknown[] = [];
    const stream: WritableText = {
      write: (chunk) => {
        written.push(chunk);
        return true;
      },
    };
    persistWrites(stream, {
      write: () => {
        throw new Error("copy failed");
      },
      flush: () => undefined,
    });
    expect(stream.write("kept")).toBe(true);
    expect(written).toEqual(["kept"]);
  });
});
