import { expect, it, vi } from "vitest";
import { managerPorts, state } from "./preview-manager.fixture.js";

const report = vi.hoisted(() => ({ runTeacherReport: vi.fn() }));
vi.mock("./teacher-report-launcher.boundary.js", () => report);

import { previewMain } from "./preview-manager.boundary.js";

const ports = managerPorts();
const argv = ["run", "server", "--root", "/private", "--", "report", "--day", "2026-12-06"];

it("runs the teacher's report before reading settings, recovering, checking or starting", async () => {
  state.selected = "server";
  report.runTeacherReport.mockResolvedValue(true);
  await previewMain(argv);
  expect(report.runTeacherReport).toHaveBeenCalledWith({
    action: "run",
    selected: "server",
    flags: new Map([["--root", "/private"]]),
    forwarded: ["report", "--day", "2026-12-06"],
  });
  expect(ports.readFileSync).not.toHaveBeenCalled();
  expect(ports.privateDirectory).not.toHaveBeenCalled();
  expect(ports.recoverInterruptedPreviewUpdate).not.toHaveBeenCalled();
  expect(ports.assertPreviewServerReady).not.toHaveBeenCalled();
  expect(ports.offeredVersion).not.toHaveBeenCalled();
  expect(ports.runForeground).not.toHaveBeenCalled();
});

it("continues with every other command", async () => {
  state.selected = "server";
  report.runTeacherReport.mockResolvedValue(false);
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  await previewMain(["run", "server", "--root", "/private", "--", "--version"]);
  expect(stdout).toHaveBeenCalledWith("0.1.0-preview.1\n");
});
