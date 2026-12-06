import { createTranslator } from "@marea/i18n";
import { expect, it, vi } from "vitest";

const ports = vi.hoisted(() => ({
  select: vi.fn(),
  input: vi.fn(),
  terminalIsInteractive: vi.fn(),
  createProblemReport: vi.fn(),
  saveProblemReport: vi.fn(),
  readSavedReport: vi.fn(),
  probeReportServer: vi.fn(),
  savedSessionToken: vi.fn(),
  uploadProblemReport: vi.fn(),
}));
vi.mock("@inquirer/select", () => ({ default: ports.select }));
vi.mock("@inquirer/input", () => ({ default: ports.input }));
vi.mock("./version-gate.boundary.js", () => ports);
vi.mock("./problem-report.boundary.js", () => ports);
vi.mock("./report-storage.boundary.js", () => ports);
vi.mock("./report-upload.boundary.js", () => ports);

import { runReportCommand } from "./report-command.boundary.js";

const SERVER = "https://teacher.example";
const report = { reportId: "report:1" };
const probe = { description: { status: 200 }, capabilities: ["marea.reports"] };

function options(arguments_: readonly string[]) {
  const writes: string[] = [];
  return {
    writes,
    value: {
      arguments: arguments_,
      translator: createTranslator("en"),
      output: {
        write: (text: string) => writes.push(text),
        error: (text: string) => writes.push(text),
      },
      clientVersion: "1.2.3",
      currentDirectory: "/project",
      serverUrl: SERVER,
      stateRoot: "/state",
    },
  };
}

it("asks with the terminal prompts and uses the real report modules", async () => {
  ports.terminalIsInteractive.mockReturnValue(true);
  ports.select.mockResolvedValue(true);
  ports.input.mockResolvedValue("It froze");
  ports.probeReportServer.mockResolvedValue(probe);
  ports.createProblemReport.mockResolvedValue(report);
  ports.saveProblemReport.mockResolvedValue({ path: "/state/reports/r.json", fallback: false });
  ports.savedSessionToken.mockResolvedValue(undefined);
  ports.uploadProblemReport.mockResolvedValue({
    kind: "sent",
    reportId: "report:1",
    identified: false,
    trimmed: false,
  });
  const { value } = options([]);
  expect(await runReportCommand(value)).toBe(0);
  expect(ports.select).toHaveBeenCalledWith({
    message: "Do you want to write a message for the report now?",
    choices: [
      { name: "Yes, write a message", value: true },
      { name: "No, send it without a message", value: false },
    ],
  });
  const question = ports.input.mock.calls[0]?.[0] as {
    message: string;
    validate: (value: string) => true | string;
  };
  expect(question.message).toBe("What happened?");
  expect(question.validate(" x ")).toBe(true);
  expect(question.validate("  ")).toBe("This field is required.");
  expect(ports.probeReportServer).toHaveBeenCalledWith(SERVER, "1.2.3");
  expect(ports.createProblemReport).toHaveBeenCalledWith(
    expect.objectContaining({ message: "It froze" }),
  );
  expect(ports.saveProblemReport).toHaveBeenCalledWith(report, {
    stateRoot: "/state",
    currentDirectory: "/project",
  });
  expect(ports.savedSessionToken).toHaveBeenCalledWith("/state", SERVER, "/project");
  expect(ports.uploadProblemReport).toHaveBeenCalledWith({
    serverUrl: SERVER,
    probe,
    report,
    token: undefined,
  });
});

it("reads saved reports with the storage module", async () => {
  ports.readSavedReport.mockResolvedValue({ kind: "report", report });
  ports.probeReportServer.mockResolvedValue(probe);
  ports.uploadProblemReport.mockResolvedValue({ kind: "unsupported" });
  const { value } = options(["--send", "r.json"]);
  expect(await runReportCommand(value)).toBe(1);
  expect(ports.readSavedReport).toHaveBeenCalledWith("r.json");
});
