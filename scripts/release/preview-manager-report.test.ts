import { expect, it, vi } from "vitest";

import { managerPorts, state } from "./preview-manager.fixture.js";
import { previewMain } from "./preview-manager.boundary.js";

const ports = managerPorts();
const run = (selected: string, extra: string[]) => [
  "run",
  selected,
  "--root",
  "/private",
  "--",
  ...extra,
];

it("prepares a report before reading the installation, checking for updates or starting Marea", async () => {
  ports.runInstalledReport.mockResolvedValue(3);
  await previewMain(run("student", ["report", "It froze", "--help"]));
  expect(ports.runInstalledReport).toHaveBeenCalledWith({
    root: "/private",
    stateRoot: "/private/student-state",
    arguments: ["It froze", "--help"],
  });
  expect(process.exitCode).toBe(3);
  expect(ports.readFileSync).not.toHaveBeenCalled();
  expect(ports.privateDirectory).not.toHaveBeenCalled();
  expect(ports.offeredVersion).not.toHaveBeenCalled();
  expect(ports.runForeground).not.toHaveBeenCalled();
});

it.each([
  [
    ["--lang", "en", "--server", "https://a.test", "report", "x"],
    ["--lang", "en", "--server", "https://a.test", "x"],
  ],
  [
    ["report", "x", "--server=https://a.test", "--lang=eu"],
    ["x", "--server=https://a.test", "--lang=eu"],
  ],
])("keeps the global options of %j for the report", async (forwarded, arguments_) => {
  ports.runInstalledReport.mockResolvedValue(0);
  await previewMain(run("student", forwarded));
  expect(ports.runInstalledReport).toHaveBeenCalledWith({
    root: "/private",
    stateRoot: "/private/student-state",
    arguments: arguments_,
  });
  expect(ports.offeredVersion).not.toHaveBeenCalled();
  expect(ports.runForeground).not.toHaveBeenCalled();
});

it("collects the state from MAREA_STATE_HOME", async () => {
  vi.stubEnv("MAREA_STATE_HOME", " /custom/state ");
  ports.runInstalledReport.mockResolvedValue(0);
  await previewMain(run("student", ["report"]));
  expect(ports.runInstalledReport).toHaveBeenCalledWith({
    root: "/private",
    stateRoot: "/custom/state",
    arguments: [],
  });
});

it.each([
  ["the server", ["run", "server", "--root", "/private", "--", "report"]],
  ["an update", ["update", "student", "--root", "/private", "--", "report"]],
  ["a later argument", run("student", ["--no-mouse", "report"])],
])("leaves report to Marea for %s", async (_name, argv) => {
  state.selected = argv[1] ?? "student";
  await previewMain(argv);
  expect(ports.runInstalledReport).not.toHaveBeenCalled();
});

it("adds the report launcher to existing student installations on every start", async () => {
  await previewMain(run("student", []));
  expect(ports.ensureReportLauncher).toHaveBeenCalledWith("/private");
  expect(ports.runForeground).toHaveBeenCalledOnce();
});

it("never adds the report launcher to a server", async () => {
  state.selected = "server";
  await previewMain(run("server", []));
  expect(ports.ensureReportLauncher).not.toHaveBeenCalled();
});

it("writes the report launcher with the other student launchers on install", async () => {
  ports.installPreviewAtomically.mockImplementation(
    async (_root: string, prepare: (stage: string) => Promise<void>) => {
      await prepare("/staging");
      expect(ports.ensureReportLauncher).toHaveBeenCalledWith("/staging");
    },
  );
  await previewMain([
    "install",
    "student",
    "--root",
    "/private",
    "--repository",
    "school/marea",
    "--version",
    "0.1.0-preview.25",
    "--cosign",
    "/cosign",
    "--server",
    "https://school.test",
  ]);
  expect(ports.ensureReportLauncher).toHaveBeenCalledOnce();
});

it("installs no report launcher with a server", async () => {
  await previewMain([
    "install",
    "server",
    "--root",
    "/private",
    "--repository",
    "school/marea",
    "--version",
    "0.1.0-preview.25",
    "--cosign",
    "/cosign",
  ]);
  expect(ports.installPreviewAtomically).toHaveBeenCalledOnce();
  expect(ports.ensureReportLauncher).not.toHaveBeenCalled();
});
