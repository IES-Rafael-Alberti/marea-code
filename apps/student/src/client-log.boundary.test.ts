import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CLIENT_LOG_FILE,
  createClientLog,
  describeError,
  UNDESCRIBABLE_ERROR,
} from "./client-log.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";

const temporary = reportFolders("marea-client-log-");

const at = new Date("2026-12-06T10:00:00.000Z");
type LogLine = Readonly<Record<string, string | number>>;
/** The part of a described error these tests look at. */
interface Described {
  readonly message?: string;
  readonly cause?: Described;
  readonly circular?: string;
}
interface Circular {
  self?: Circular;
}

const lines = (path: string) =>
  readFileSync(path, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as LogLine);

describe("describeError", () => {
  it("keeps every own field, the stack and the chain of causes", () => {
    const root = new Error("root");
    const error = Object.assign(new TypeError("outer", { cause: root }), {
      code: "E_OUTER",
      helper: () => 1,
    });
    expect(describeError(error)).toEqual({
      code: "E_OUTER",
      name: "TypeError",
      message: "outer",
      stack: error.stack,
      cause: { name: "Error", message: "root", stack: root.stack },
    });
  });

  it("leaves out a cause past the limit, even one stored as a field", () => {
    const error = Object.assign(new Error("deep"), { cause: "listed" });
    expect(describeError(error, 4)).not.toHaveProperty("cause");
    expect(describeError(error, 3)).toHaveProperty("cause", { value: "listed" });
  });

  it("stops after four causes", () => {
    let error: Error | string = "bottom";
    for (let level = 5; level >= 0; level -= 1)
      error = new Error(`level ${String(level)}`, { cause: error });
    let current = describeError(error) as Described;
    let depth = 0;
    while (current.cause !== undefined) {
      current = current.cause;
      depth += 1;
    }
    expect(depth).toBe(4);
    expect(current.message).toBe("level 4");
  });

  it("describes values that are not errors and fields that are not JSON", () => {
    const circular: Circular = {};
    circular.self = circular;
    expect(describeError("text")).toEqual({ value: "text" });
    expect(describeError(circular)).toEqual({ value: "[object Object]" });
    const error = Object.assign(new Error("x"), { circular });
    expect((describeError(error) as Described).circular).toBe("[object Object]");
  });

  it("never throws, even for an error whose fields throw when read", () => {
    const hostile = new Error("x");
    Object.defineProperty(hostile, "code", {
      enumerable: true,
      get: () => {
        throw new Error("no");
      },
    });
    expect(UNDESCRIBABLE_ERROR).toBe("[an error that cannot be described]");
    expect(describeError(hostile)).toEqual({ value: UNDESCRIBABLE_ERROR });
    const outer = new Error("outer", { cause: hostile });
    expect((describeError(outer) as Described).cause).toEqual({ value: UNDESCRIBABLE_ERROR });
    expect((describeError(outer) as Described).message).toBe("outer");
  });
});

describe("createClientLog", () => {
  it("appends events with their time to the private log in the state root", async () => {
    const root = join(temporary(), "state");
    const log = createClientLog(root, () => at);
    await log.record("start", { version: "1.2.3" });
    await log.record("startup-failed");
    await log.record("later", () => ({ stage: "workspace" }));
    await log.record("broken", () => {
      throw new Error("details failed");
    });
    const path = join(root, CLIENT_LOG_FILE);
    expect(CLIENT_LOG_FILE).toBe("client-log.jsonl");
    expect(lines(path)).toEqual([
      { at: "2026-12-06T10:00:00.000Z", event: "start", version: "1.2.3" },
      { at: "2026-12-06T10:00:00.000Z", event: "startup-failed" },
      { at: "2026-12-06T10:00:00.000Z", event: "later", stage: "workspace" },
    ]);
    if (process.platform !== "win32") {
      expect(statSync(root).mode & 0o777).toBe(0o700);
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
  });

  it("keeps the newest records within one mebibyte", async () => {
    const root = temporary();
    const log = createClientLog(root, () => at);
    const large = "x".repeat(400_000);
    for (const index of [1, 2, 3]) await log.record("big", { index, large });
    expect(lines(join(root, CLIENT_LOG_FILE)).map((line) => line.index)).toEqual([2, 3]);
  });

  it("never fails when the log cannot be written", async () => {
    const blocked = join(temporary(), "file");
    writeFileSync(blocked, "not a folder");
    await expect(createClientLog(blocked).record("start")).resolves.toBeUndefined();
  });

  it("uses the real clock by default", async () => {
    const root = temporary();
    await createClientLog(root).record("start");
    expect(Date.parse(String(lines(join(root, CLIENT_LOG_FILE))[0]?.at))).not.toBeNaN();
  });
});
