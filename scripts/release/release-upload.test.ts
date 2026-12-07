import * as filesystem from "node:fs";
vi.mock("node:fs", { spy: true });
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sha256 } from "./manifest.js";
import {
  backoffSeconds,
  githubReleasePorts,
  limitWait,
  REQUEST_INTERVAL_MS,
  uploadPreviewRelease,
  type ReleaseAsset,
  type ReleasePorts,
} from "./release-upload.js";

const version = "0.1.0-preview.9";
let publication: string;
beforeEach(() => {
  publication = realpathSync(mkdtempSync(join(tmpdir(), "marea-upload-")));
  for (const name of ["b", "a", "c"]) writeFileSync(join(publication, name), `content ${name}`);
});
afterEach(() => {
  rmSync(publication, { recursive: true, force: true });
});

const digest = (name: string) => `sha256:${sha256(Buffer.from(`content ${name}`))}`;

function fakeGithub(
  options: {
    tag?: boolean;
    release?: { id: number; draft: boolean };
    assets?: ReleaseAsset[];
    stored?: (name: string) => Partial<ReleaseAsset> | undefined;
    reorder?: (assets: ReleaseAsset[]) => ReleaseAsset[];
  } = {},
) {
  const events: string[] = [];
  let assets = [...(options.assets ?? [])];
  let nextId = 100;
  const ports: ReleasePorts = {
    tagExists: (tag) => {
      events.push(`tag ${tag}`);
      return Promise.resolve(options.tag ?? true);
    },
    findRelease: (tag) => {
      events.push(`find ${tag}`);
      return Promise.resolve(options.release);
    },
    createDraft: (tag, title, notes) => {
      events.push(`create ${tag} ${title} ${notes}`);
      return Promise.resolve({ id: 7, draft: true });
    },
    listAssets: (releaseId) => {
      events.push(`list ${String(releaseId)}`);
      return Promise.resolve(options.reorder?.(assets) ?? assets);
    },
    deleteAsset: (assetId) => {
      events.push(`delete ${String(assetId)}`);
      assets = assets.filter((asset) => asset.id !== assetId);
      return Promise.resolve();
    },
    upload: (releaseId, name, content) => {
      events.push(`upload ${String(releaseId)} ${name} ${Buffer.from(content).toString()}`);
      const stored = options.stored === undefined ? {} : options.stored(name);
      if (stored !== undefined) {
        nextId += 1;
        assets.push({ id: nextId, name, state: "uploaded", digest: digest(name), ...stored });
      }
      return Promise.resolve();
    },
    sleep: (milliseconds) => {
      events.push(`sleep ${String(milliseconds)}`);
      return Promise.resolve();
    },
    log: (line) => {
      events.push(`log ${line}`);
    },
  };
  return { ports, events };
}

it("creates a draft and uploads every file, one a second, in name order", async () => {
  const { ports, events } = fakeGithub();
  await uploadPreviewRelease(ports, publication, version, "notes");
  expect(events).toEqual([
    "tag v0.1.0-preview.9",
    "find v0.1.0-preview.9",
    "create v0.1.0-preview.9 Marea 0.1.0-preview.9 notes",
    "list 7",
    "log 0 files already uploaded, 3 to go.",
    "upload 7 a content a",
    `sleep ${String(REQUEST_INTERVAL_MS)}`,
    "upload 7 b content b",
    "sleep 1000",
    "upload 7 c content c",
    "sleep 1000",
    "list 7",
  ]);
});

it("keeps matching uploads of an existing draft and replaces the rest", async () => {
  const { ports, events } = fakeGithub({
    release: { id: 3, draft: true },
    assets: [
      { id: 1, name: "a", state: "uploaded", digest: digest("a") },
      { id: 2, name: "b", state: "uploaded", digest: digest("other") },
      { id: 4, name: "c", state: "starter", digest: digest("c") },
      { id: 5, name: "stale", state: "uploaded", digest: digest("stale") },
    ],
  });
  await uploadPreviewRelease(ports, publication, version, "notes");
  expect(events).toEqual([
    "tag v0.1.0-preview.9",
    "find v0.1.0-preview.9",
    "list 3",
    "log Removing b from the draft.",
    "delete 2",
    "sleep 1000",
    "log Removing c from the draft.",
    "delete 4",
    "sleep 1000",
    "log Removing stale from the draft.",
    "delete 5",
    "sleep 1000",
    "log 1 files already uploaded, 2 to go.",
    "upload 3 b content b",
    "sleep 1000",
    "upload 3 c content c",
    "sleep 1000",
    "list 3",
  ]);
});

it("refuses a missing tag, a published release and an invalid version", async () => {
  await expect(
    uploadPreviewRelease(fakeGithub({ tag: false }).ports, publication, version, "notes"),
  ).rejects.toThrow("Tag v0.1.0-preview.9 does not exist");
  const published = fakeGithub({ release: { id: 3, draft: false } });
  await expect(
    uploadPreviewRelease(published.ports, publication, version, "notes"),
  ).rejects.toThrow("Release v0.1.0-preview.9 is already published");
  expect(published.events).toEqual(["tag v0.1.0-preview.9", "find v0.1.0-preview.9"]);
  await expect(
    uploadPreviewRelease(fakeGithub().ports, publication, "1.0.0", "notes"),
  ).rejects.toThrow();
});

it("fails when the draft does not end up holding exactly the publication", async () => {
  const broken = [
    () => undefined,
    () => ({ state: "starter" }),
    () => ({ digest: digest("other") }),
  ];
  for (const stored of broken) {
    const github = fakeGithub({ stored: (name) => (name === "b" ? stored() : {}) });
    await expect(uploadPreviewRelease(github.ports, publication, version, "notes")).rejects.toThrow(
      "The draft release v0.1.0-preview.9 does not hold exactly the publication",
    );
  }
  const extra = { id: 9, name: "extra", state: "uploaded", digest: digest("extra") };
  const grown = fakeGithub({
    reorder: (assets) => (assets.length === 3 ? [...assets, extra] : assets),
  });
  await expect(uploadPreviewRelease(grown.ports, publication, version, "notes")).rejects.toThrow(
    "does not hold exactly the publication",
  );
});

it("accepts the final listing in any order and uploads in name order", async () => {
  vi.mocked(filesystem.readdirSync).mockReturnValueOnce(["c", "a", "b"] as never);
  const { ports, events } = fakeGithub({ reorder: (assets) => [...assets].reverse() });
  await uploadPreviewRelease(ports, publication, version, "notes");
  expect(events.filter((event) => event.startsWith("upload"))).toEqual([
    "upload 7 a content a",
    "upload 7 b content b",
    "upload 7 c content c",
  ]);
});

function response(status: number, body: unknown = "", headers: Record<string, string> = {}) {
  return new Response(
    status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body),
    { status, headers },
  );
}

function fakeFetch(answers: (Response | Error)[], now?: () => number) {
  const calls: { url: string; init: RequestInit }[] = [];
  const events: string[] = [];
  const request = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answer = answers.shift();
    if (answer === undefined) return Promise.reject(new Error(`Unexpected request ${url}`));
    return answer instanceof Response ? Promise.resolve(answer) : Promise.reject(answer);
  };
  const sleep = (milliseconds: number) => {
    events.push(`sleep ${String(milliseconds)}`);
    return Promise.resolve();
  };
  const log = (line: string) => {
    events.push(`log ${line}`);
  };
  const github = githubReleasePorts("owner/repo", "token", request, sleep, log, now);
  return { calls, events, github };
}

const api = "https://api.github.com/repos/owner/repo";
const uploads = "https://uploads.github.com/repos/owner/repo/releases/8/assets?name=";
const headers = {
  accept: "application/vnd.github+json",
  authorization: "Bearer token",
  "x-github-api-version": "2022-11-28",
};
const binary = { ...headers, "content-type": "application/octet-stream" };

it("asks GitHub whether the tag exists", async () => {
  const { calls, github } = fakeFetch([response(200, {}), response(404, {})]);
  expect(await github.tagExists("v1")).toBe(true);
  expect(await github.tagExists("v2")).toBe(false);
  expect(calls).toStrictEqual([
    { url: `${api}/git/ref/tags/v1`, init: { method: "GET", headers } },
    { url: `${api}/git/ref/tags/v2`, init: { method: "GET", headers } },
  ]);
  expect(() =>
    githubReleasePorts("not a repository", "token", vi.fn(), vi.fn(), vi.fn()),
  ).toThrow();
});

it("finds a release, drafts included, in small pages that stop once it turns up", async () => {
  const page = (first: number) =>
    Array.from({ length: 10 }, (_, index) => ({
      id: first + index,
      tag_name: `v${String(first + index)}`,
      draft: false,
    }));
  const second = page(10).map((release) =>
    release.tag_name === "v13" ? { ...release, draft: true, extra: 1 } : release,
  );
  const { calls, github } = fakeFetch([
    response(200, page(0)),
    response(200, second),
    response(200, page(0)),
    response(200, []),
  ]);
  expect(await github.findRelease("v13")).toStrictEqual({ id: 13, draft: true });
  expect(await github.findRelease("v99")).toBeUndefined();
  expect(calls.map((call) => call.url)).toEqual([
    `${api}/releases?per_page=10&page=1`,
    `${api}/releases?per_page=10&page=2`,
    `${api}/releases?per_page=10&page=1`,
    `${api}/releases?per_page=10&page=2`,
  ]);
});

it("lists every page of assets", async () => {
  const full = Array.from({ length: 100 }, (_, index) => ({
    id: index,
    name: `f${String(index)}`,
    state: "uploaded",
    digest: null,
  }));
  const { calls, github } = fakeFetch([response(200, full), response(200, [])]);
  expect(await github.listAssets(8)).toHaveLength(100);
  expect(calls.map((call) => call.url)).toEqual([
    `${api}/releases/8/assets?per_page=100&page=1`,
    `${api}/releases/8/assets?per_page=100&page=2`,
  ]);
});

it("retries a response lost while it is read", async () => {
  const lost = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new Error("socket closed"));
      },
    }),
    { status: 200 },
  );
  const { events, github } = fakeFetch([lost, response(200, [])]);
  expect(await github.findRelease("v1")).toBeUndefined();
  expect(events).toEqual([
    `log GitHub GET ${api}/releases?per_page=10&page=1 failed (Error: socket closed); retrying.`,
    "sleep 10000",
  ]);
});

it("creates a draft prerelease that is never marked latest", async () => {
  const { calls, github } = fakeFetch([response(201, { id: 8, draft: true, extra: 1 })]);
  expect(await github.createDraft("v1", "Marea 1", "Notes")).toStrictEqual({ id: 8, draft: true });
  expect(calls).toStrictEqual([
    {
      url: `${api}/releases`,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({
          tag_name: "v1",
          name: "Marea 1",
          body: "Notes",
          draft: true,
          prerelease: true,
          make_latest: "false",
        }),
      },
    },
  ]);
});

it("lists and deletes assets", async () => {
  const asset = { id: 1, name: "a", state: "uploaded", digest: "sha256:x", size: 3 };
  const { calls, github } = fakeFetch([response(200, [asset]), response(204)]);
  expect(await github.listAssets(8)).toStrictEqual([
    { id: 1, name: "a", state: "uploaded", digest: "sha256:x" },
  ]);
  await github.deleteAsset(1);
  expect(calls).toStrictEqual([
    { url: `${api}/releases/8/assets?per_page=100&page=1`, init: { method: "GET", headers } },
    { url: `${api}/releases/assets/1`, init: { method: "DELETE", headers } },
  ]);
});

it("uploads a file as bytes", async () => {
  const content = new Uint8Array([1, 2]);
  const { calls, events, github } = fakeFetch([response(201, {})]);
  await github.upload(8, "a b", content);
  expect(calls).toStrictEqual([
    { url: `${uploads}a%20b`, init: { method: "POST", headers: binary, body: content } },
  ]);
  expect(events).toEqual([]);
});

it("replaces an incomplete asset left by a failed attempt", async () => {
  const content = new Uint8Array([1]);
  const { calls, events, github } = fakeFetch([
    response(422, "already_exists"),
    response(200, [
      { id: 4, name: "b", state: "uploaded", digest: null },
      { id: 5, name: "a", state: "starter", digest: null },
    ]),
    response(204),
    response(201, {}),
  ]);
  await github.upload(8, "a", content);
  expect(calls.map((call) => `${String(call.init.method)} ${call.url}`)).toEqual([
    `POST ${uploads}a`,
    `GET ${api}/releases/8/assets?per_page=100&page=1`,
    `DELETE ${api}/releases/assets/5`,
    `POST ${uploads}a`,
  ]);
  expect(calls[3]?.init).toStrictEqual({ method: "POST", headers: binary, body: content });
  expect(events).toEqual(["log Replacing the incomplete a."]);
  const refused = fakeFetch([response(422, "invalid"), response(200, [])]);
  await expect(refused.github.upload(8, "a", content)).rejects.toThrow(
    "GitHub refused the upload of a",
  );
  const twice = fakeFetch([
    response(422, ""),
    response(200, [{ id: 5, name: "a", state: "starter", digest: null }]),
    response(204),
    response(422, ""),
  ]);
  await expect(twice.github.upload(8, "a", content)).rejects.toThrow(
    `GitHub POST ${uploads}a failed with 422`,
  );
});

it("waits out rate limits as GitHub asks, doubling at least a minute up to an hour", async () => {
  const { events, github } = fakeFetch(
    [
      response(403, "You have exceeded a secondary rate limit."),
      response(429, "", { "retry-after": "130" }),
      response(403, "", { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "7300" }),
      response(204),
    ],
    () => 100_000,
  );
  await github.deleteAsset(1);
  const url = `${api}/releases/assets/1`;
  expect(events).toEqual([
    `log GitHub limited requests; waiting 60 s before DELETE ${url}.`,
    "sleep 60000",
    `log GitHub limited requests; waiting 130 s before DELETE ${url}.`,
    "sleep 130000",
    `log GitHub limited requests; waiting 3600 s before DELETE ${url}.`,
    "sleep 3600000",
  ]);
});

it("gives up after seven rate limits on one request", async () => {
  const limited = () => response(429);
  const { events, github } = fakeFetch(Array.from({ length: 7 }, limited));
  await expect(github.tagExists("v1")).rejects.toThrow(
    `GitHub kept limiting GET ${api}/git/ref/tags/v1`,
  );
  expect(events.filter((event) => event.startsWith("sleep"))).toEqual([
    "sleep 60000",
    "sleep 120000",
    "sleep 240000",
    "sleep 480000",
    "sleep 960000",
    "sleep 1920000",
  ]);
});

it("retries server errors and lost connections, three attempts in all", async () => {
  const url = `${api}/git/ref/tags/v1`;
  const recovering = fakeFetch([new Error("socket closed"), response(502), response(200, {})]);
  expect(await recovering.github.tagExists("v1")).toBe(true);
  expect(recovering.events).toEqual([
    `log GitHub GET ${url} failed (Error: socket closed); retrying.`,
    "sleep 10000",
    `log GitHub GET ${url} failed (502); retrying.`,
    "sleep 10000",
  ]);
  const failing = fakeFetch([response(500), new Error("reset"), response(503)]);
  await expect(failing.github.tagExists("v1")).rejects.toThrow(
    `GitHub GET ${url} kept failing: 503`,
  );
  expect(failing.events).toContain(`log GitHub GET ${url} failed (Error: reset); retrying.`);
});

it("fails at once on a refusal that is not a rate limit", async () => {
  const forbidden = fakeFetch([response(403, "Resource not accessible by integration")]);
  await expect(forbidden.github.deleteAsset(1)).rejects.toThrow(
    `GitHub DELETE ${api}/releases/assets/1 failed with 403`,
  );
  const missing = fakeFetch([response(404)]);
  await expect(missing.github.deleteAsset(1)).rejects.toThrow("failed with 404");
  expect(missing.events).toEqual([]);
});

it("reads how long GitHub asks to wait", () => {
  const limit = (status: number, headers: Record<string, string>, body = "") =>
    limitWait(new Response(null, { status, headers }), body, 10_500);
  expect(limit(403, { "retry-after": "12" })).toBe(12);
  expect(limit(403, { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" })).toBe(60);
  expect(limit(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "40" })).toBe(30);
  expect(limit(403, { "x-ratelimit-remaining": "1", "x-ratelimit-reset": "40" })).toBeUndefined();
  expect(limit(403, { "x-ratelimit-remaining": "0" })).toBeUndefined();
  expect(limit(429, {})).toBe(60);
  expect(limit(403, {}, "API RATE LIMIT exceeded")).toBe(60);
  expect(limit(403, {}, "Forbidden")).toBeUndefined();
});

it("waits at least a doubling minute and at most an hour", () => {
  expect(backoffSeconds(5, 1)).toBe(60);
  expect(backoffSeconds(90, 1)).toBe(90);
  expect(backoffSeconds(5, 2)).toBe(120);
  expect(backoffSeconds(5, 7)).toBe(3_600);
  expect(backoffSeconds(7_200, 1)).toBe(3_600);
});

it("uses the clock by default", async () => {
  const sleep = vi.fn(() => Promise.resolve());
  const answers = [
    response(403, "", { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "0" }),
    response(204),
  ];
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  for (const answer of answers) request.mockResolvedValueOnce(answer);
  await githubReleasePorts("owner/repo", "token", request, sleep, vi.fn()).deleteAsset(1);
  expect(sleep).toHaveBeenCalledWith(60_000);
});
