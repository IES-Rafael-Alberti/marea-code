import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { securePrivatePath } from "@marea/private-filesystem";
import {
  ACTIVE_POINTER,
  legacyWindowsCommand,
  posixLauncher,
  powershellLiteral,
  windowsLauncher,
} from "./preview-launchers.ts";

const source = realpathSync(resolve(process.argv[2]));
const manifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "marea-managed-launcher-")));
try {
  const root = join(scratch, "José's $literal home 日本語");
  const current = `${manifest.component}-${manifest.version}`;
  const release = join(root, "programs", current);
  mkdirSync(release, { recursive: true, mode: 0o700 });
  const windows = process.platform === "win32";
  const binary = windows ? "marea-install.exe" : "marea-install";
  cpSync(join(source, binary), join(release, binary));
  // What installRelease records: active.json, mirrored as plain text for the Windows launcher.
  const activate = (name) => {
    writeFileSync(
      join(root, "programs/active.json"),
      JSON.stringify({ current: name, previous: null }),
    );
    writeFileSync(join(root, "programs", ACTIVE_POINTER), `${name}\r\n`);
  };
  activate(current);
  securePrivatePath(root, 0o700);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const launcher = join(bin, windows ? "marea.cmd" : "marea");
  const writeLauncher = (selected) => {
    writeFileSync(launcher, windows ? windowsLauncher(selected) : posixLauncher(root, selected));
  };
  writeLauncher(manifest.component);
  // The installed Windows launcher runs through cmd.exe only, never PowerShell.
  const launch = (...args) =>
    windows
      ? spawnSync("cmd.exe", ["/d", "/s", "/c", `""${launcher}" ${args.join(" ")}"`], {
          encoding: "utf8",
          timeout: 60_000,
          windowsVerbatimArguments: true,
          env: { ...process.env, HOME: scratch, USERPROFILE: scratch },
        })
      : spawnSync("sh", [launcher, ...args], {
          encoding: "utf8",
          timeout: 60_000,
          env: { ...process.env, HOME: scratch, USERPROFILE: scratch },
        });
  const result = launch("--help");
  assert.equal(result.status, 0, `Managed launcher failed: ${result.stderr}`);
  assert.match(result.stdout, /Marea preview:/u);
  // A component mismatch must fail before invoking another executable.
  activate("other-1");
  assert.notEqual(launch("--help").status, 0);
  // Exercise the distributed installer, including Windows executable self-removal through its temporary launcher copy.
  activate(current);
  writeFileSync(
    join(root, "preview.json"),
    JSON.stringify({
      format: 1,
      repository: "school/marea",
      component: "student",
      channel: "preview",
    }),
  );
  mkdirSync(join(root, "student-state"));
  writeFileSync(join(root, "student-state", "credential"), "private test credential");
  const project = join(scratch, "project.txt");
  writeFileSync(project, "preserve student work");
  // Uninstall is independent of the component of the fixture installer binary.
  const studentCurrent = `student-${manifest.version}`;
  const studentRelease = join(root, "programs", studentCurrent);
  if (current !== studentCurrent) cpSync(release, studentRelease, { recursive: true });
  activate(studentCurrent);
  writeFileSync(
    join(studentRelease, "manifest.json"),
    JSON.stringify({
      format: 1,
      version: manifest.version,
      component: "student",
      target: `${process.platform}-${process.arch}`,
      bun: "1.4.2",
      opentui: "0.5.10",
      commit: "a".repeat(40),
      files: [{ path: binary, sha256: "b".repeat(64), executable: true }],
    }),
  );
  writeLauncher("student");
  if (windows) {
    // A machine installed by an older release: PowerShell launcher, no plain-text pointer. The
    // first start through the legacy marea.cmd replaces it while it runs and ends cleanly.
    rmSync(join(root, "programs", ACTIVE_POINTER));
    writeFileSync(launcher, legacyWindowsCommand("student"));
    writeFileSync(
      join(bin, "marea.ps1"),
      `\uFEFF& ${powershellLiteral(join(studentRelease, binary))} preview run student --root ${powershellLiteral(root)} -- @args\r\nexit $LASTEXITCODE\r\n`,
    );
    const legacy = launch("--version");
    assert.equal(legacy.status, 0, `Legacy launcher failed: ${legacy.stderr}`);
    assert.equal(legacy.stdout.trim(), manifest.version);
    assert.equal(legacy.stderr, "");
    assert.deepEqual(readdirSync(bin), ["marea.cmd"]);
    assert.equal(readFileSync(launcher, "utf8"), windowsLauncher("student"));
    assert.equal(
      readFileSync(join(root, "programs", ACTIVE_POINTER), "utf8"),
      `${studentCurrent}\r\n`,
    );
  }
  const version = launch("--version");
  assert.equal(version.status, 0, `Managed launcher failed: ${version.stderr}`);
  assert.equal(version.stdout.trim(), manifest.version);
  const removed = launch("uninstall", "--yes");
  assert.equal(removed.status, 0, `Managed uninstall failed: ${removed.stderr}`);
  assert.equal(existsSync(root), false, "Managed installation must be removed completely");
  assert.equal(readFileSync(project, "utf8"), "preserve student work");
  process.stdout.write(
    "Native managed launcher passed, including literal paths, rejected activation, legacy launcher replacement and clean managed uninstall.\n",
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
