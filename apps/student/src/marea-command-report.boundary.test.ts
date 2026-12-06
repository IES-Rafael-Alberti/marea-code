import { join, resolve } from "node:path";

import { createTranslator } from "@marea/i18n";
import { describe, expect, it, vi } from "vitest";

import type { ClientLogDetails } from "./client-log.boundary.js";
import { commandOptions, idleRuntime } from "./command-options.fixture.js";
import { commandKind } from "./marea-command-kind.js";
import { executeMareaCommand, MAREA_CLIENT_VERSION } from "./marea-command.boundary.js";

const EVENT_ID = "event:00000000-0000-4000-8000-000000000001";

describe("commandKind", () => {
  it.each([
    [[], null],
    [["--no-mouse"], null],
    [["--no-mouse", "x"], "invalid"],
    [["report"], "report"],
    [["report", "It", "froze"], "report"],
    [["feedback"], "feedback"],
    [["feedback", "--ack", EVENT_ID], "feedback"],
    [["feedback", "--ack", ""], "invalid"],
    [["feedback", "--other", EVENT_ID], "invalid"],
    [["feedback", "x"], "invalid"],
    [["logout"], "logout"],
    [["logout", "x"], "invalid"],
    [["--help"], "help"],
    [["-h"], "help"],
    [["--help", "x"], "invalid"],
    [["--version"], "version"],
    [["-v"], "version"],
    [["-v", "x"], "invalid"],
    [["other"], "invalid"],
  ])("reads %j as %s", (arguments_, kind) => {
    expect(commandKind(arguments_)).toBe(kind);
  });
});

describe("marea report", () => {
  it("prepares the report without opening a conversation or recording a start", async () => {
    const record = vi.fn();
    const options = commandOptions({
      arguments: ["--server", "https://flag.example", "report", "It", "froze"],
      currentDirectory: "relative/project",
      stateRoot: " /custom/state ",
      clientLog: { record },
    });
    const report = vi.fn().mockResolvedValue(5);
    const runtime = idleRuntime();
    expect(await executeMareaCommand(options, runtime, vi.fn(), vi.fn(), report)).toBe(5);
    expect(report).toHaveBeenCalledWith({
      arguments: ["It", "froze"],
      translator: options.translator,
      output: options.output,
      clientVersion: MAREA_CLIENT_VERSION,
      currentDirectory: resolve("relative/project"),
      serverUrl: "https://flag.example",
      stateRoot: "/custom/state",
    });
    expect(record).not.toHaveBeenCalled();
    expect(runtime.createApplication).not.toHaveBeenCalled();
  });

  it("works without any server and with the default state root", async () => {
    const report = vi.fn().mockResolvedValue(1);
    for (const serverUrl of [undefined, "  "]) {
      const options = commandOptions({ arguments: ["report"], serverUrl });
      await executeMareaCommand(options, idleRuntime(), vi.fn(), vi.fn(), report);
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({
          serverUrl: undefined,
          stateRoot: join(options.homeDirectory, ".marea"),
        }),
      );
    }
  });

  it("records each start and suggests a report when Marea cannot start", async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const failure = new Error("boom");
    const options = commandOptions({
      translator: createTranslator("es"),
      clientLog: { record },
    });
    const runtime = { ...idleRuntime(), createApplication: vi.fn().mockRejectedValue(failure) };
    expect(await executeMareaCommand(options, runtime)).toBe(1);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenNthCalledWith(1, "start", {
      version: MAREA_CLIENT_VERSION,
      serverUrl: "https://teacher.example",
      command: "session",
      currentDirectory: resolve(options.currentDirectory),
    });
    const [event, details] = record.mock.calls[1] as [
      string,
      () => { stage: string; error: Error },
    ];
    expect(event).toBe("startup-failed");
    expect(details().stage).toBe("local-state");
    expect(details().error).toMatchObject({ name: "Error", message: "boom" });
    expect(options.errors.join("")).toContain(
      'Si no sabes cómo solucionarlo, prepara un informe con: marea report "qué ha pasado"\n',
    );
  });

  it("tells the student before recording, even when the error cannot be described", async () => {
    const order: string[] = [];
    const record = vi.fn(
      (_event: string, details?: ClientLogDetails | (() => ClientLogDetails)) => {
        order.push("record");
        if (typeof details === "function")
          expect(details()).toMatchObject({ stage: "local-state" });
        return Promise.resolve();
      },
    );
    const failure = new Error("boom");
    Object.defineProperty(failure, "code", {
      enumerable: true,
      get: () => {
        throw new Error("unreadable");
      },
    });
    const printed: string[] = [];
    const options = commandOptions({
      translator: createTranslator("es"),
      clientLog: { record },
      output: {
        write: vi.fn(),
        error: (text: string) => {
          order.push("error");
          printed.push(text);
        },
      },
    });
    const runtime = { ...idleRuntime(), createApplication: vi.fn().mockRejectedValue(failure) };
    expect(await executeMareaCommand(options, runtime)).toBe(1);
    expect(order).toEqual(["record", "error", "record"]);
    expect(printed.join("")).toContain("marea report");
  });

  it("records the command that started", async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const options = commandOptions({ arguments: ["logout"], clientLog: { record } });
    await executeMareaCommand(options, idleRuntime(), vi.fn(), vi.fn().mockResolvedValue(0));
    expect(record).toHaveBeenCalledWith("start", expect.objectContaining({ command: "logout" }));
  });
});
