import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";
import { downloadPreview } from "./preview-download.boundary.ts";
import { verifyFiles } from "./files.boundary.ts";
import { verifySignature } from "./install.boundary.ts";
import { manifestSchema } from "./manifest.ts";
import { PROGRAM_NAMES } from "./program-role.ts";
import { verifySlowTransfer } from "./preview-slow-transfer-smoke.mjs";

// Exercise the real native inventory and verifier with compressed transport and cache misses.
const source = realpathSync(resolve(process.argv[2]));
const manifest = manifestSchema.parse(
  JSON.parse(readFileSync(join(source, "manifest.json"), "utf8")),
);
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "marea-native-transfer-")));
const suffix = process.platform === "win32" ? ".exe" : "";
const programs = [`marea-install${suffix}`, `cosign${suffix}`];
const files = new Map(manifest.files.map((file) => [`sha256-${file.sha256}.gz`, file]));
// Identical contents listed under several names are downloaded and reused once per hash.
const digest = (path) => manifest.files.find((file) => file.path === path)?.sha256;
const bootstrapped = new Set(programs.map(digest));
// Every program name holds the one component executable, so the bootstrap installer supplies all.
assert.equal(
  new Set(PROGRAM_NAMES[manifest.component].map((name) => digest(`${name}${suffix}`))).size,
  1,
  "Every program name must hold the same executable",
);
const missing = new Set(
  manifest.files.map((file) => file.sha256).filter((hash) => !bootstrapped.has(hash)),
);
const repository = process.env.GITHUB_REPOSITORY ?? "IES-Rafael-Alberti/marea-code";
const settings = { format: 1, repository, component: manifest.component, channel: "preview" };
let requested = [];
let transferred = 0;
const fetch = async (url) => {
  const name = new globalThis.URL(url).pathname.split("/").at(-1);
  if (name.endsWith(".manifest.json"))
    return new globalThis.Response(readFileSync(join(source, "manifest.json")));
  if (name.endsWith(".sigstore.json"))
    return new globalThis.Response(readFileSync(join(source, "manifest.sigstore.json")));
  assert.ok(files.has(name), `Unexpected raw download: ${name}`);
  requested.push(files.get(name).sha256);
  const body = gzipSync(readFileSync(join(source, files.get(name).path)));
  transferred += body.length;
  return new globalThis.Response(body);
};
const verify = (inventory, bundle, identity) =>
  verifySignature(inventory, bundle, identity, join(source, `cosign${suffix}`));
async function download(name, reuseDirectory) {
  const destination = join(scratch, name);
  mkdirSync(destination, { mode: 0o700 });
  requested = [];
  await downloadPreview(settings, manifest.version, manifest.target, destination, {
    fetch,
    verify,
    reuseDirectory,
  });
  verifyFiles(destination, manifest);
  return destination;
}
try {
  // Preserve the platform's original temporary base, including macOS's /var alias.
  const bootstrap = join(tmpdir(), basename(scratch), "bootstrap");
  mkdirSync(bootstrap);
  for (const name of programs) {
    cpSync(join(source, name), join(bootstrap, name));
    transferred += gzipSync(readFileSync(join(source, name))).length;
  }
  const installed = await download("fresh", bootstrap);
  assert.deepEqual(requested.toSorted(), [...missing].toSorted());
  for (const hash of bootstrapped)
    assert.ok(!requested.includes(hash), "Bootstrap download repeated");
  const initialBytes = transferred;
  const unchanged = await download("unchanged", installed);
  assert.deepEqual(requested, [], "Unchanged files must not be downloaded again");
  writeFileSync(join(unchanged, programs[0]), "damaged cached installer");
  await download("repaired", unchanged);
  const shared = manifest.files.some(
    (file) => file.path !== programs[0] && file.sha256 === digest(programs[0]),
  );
  assert.deepEqual(
    requested,
    shared ? [] : [digest(programs[0])],
    "Only a damaged artifact without another verified copy needs downloading",
  );
  const slowDestination = join(scratch, "slow-network");
  mkdirSync(slowDestination, { mode: 0o700 });
  const application = manifest.files.find(
    (file) => file.path === `marea${suffix}` || file.path === `marea-teacher${suffix}`,
  );
  assert.ok(application, "Native application must be present in the signed inventory");
  await verifySlowTransfer(
    { ...settings, version: manifest.version, target: manifest.target },
    slowDestination,
    { fetch, verify },
    `sha256-${application.sha256}.gz`,
  );
  verifyFiles(slowDestination, manifest);
  process.stdout.write(
    "Real HTTP: signed native inventory downloaded with a 36-second application transfer; stalled transfer aborted.\n",
  );
  process.stdout.write(
    `Native ${manifest.component}: compressed installation ${(initialBytes / 1048576).toFixed(1)} MiB; bootstrap reused, unchanged update downloaded 0 artifacts, damaged cache repaired.\n`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
