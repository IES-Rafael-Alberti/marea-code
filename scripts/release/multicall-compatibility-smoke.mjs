// Published releases with separate executables must accept a multicall candidate: the installer
// of each given published preview installs that preview, then updates it to the candidate with its
// own verification (signed inventory, regular single-link files) and copy rules. Every program of
// the candidate must then run under its name; selecting the retained published release again and
// returning to the candidate must leave both runnable.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { securePrivatePath } from "@marea/private-filesystem";
import { teacherHostInstallation } from "../../apps/teacher-server/src/platform/teacher-host/teacher-host.fixture.ts";
import { writeActivePointer } from "./active-pointer.ts";
import { verifySignature } from "./install.boundary.ts";
import { manifestSchema, signingIdentity } from "./manifest.ts";
import { assertMulticallRelease, assertProgramRoles } from "./multicall-smoke.mjs";
import { downloadPreview } from "./preview-download.boundary.ts";

const [candidateArgument, ...published] = process.argv.slice(2);
if (candidateArgument === undefined || published.length === 0)
  throw new Error(
    "Usage: bun scripts/release/multicall-compatibility-smoke.mjs <candidate> <published-version>...",
  );
const candidate = realpathSync(resolve(candidateArgument));
const manifest = manifestSchema.parse(
  JSON.parse(readFileSync(join(candidate, "manifest.json"), "utf8")),
);
const repository = process.env.GITHUB_REPOSITORY;
const ref = process.env.GITHUB_REF;
assert.ok(repository && ref, "The candidate is verified with the signing CI workflow identity");
const suffix = process.platform === "win32" ? ".exe" : "";
const platform = `${process.platform}-${process.arch}`;
const component = manifest.component;

function run(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8", timeout: 300_000 });
  assert.equal(result.status, 0, `${binary} ${args.join(" ")}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

/** Selects a retained release exactly as an activation does: `active.json`, then its mirror. */
function select(programs, current, previous) {
  const pointer = join(programs, `.active-${randomUUID()}.json`);
  writeFileSync(pointer, JSON.stringify({ current, previous }), { flag: "wx", mode: 0o600 });
  renameSync(pointer, join(programs, "active.json"));
  writeActivePointer(programs, current);
}

async function fromPublished(version) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "marea-multicall-compatibility-")));
  securePrivatePath(scratch, 0o700);
  const state = component === "server" ? teacherHostInstallation({ teacher: false }) : null;
  try {
    // The published release, downloaded and verified against its own tag's signing identity.
    const source = join(scratch, "published");
    mkdirSync(source, { mode: 0o700 });
    await downloadPreview(
      { format: 1, repository, component, channel: "preview" },
      version,
      platform,
      source,
      {
        fetch: globalThis.fetch,
        verify: (inventory, bundle) => {
          verifySignature(inventory, bundle, signingIdentity(repository, `refs/tags/v${version}`));
        },
      },
    );
    const installer = join(source, `marea-install${suffix}`);
    const programs = join(scratch, "programs");
    const stateArgs = state ? ["--installation", state.root] : [];
    const request = (action, from, selected, selectedRef) => [
      action,
      component,
      "--root",
      programs,
      "--source",
      from,
      "--version",
      selected,
      "--repository",
      repository,
      "--ref",
      selectedRef,
      ...stateArgs,
    ];
    const status = () => JSON.parse(run(installer, ["status", component, "--root", programs]));
    const old = `${component}-${version}`;
    const next = `${component}-${manifest.version}`;
    run(installer, request("install", source, version, `refs/tags/v${version}`));
    assert.deepEqual(status(), { current: old, previous: null });
    assertProgramRoles(join(programs, old), component, version, scratch);

    // The published installer updates to the candidate with its own rules.
    run(installer, request("update", candidate, manifest.version, ref));
    assert.deepEqual(status(), { current: next, previous: old });
    assertMulticallRelease(join(programs, next), component, manifest.version, scratch);

    // Back to the retained published release, then forward to the retained candidate.
    select(programs, old, next);
    assertProgramRoles(join(programs, old), component, version, scratch);
    select(programs, next, old);
    const installed = join(programs, next, `marea-install${suffix}`);
    assert.deepEqual(JSON.parse(run(installed, ["status", component, "--root", programs])), {
      current: next,
      previous: old,
    });
    assertMulticallRelease(join(programs, next), component, manifest.version, scratch);
    process.stdout.write(
      `${JSON.stringify({ component, platform, from: version, to: manifest.version, update: "passed", roles: "passed", rollback: "passed", forward: "passed" })}\n`,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    if (state) rmSync(state.root, { recursive: true, force: true });
  }
}

for (const version of published) await fromPublished(version);
