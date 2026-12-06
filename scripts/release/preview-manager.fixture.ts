import { beforeEach, afterEach, vi } from "vitest";
const ports = vi.hoisted(() => ({
  uninstallPreview: vi.fn(),
  existsSync: vi.fn(),
  markOnboardingPending: vi.fn(),
  onboardingPending: vi.fn(),
  runBrowserOnboarding: vi.fn(),
  preparePreviewRoot: vi.fn(),
  installPreviewAtomically: vi.fn(),
  mkdirSync: vi.fn(),
  mkdtempSync: vi.fn(),
  readFileSync: vi.fn(),
  rmSync: vi.fn(),
  writeFileSync: vi.fn(),
  spawnSync: vi.fn(),
  securePrivatePath: vi.fn(),
  installRelease: vi.fn(),
  privateDirectory: vi.fn(),
  readActivation: vi.fn(),
  verifySignature: vi.fn(),
  downloadPreview: vi.fn(),
  offeredVersion: vi.fn(),
  requiredPreviewVersion: vi.fn(),
  activatePreviewServer: vi.fn(),
  assertPreviewServerIdle: vi.fn(),
  assertPreviewServerReady: vi.fn(),
  recoverInterruptedPreviewUpdate: vi.fn(),
  provisionServer: vi.fn(),
  scaffoldServer: vi.fn(),
  acceptUpdate: vi.fn(),
  question: vi.fn(),
  serverQuestions: vi.fn(),
  configurePosixPath: vi.fn(),
  runForeground: vi.fn(),
  refreshWindowsLaunchers: vi.fn(),
  handOverWindowsLaunchers: vi.fn(),
  repairWindowsLaunchers: vi.fn(),
  ensureReportLauncher: vi.fn(),
  runInstalledReport: vi.fn(),
}));
vi.mock("./onboarding-state.boundary.js", () => ports);
vi.mock("./preview-onboarding.boundary.js", () => ports);
vi.mock("./preview-uninstall.boundary.js", () => ports);
vi.mock("./preview-existing.boundary.js", () => ports);
vi.mock("./preview-install-transaction.boundary.js", () => ports);
vi.mock("node:fs", () => ports);
vi.mock("node:child_process", () => ports);
vi.mock("node:os", () => ({ homedir: () => "/home/test" }));
vi.mock("@marea/private-filesystem", () => ports);
vi.mock("./install.boundary.js", () => ports);
vi.mock("./preview-download.boundary.js", () => ports);
vi.mock("./preview-server-update.boundary.js", () => ports);
vi.mock("./preview-setup.boundary.js", () => ports);
vi.mock("./preview-terminal.boundary.js", () => ports);
vi.mock("./preview-path.boundary.js", () => ports);
vi.mock("./preview-process.boundary.js", () => ports);
vi.mock("./windows-launchers.boundary.js", () => ports);
vi.mock("./report-launcher.boundary.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./report-launcher.boundary.js")>()),
  ensureReportLauncher: ports.ensureReportLauncher,
  runInstalledReport: ports.runInstalledReport,
}));
export const state = {
  selected: "student",
  version: "0.1.0-preview.1",
  installation: "/private/installation" as string | undefined,
  missingInstallation: false,
  allowHttp: false,
};
export const answers = {
  center: "School",
  classroom: "Class",
  teacher: "Teacher",
  login: "teacher",
  port: 18787,
  origin: "https://school.test",
};
const platform = Object.getOwnPropertyDescriptor(process, "platform");
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MAREA_SERVER_URL", "");
  vi.stubEnv("MAREA_STATE_HOME", "");
  state.selected = "student";
  state.version = "0.1.0-preview.1";
  state.missingInstallation = false;
  state.allowHttp = false;
  ports.readFileSync.mockImplementation((path: string) =>
    JSON.stringify(
      path.endsWith("manifest.json")
        ? {
            format: 1,
            version: state.version,
            component: state.selected,
            target: "darwin-arm64",
            bun: "1.4.2",
            opentui: "0.5.10",
            commit: "a".repeat(40),
            files: [{ path: "marea", executable: true, sha256: "b".repeat(64) }],
          }
        : {
            format: 1,
            repository: "school/marea",
            component: state.selected,
            channel: "preview",
            ...(state.selected === "server"
              ? state.missingInstallation
                ? {}
                : {
                    installation: "/private/installation",
                    ...(state.allowHttp ? { allowHttp: true } : {}),
                  }
              : { serverUrl: "https://school.test" }),
          },
    ),
  );
  ports.readActivation.mockImplementation(() => ({
    current: `${state.selected}-${state.version}`,
    previous: null,
  }));
  ports.mkdtempSync.mockReturnValue("/private/.download-stage");
  ports.spawnSync.mockReturnValue({ status: 0, stdout: "ok" });
  ports.runForeground.mockResolvedValue(0);
  ports.assertPreviewServerReady.mockReturnValue("release:preview");
  ports.question.mockResolvedValue("https://school.test");
  ports.serverQuestions.mockResolvedValue({ answers, password: "private-password" });
  ports.preparePreviewRoot.mockResolvedValue(true);
  ports.installPreviewAtomically.mockImplementation(
    (_root: string, prepare: (stage: string) => Promise<void>) => prepare("/staging"),
  );
  ports.onboardingPending.mockReturnValue(false);
  ports.runBrowserOnboarding.mockResolvedValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (platform) Object.defineProperty(process, "platform", platform);
  process.exitCode = 0;
});

export function managerPorts() {
  return ports;
}
