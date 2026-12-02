import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as fs from "node:fs";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  legacyPowershellLaunchers,
  legacyWindowsCommand,
  powershellLiteral,
  windowsLauncher,
} from "./preview-launchers.ts";

// An installed machine with the PowerShell launcher updates with `marea.cmd update`, then the
// student immediately types `marea` in a PowerShell that refuses scripts. The updating manager
// hands over to the release it activated, with the real launcher code, before it finishes.
assert.equal(process.platform, "win32");
const scratch = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "marea-update-launcher-")));
const here = (name) => JSON.stringify(fileURLToPath(new URL(name, import.meta.url)));
const compile = (name, source) => {
  const entry = join(scratch, `${name}.mjs`);
  fs.writeFileSync(entry, source);
  const outfile = join(scratch, `${name}.exe`);
  const built = spawnSync(process.execPath, ["build", entry, "--compile", "--outfile", outfile], {
    encoding: "utf8",
    timeout: 180_000,
  });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  return outfile;
};
const record = `import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const root = argv[argv.indexOf("--root") + 1];
appendFileSync(process.env.MAREA_STUB_RECEIPT, JSON.stringify({ argv, exe: process.execPath }) + "\\n");
`;
// The release being installed: its manager refreshes the launchers first, as the real one does.
const next = compile(
  "next",
  `import { refreshWindowsLaunchers } from ${here("./windows-launchers.boundary.ts")};
${record}refreshWindowsLaunchers(root, "student");
process.exit(argv.at(-1) === "--version" ? 0 : 6);
`,
);
// The installed release: its update activates the new release, then hands over to it.
const installed = compile(
  "installed",
  `import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeActivePointer } from ${here("./active-pointer.ts")};
import { handOverWindowsLaunchers } from ${here("./windows-launchers.boundary.ts")};
${record}if (argv.at(-1) === "update") {
  const programs = join(root, "programs");
  const release = join(programs, "student-0.1.0-preview.2");
  fs.mkdirSync(release);
  copyFileSync(process.env.MAREA_NEXT, join(release, "marea-install.exe"));
  fs.writeFileSync(join(programs, "active.json"), JSON.stringify({ current: "student-0.1.0-preview.2", previous: "student-0.1.0-preview.1" }));
  writeActivePointer(programs, "student-0.1.0-preview.2");
  handOverWindowsLaunchers(root, release, "student");
}
process.exit(0);
`,
);

try {
  const root = join(scratch, "José's home");
  const bin = join(root, "bin");
  const previous = join(root, "programs", "student-0.1.0-preview.1");
  fs.mkdirSync(previous, { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(join(previous, "marea-install.exe"), fs.readFileSync(installed));
  fs.writeFileSync(
    join(root, "programs", "active.json"),
    JSON.stringify({ current: "student-0.1.0-preview.1", previous: null }),
  );
  fs.writeFileSync(join(bin, "marea.cmd"), legacyWindowsCommand("student"));
  fs.writeFileSync(join(bin, "marea.ps1"), legacyPowershellLaunchers(root, "student").at(-1));
  const receipt = join(scratch, "receipt.jsonl");
  const invoke = (command, args) => {
    fs.rmSync(receipt, { force: true });
    const result = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 120_000,
      windowsVerbatimArguments: command === "cmd.exe",
      env: { ...process.env, MAREA_STUB_RECEIPT: receipt, MAREA_NEXT: next },
    });
    const lines = fs.existsSync(receipt) ? fs.readFileSync(receipt, "utf8").split("\n") : [];
    return { ...result, calls: lines.filter(Boolean).map((line) => JSON.parse(line)) };
  };
  const restricted = (command) =>
    invoke("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Restricted",
      "-Command",
      `$env:Path=${powershellLiteral(bin)}+';'+$env:Path; ${command}; exit $LASTEXITCODE`,
    ]);

  // Before the update the reported failure holds: PowerShell refuses marea.ps1.
  const blocked = restricted("marea --before");
  assert.deepEqual(blocked.calls, []);
  assert.match(blocked.stdout + blocked.stderr, /marea\.ps1/u);

  const update = restricted("marea.cmd update");
  assert.equal(update.status, 0, update.stdout + update.stderr);
  assert.deepEqual(
    update.calls.map(({ argv }) => argv.at(-1)),
    ["update", "--version"],
  );
  assert.deepEqual(fs.readdirSync(bin), ["marea.cmd"]);
  assert.equal(fs.readFileSync(join(bin, "marea.cmd"), "utf8"), windowsLauncher("student"));

  // Straight after the update, plain `marea` starts the new release without PowerShell scripts.
  const after = restricted("marea --after");
  assert.equal(after.status, 6, after.stdout + after.stderr);
  assert.equal(after.calls.length, 1);
  assert.equal(after.calls[0].argv.at(-1), "--after");
  assert.match(after.calls[0].exe, /student-0\.1\.0-preview\.2\\marea-install\.exe$/u);
  process.stdout.write(
    "Windows update hand-over passed: marea.cmd update rewrites the launcher and plain marea works under a restricted policy.\n",
  );
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
