import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { sha256 } from "./manifest.ts";
import { PROGRAM_NAMES, unknownProgramMessage } from "./program-role.ts";

const suffix = process.platform === "win32" ? ".exe" : "";

/**
 * A command per program that needs no installation and answers in a way only that program does,
 * so running a copy shows which program its name selected. Separate executables of older
 * releases answer the same.
 */
function probes(component, version, scratch) {
  const missing = join(scratch, "no-installation");
  if (component === "student")
    return {
      marea: { args: ["--version"], status: 0, stdout: `${version}\n` },
      "marea-install": {
        args: ["status", "student", "--root", missing],
        status: 0,
        stdout: "null\n",
      },
    };
  const status = ["--installation", missing, "installation", "status"];
  return {
    "marea-teacher": { args: ["--help"], status: 2, stderr: /^Usage: marea-teacher /u },
    "marea-admin": { args: status, status: 2, stderr: /^Invalid command or input\.$/mu },
    "marea-operations": {
      args: status,
      status: 5,
      stderr: /^Operator prerequisites are unavailable\.$/mu,
    },
    "marea-install": { args: ["status", "server", "--root", missing], status: 0, stdout: "null\n" },
  };
}

/** Runs every program of a release by its file name and checks that each one answers as itself. */
export function assertProgramRoles(release, component, version, scratch) {
  for (const [name, probe] of Object.entries(probes(component, version, scratch))) {
    const result = spawnSync(join(release, `${name}${suffix}`), probe.args, {
      cwd: scratch,
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, MAREA_STATE_HOME: join(scratch, "student-state") },
    });
    const output = `${name}: ${String(result.stdout)}${String(result.stderr)}`;
    assert.equal(result.status, probe.status, output);
    if (probe.stdout !== undefined) assert.equal(result.stdout, probe.stdout, output);
    if (probe.stderr !== undefined) assert.match(result.stderr, probe.stderr, output);
  }
}

/**
 * One executable per component: every program name is an independent regular file with the same
 * bytes, each name runs its own program, and any other name is refused with status 2.
 */
export function assertMulticallRelease(release, component, version, scratch) {
  const names = PROGRAM_NAMES[component].map((name) => `${name}${suffix}`);
  const digests = names.map((name) => {
    const status = lstatSync(join(release, name));
    assert.ok(
      status.isFile() && status.nlink === 1,
      `${name} must be a regular file with one link`,
    );
    return sha256(readFileSync(join(release, name)));
  });
  assert.equal(new Set(digests).size, 1, `${names.join(", ")} must hold the same executable`);
  assertProgramRoles(release, component, version, scratch);
  const renamed = join(scratch, `marea-renamed${suffix}`);
  copyFileSync(join(release, names[0]), renamed);
  const refused = spawnSync(renamed, ["--version"], { encoding: "utf8", timeout: 120_000 });
  // The copy keeps the installed read-only mode, so a later check could not replace it.
  rmSync(renamed, { force: true });
  assert.equal(refused.status, 2, refused.stderr);
  assert.equal(refused.stdout, "");
  assert.equal(refused.stderr, unknownProgramMessage(component, renamed));
}
