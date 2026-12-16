import { gzipSync } from "node:zlib";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { downloadPreview, type PreviewFetch } from "./preview-download.boundary.js";
import { sha256 } from "./manifest.js";

// One multicall program published under several names, plus one unrelated program.
const multicall = Buffer.alloc(8192, "multicall");
const cosign = Buffer.from("signature verifier");
const files = [
  { path: "marea", executable: true, sha256: sha256(multicall) },
  { path: "marea-install", executable: true, sha256: sha256(multicall) },
  { path: "cosign", executable: true, sha256: sha256(cosign) },
  { path: "share/marea-copy", executable: false, sha256: sha256(multicall) },
];

function fixture(reuse: Readonly<Record<string, string | Buffer>> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "marea-dedup-")));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const [source = root, destination = root] = ["reuse", "download"].map((name) =>
    mkdirSync(join(root, name), { recursive: true }),
  );
  for (const [name, bytes] of Object.entries(reuse)) writeFileSync(join(source, name), bytes);
  const manifest = {
    format: 1,
    version: "0.1.0-preview.56",
    component: "student",
    target: "linux-x64",
    bun: "1.4.2",
    opentui: "0.5.10",
    commit: "a".repeat(40),
    files,
  };
  const artifacts = new Map<string, Buffer>(
    [multicall, cosign].map((bytes) => [`sha256-${sha256(bytes)}.gz`, gzipSync(bytes)]),
  );
  const fetch = vi.fn<PreviewFetch>((url) => {
    if (url.endsWith(".manifest.json")) return Promise.resolve(Response.json(manifest));
    if (url.endsWith(".sigstore.json")) return Promise.resolve(new Response("signed bundle"));
    const body = artifacts.get(url.split("/").at(-1) ?? "");
    if (!body) throw new Error("Unexpected download");
    return Promise.resolve(new Response(new Uint8Array(body)));
  });
  const progress = { stage: vi.fn(), update: vi.fn() };
  const run = () =>
    downloadPreview(
      { format: 1, repository: "school/marea", component: "student", channel: "preview" },
      manifest.version,
      manifest.target,
      destination,
      { fetch, verify: vi.fn(), progress, reuseDirectory: source },
    );
  const artifactRequests = () =>
    fetch.mock.calls
      .map(([url]) => url.split("/").at(-1))
      .filter((name) => name?.startsWith("sha256-"));
  return { destination, artifacts, fetch, progress, run, artifactRequests };
}

function expectIndependentCopies(destination: string) {
  const inodes = new Set<number>();
  for (const file of files) {
    const path = join(destination, file.path);
    const status = lstatSync(path);
    expect(status.isFile()).toBe(true);
    expect(status.nlink).toBe(1);
    expect(status.mode & 0o777).toBe(file.executable ? 0o700 : 0o600);
    expect(sha256(readFileSync(path))).toBe(file.sha256);
    inodes.add(status.ino);
  }
  expect(inodes.size).toBe(files.length);
}

it("downloads each content hash once and writes every listed name as an independent file", async () => {
  const f = fixture();
  await f.run();
  expect(f.artifactRequests()).toEqual([
    `sha256-${sha256(multicall)}.gz`,
    `sha256-${sha256(cosign)}.gz`,
  ]);
  expectIndependentCopies(f.destination);
  writeFileSync(join(f.destination, "marea"), "changed after download");
  expect(readFileSync(join(f.destination, "marea-install"))).toEqual(multicall);
  expect(f.progress.stage).toHaveBeenCalledWith(
    "Archivos verificados: 4; descargados: 2; reutilizados: 2; 0.0 MiB recibidos en total.",
  );
});

it("reuses a bootstrap or retained copy found under any name with the same hash", async () => {
  const f = fixture({ "marea-install": multicall, cosign: "damaged cache" });
  await f.run();
  expect(f.artifactRequests()).toEqual([`sha256-${sha256(cosign)}.gz`]);
  expectIndependentCopies(f.destination);
  expect(f.progress.stage).toHaveBeenCalledWith(
    "Archivos verificados: 4; descargados: 1; reutilizados: 3; 0.0 MiB recibidos en total.",
  );
});

it("never trusts an earlier copy that changed after it was written", async () => {
  const f = fixture();
  f.progress.update.mockImplementation((message: string) => {
    if (message.startsWith("Preparando archivos 1/4"))
      writeFileSync(join(f.destination, "marea"), "tampered after verification");
  });
  await f.run();
  expect(f.artifactRequests()).toEqual([
    `sha256-${sha256(multicall)}.gz`,
    `sha256-${sha256(multicall)}.gz`,
    `sha256-${sha256(cosign)}.gz`,
  ]);
  expect(readFileSync(join(f.destination, "marea-install"))).toEqual(multicall);
  expect(readFileSync(join(f.destination, "share/marea-copy"))).toEqual(multicall);
});

it("fails closed once when the shared content does not match its hash", async () => {
  const f = fixture();
  f.artifacts.set(`sha256-${sha256(multicall)}.gz`, gzipSync("tampered"));
  await expect(f.run()).rejects.toThrow("Release checksum or total size mismatch");
  expect(f.artifactRequests()).toEqual([`sha256-${sha256(multicall)}.gz`]);
  expect(() => lstatSync(join(f.destination, "marea"))).toThrow();
});
