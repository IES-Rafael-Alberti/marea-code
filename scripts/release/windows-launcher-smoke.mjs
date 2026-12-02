import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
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
import { join } from "node:path";
import process from "node:process";
import {
  ACTIVE_POINTER,
  legacyWindowsCommand,
  powershellLiteral,
  windowsLauncher,
} from "./preview-launchers.ts";

// Runs the generated marea.cmd with the real cmd.exe and PowerShell, against a compiled stub
// standing in for marea-install.exe, so arguments, exit codes and file replacement are observable.
assert.equal(process.platform, "win32");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "marea-command-launcher-")));
const stubSource = join(scratch, "stub.mjs");
writeFileSync(
  stubSource,
  `import { spawnSync } from "node:child_process";
import { appendFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
appendFileSync(process.env.MAREA_STUB_RECEIPT, JSON.stringify({ argv: process.argv.slice(2), exe: process.execPath }) + "\\n");
const bin = process.env.MAREA_STUB_BIN;
if (process.env.MAREA_STUB_ACTION === "remove-bin") rmSync(bin, { recursive: true, force: true });
if (process.env.MAREA_STUB_ACTION === "lock-copy") {
  // Denies deleting anything in the temporary copy's folder, so the launcher cannot remove it.
  const denied = spawnSync(join(process.env.SystemRoot, "System32", "icacls.exe"), [dirname(process.execPath), "/deny", "*S-1-1-0:(OI)(CI)(DE,DC)"]);
  if (denied.status !== 0) process.exit(90);
}
if (process.env.MAREA_STUB_ACTION === "rewrite") {
  // The same replacement the installer performs while the legacy launcher is still running.
  const next = join(bin, "marea.cmd.next");
  writeFileSync(next, process.env.MAREA_STUB_CONTENT);
  renameSync(next, join(bin, "marea.cmd"));
  rmSync(join(bin, "marea.ps1"));
}
process.exit(Number(process.env.MAREA_STUB_EXIT ?? "0"));
`,
);
const stub = join(scratch, "stub.exe");
const compiled = spawnSync(
  process.execPath,
  ["build", stubSource, "--compile", "--outfile", stub],
  { encoding: "utf8", timeout: 120_000 },
);
assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);

try {
  const root = join(scratch, "José's $literal (home) & 日本語");
  const bin = join(root, "bin");
  const current = "student-0.1.0-preview.1";
  const release = join(root, "programs", current);
  mkdirSync(release, { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(release, "marea-install.exe"), readFileSync(stub));
  writeFileSync(join(root, "programs", ACTIVE_POINTER), `${current}\r\n`);
  const launcher = join(bin, "marea.cmd");
  writeFileSync(launcher, windowsLauncher("student"));
  const receipt = join(scratch, "receipt.jsonl");
  const temp = join(scratch, "temp");
  mkdirSync(temp);

  const invoke = (command, args, settings = {}) => {
    rmSync(receipt, { force: true });
    const result = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 60_000,
      windowsVerbatimArguments: command === "cmd.exe",
      env: {
        ...process.env,
        TEMP: temp,
        TMP: temp,
        MAREA_STUB_RECEIPT: receipt,
        MAREA_STUB_BIN: bin,
        MAREA_STUB_EXIT: "0",
        ...settings,
      },
    });
    const calls = existsSync(receipt)
      ? readFileSync(receipt, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
    // Windows may report the same folder with its short (8.3) name; compare from the release down.
    return {
      ...result,
      calls: calls.map(({ argv, exe }) => ({
        argv,
        exe: exe.slice(
          exe.lastIndexOf("José") >= 0 ? exe.lastIndexOf("José") : exe.indexOf("temp"),
        ),
      })),
    };
  };
  const throughCmd = (tail, settings) =>
    invoke("cmd.exe", ["/d", "/s", "/c", `""${launcher}" ${tail}"`], settings);
  const managed = (...args) => ["preview", "run", "student", "--root", root, "--", ...args];

  // Arguments keep spaces, accents, quotes-protected metacharacters and percent signs.
  const forwarded = throughCmd('--lang eu "space and $literal" "José 日本語" "a&b|c" "100%" ""');
  assert.equal(forwarded.status, 0, forwarded.stderr);
  assert.deepEqual(forwarded.calls, [
    {
      argv: managed("--lang", "eu", "space and $literal", "José 日本語", "a&b|c", "100%", ""),
      exe: join("José's $literal (home) & 日本語", "programs", current, "marea-install.exe"),
    },
  ]);
  for (const code of ["1", "7", "255"])
    assert.equal(throughCmd("--x", { MAREA_STUB_EXIT: code }).status, Number(code));

  // PowerShell with scripts disallowed still starts Marea by its short name.
  const restricted = invoke(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Restricted",
      "-Command",
      `$env:Path=${powershellLiteral(bin)}+';'+$env:Path; marea --lang 'José 日本語'; exit $LASTEXITCODE`,
    ],
    { MAREA_STUB_EXIT: "4" },
  );
  assert.equal(restricted.status, 4, restricted.stderr);
  assert.deepEqual(restricted.calls[0].argv, managed("--lang", "José 日本語"));

  // A pointer to another component, an unsafe name, a missing program or pointer never runs code.
  // Unsafe names are rejected even when such a program directory exists.
  for (const unsafe of ["student-0.1.0 preview", "student-x&y"]) {
    mkdirSync(join(root, "programs", unsafe));
    writeFileSync(join(root, "programs", unsafe, "marea-install.exe"), readFileSync(stub));
  }
  // The pointer holds exactly one line: a second line is rejected even when it names a real
  // release, repeats the first one or is blank.
  const other = "student-0.1.0-preview.2";
  mkdirSync(join(root, "programs", other));
  writeFileSync(join(root, "programs", other, "marea-install.exe"), readFileSync(stub));
  for (const content of [
    `${current}\r\n${other}\r\n`,
    `${other}\r\n${current}\r\n`,
    `${current}\r\n${current}\r\n`,
    `${current}\n${other}\n`,
    `${current}\r\n\r\n`,
    `${current}\r\n   \r\n`,
    `\r\n${current}\r\n`,
    `${current}\r\nstudent-0.1.0 preview\r\n`,
  ]) {
    writeFileSync(join(root, "programs", ACTIVE_POINTER), content);
    const twoLines = throughCmd("--x");
    assert.equal(twoLines.status, 1, `Pointer ${JSON.stringify(content)} was accepted`);
    assert.deepEqual(twoLines.calls, []);
  }
  writeFileSync(join(root, "programs", ACTIVE_POINTER), current);
  assert.equal(throughCmd("--x").status, 0, "A single line without a line break was rejected");
  for (const pointer of [
    "student-0.1.0 preview",
    "student-x&y",
    "server-0.1.0-preview.1",
    "student-..\\..\\outside",
    "student-x&echo bad",
    "student-0.1.0-preview.9",
    "",
    null,
  ]) {
    if (pointer === null) rmSync(join(root, "programs", ACTIVE_POINTER));
    else writeFileSync(join(root, "programs", ACTIVE_POINTER), `${pointer}\r\n`);
    const rejected = throughCmd("--x");
    assert.equal(rejected.status, 1, `Pointer ${String(pointer)} was accepted`);
    assert.deepEqual(rejected.calls, []);
    assert.match(rejected.stderr, /Marea no encuentra su programa activo/u);
  }
  writeFileSync(join(root, "programs", ACTIVE_POINTER), `${current}\r\n`);

  // Uninstall runs a temporary copy, which may remove the launcher itself, and keeps its outcome.
  const kept = throughCmd("uninstall");
  assert.equal(kept.status, 0, kept.stderr);
  assert.deepEqual(readdirSync(temp), []);
  for (const code of ["1", "130"]) {
    const refused = throughCmd("uninstall", { MAREA_STUB_EXIT: code });
    assert.equal(refused.status, Number(code), refused.stderr);
    assert.deepEqual(readdirSync(temp), []);
  }
  // A copy that cannot be removed does not hide uninstall's own outcome.
  const locked = throughCmd("uninstall", { MAREA_STUB_ACTION: "lock-copy", MAREA_STUB_EXIT: "7" });
  assert.equal(locked.status, 7, locked.stderr);
  const [leftover, ...others] = readdirSync(temp);
  assert.ok(leftover !== undefined && others.length === 0, "The undeletable copy should remain");
  const reset = spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"), [
    join(temp, leftover),
    "/reset",
    "/T",
    "/Q",
  ]);
  assert.equal(reset.status, 0, String(reset.stderr));
  rmSync(join(temp, leftover), { recursive: true, force: true });
  const removed = throughCmd("uninstall --yes", {
    MAREA_STUB_ACTION: "remove-bin",
    MAREA_STUB_EXIT: "5",
  });
  // The real exit code survives even though uninstall removed the running launcher.
  assert.equal(removed.status, 5, removed.stderr);
  assert.deepEqual(removed.calls[0].argv, managed("uninstall", "--yes"));
  assert.match(removed.calls[0].exe, /^temp\\marea-[0-9]+\\marea-install\.exe$/u);
  assert.deepEqual(readdirSync(temp), [], "The temporary uninstall copy must be removed");
  assert.equal(removed.stderr, "");
  assert.equal(existsSync(bin), false);

  // A legacy launcher replaced while it runs ends cleanly with the program's exit code.
  mkdirSync(bin);
  writeFileSync(launcher, legacyWindowsCommand("student"));
  writeFileSync(
    join(bin, "marea.ps1"),
    `\uFEFF& ${powershellLiteral(join(release, "marea-install.exe"))} preview run student --root ${powershellLiteral(root)} -- @args\r\nexit $LASTEXITCODE\r\n`,
  );
  const blocked = invoke("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Restricted",
    "-Command",
    `$env:Path=${powershellLiteral(bin)}+';'+$env:Path; marea --x; exit $LASTEXITCODE`,
  ]);
  // The reported failure: PowerShell prefers marea.ps1, which its script policy refuses.
  assert.deepEqual(blocked.calls, [], "The legacy PowerShell launcher should be blocked");
  assert.match(blocked.stdout + blocked.stderr, /marea\.ps1/u);
  const migrated = throughCmd("--legacy", {
    MAREA_STUB_ACTION: "rewrite",
    MAREA_STUB_CONTENT: windowsLauncher("student"),
    MAREA_STUB_EXIT: "3",
  });
  assert.equal(migrated.status, 3, migrated.stderr);
  assert.equal(migrated.stderr, "");
  assert.equal(migrated.calls.length, 1);
  assert.deepEqual(readdirSync(bin), ["marea.cmd"]);
  assert.equal(throughCmd("--after").calls[0].argv.at(-1), "--after");
  process.stdout.write(
    "Windows command launcher passed: arguments, exit codes, restricted PowerShell, rejected pointers, portable uninstall and legacy replacement.\n",
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
