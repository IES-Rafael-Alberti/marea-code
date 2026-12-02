import { expect, it, vi } from "vitest";
import { managerPorts, state } from "./preview-manager.fixture.js";
import { previewMain } from "./preview-manager.boundary.js";

const ports = managerPorts();
const run = (selected: string, extra: string[] = []) => [
  "run",
  selected,
  "--root",
  "/private",
  "--",
  ...extra,
];

it("brings installed Windows launchers up to date on every start, after an update too", async () => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  await previewMain(run("student", ["--version"]));
  expect(ports.refreshWindowsLaunchers).toHaveBeenCalledWith("/private", "student");
  state.selected = "server";
  await previewMain(run("server", ["uninstall"]));
  expect(ports.refreshWindowsLaunchers).toHaveBeenLastCalledWith("/private", "server");
  expect(ports.refreshWindowsLaunchers.mock.invocationCallOrder[1]).toBeLessThan(
    ports.uninstallPreview.mock.invocationCallOrder[0] ?? 0,
  );
  await expect(previewMain(run("student"))).rejects.toThrow("Component selection mismatch");
  expect(ports.refreshWindowsLaunchers).toHaveBeenCalledTimes(2);
});

it("repairs the launchers on request without starting Marea", async () => {
  state.selected = "student";
  ports.refreshWindowsLaunchers.mockClear();
  await previewMain(run("student", ["repair-launcher"]));
  expect(ports.repairWindowsLaunchers.mock.calls).toEqual([["/private", "student"]]);
  expect(ports.refreshWindowsLaunchers).not.toHaveBeenCalled();
  expect(ports.runForeground).not.toHaveBeenCalled();
  await previewMain(run("student", ["--version", "repair-launcher"]));
  expect(ports.repairWindowsLaunchers).toHaveBeenCalledOnce();
});
