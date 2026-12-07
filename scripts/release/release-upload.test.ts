import * as filesystem from "node:fs";
vi.mock("node:fs", { spy: true });
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sha256 } from "./manifest.js";
import {
  githubReleasePorts,
  limitWait,
  UPLOAD_INTERVAL_MS,
  uploadPreviewRelease,
  type ReleaseAsset,
  type ReleasePorts,
  type UploadResult,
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
    responses?: UploadResult[];
    stored?: (name: string) => Partial<ReleaseAsset> | undefined;
    reorder?: (assets: ReleaseAsset[]) => ReleaseAsset[];
  } = {},
) {
  const events: string[] = [];
  let assets = [...(options.assets ?? [])];
  const responses = [...(options.responses ?? [])];
  let nextId = 100;
  const ports: ReleasePorts = {
    tagExists: async (tag) => {
      events.push(`tag ${tag}`);
      return options.tag ?? true;
    },
    findRelease: async (tag) => {
      events.push(`find ${tag}`);
      return options.release;
    },
    createDraft: async (tag, title, notes) => {
      events.push(`create ${tag} ${title} ${notes}`);
      return { id: 7, draft: true };
    },
    listAssets: async (releaseId) => {
      events.push(`list ${String(releaseId)}`);
      return options.reorder?.(assets) ?? assets;
    },
    deleteAsset: async (assetId) => {
      events.push(`delete ${String(assetId)}`);
      assets = assets.filter((asset) => asset.id !== assetId);
    },
    upload: async (releaseId, name, content) => {
      events.push(`upload ${String(releaseId)} ${name} ${Buffer.from(content).toString()}`);
      const result = responses.shift() ?? { status: "uploaded" };
      const stored = options.stored === undefined ? {} : options.stored(name);
      if (result.status === "uploaded" && stored !== undefined) {
        nextId += 1;
        assets.push({ id: nextId, name, state: "uploaded", digest: digest(name), ...stored });
      }
      return result;
    },
    sleep: async (milliseconds) => {
      events.push(`sleep ${String(milliseconds)}`);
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
    `sleep ${String(UPLOAD_INTERVAL_MS)}`,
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
    "log Removing c from the draft.",
    "delete 4",
    "log Removing stale from the draft.",
    "delete 5",
    "log 1 files already uploaded, 2 to go.",
    "upload 3 b content b",
    "sleep 1000",
    "upload 3 c content c",
    "sleep 1000",
    "list 3",
  ]);
});

it("waits as GitHub asks, at least a doubling minute and at most an hour", async () => {
  const { ports, events } = fakeGithub({
    responses: [
      { status: "limited", waitSeconds: 5 },
      { status: "limited", waitSeconds: 90 },
      { status: "limited", waitSeconds: 7_200 },
      { status: "uploaded" },
      { status: "limited", waitSeconds: 0 },
    ],
  });
  await uploadPreviewRelease(ports, publication, version, "notes");
  expect(events.filter((event) => !event.startsWith("upload")).slice(5)).toEqual([
    "log GitHub limited uploads; waiting 60 s before a.",
    "sleep 60000",
    "log GitHub limited uploads; waiting 120 s before a.",
    "sleep 120000",
    "log GitHub limited uploads; waiting 3600 s before a.",
    "sleep 3600000",
    "sleep 1000",
    "log GitHub limited uploads; waiting 60 s before b.",
    "sleep 60000",
    "sleep 1000",
    "sleep 1000",
    "list 7",
  ]);
});

it("gives up after six limits in a row on one file", async () => {
  const limited: UploadResult = { status: "limited", waitSeconds: 1 };
  const { ports, events } = fakeGithub({ responses: Array.from({ length: 6 }, () => limited) });
  await expect(uploadPreviewRelease(ports, publication, version, "notes")).rejects.toThrow(
    "GitHub kept limiting the upload of a",
  );
  expect(events.filter((event) => event.startsWith("sleep"))).toEqual([
    "sleep 60000",
    "sleep 120000",
    "sleep 240000",
    "sleep 480000",
    "sleep 960000",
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

function fakeFetch(answers: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const request = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answer = answers.shift();
    if (answer === undefined) throw new Error(`Unexpected request ${url}`);
    return answer;
  };
  return { calls, request };
}

const api = "https://api.github.com/repos/owner/repo";
const headers = {
  accept: "application/vnd.github+json",
  authorization: "Bearer token",
  "x-github-api-version": "2022-11-28",
};

it("asks GitHub whether the tag exists", async () => {
  const { calls, request } = fakeFetch([response(200, {}), response(404, {})]);
  const github = githubReleasePorts("owner/repo", "token", request);
  expect(await github.tagExists("v1")).toBe(true);
  expect(await github.tagExists("v2")).toBe(false);
  expect(calls).toStrictEqual([
    { url: `${api}/git/ref/tags/v1`, init: { method: "GET", headers } },
    { url: `${api}/git/ref/tags/v2`, init: { method: "GET", headers } },
  ]);
  await expect(
    githubReleasePorts("owner/repo", "token", fakeFetch([response(500)]).request).tagExists("v3"),
  ).rejects.toThrow(`GitHub GET ${api}/git/ref/tags/v3 failed with 500`);
  expect(() => githubReleasePorts("not a repository", "token", request)).toThrow();
});

it("finds a release, drafts included, across pages", async () => {
  const full = Array.from({ length: 100 }, (_, index) => ({
    id: index,
    tag_name: `v0.${String(index)}`,
    draft: false,
  }));
  const { calls, request } = fakeFetch([
    response(200, full),
    response(200, [{ id: 501, tag_name: "v9", draft: true, extra: 1 }]),
    response(200, []),
  ]);
  const github = githubReleasePorts("owner/repo", "token", request);
  expect(await github.findRelease("v9")).toEqual({ id: 501, draft: true });
  expect(await github.findRelease("v10")).toBeUndefined();
  expect(calls.map((call) => call.url)).toEqual([
    `${api}/releases?per_page=100&page=1`,
    `${api}/releases?per_page=100&page=2`,
    `${api}/releases?per_page=100&page=1`,
  ]);
});

it("creates a draft prerelease that is never marked latest", async () => {
  const { calls, request } = fakeFetch([response(201, { id: 8, draft: true, extra: 1 })]);
  const github = githubReleasePorts("owner/repo", "token", request);
  expect(await github.createDraft("v1", "Marea 1", "Notes")).toEqual({ id: 8, draft: true });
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
  const { calls, request } = fakeFetch([response(200, [asset]), response(204)]);
  const github = githubReleasePorts("owner/repo", "token", request);
  expect(await github.listAssets(8)).toEqual([
    { id: 1, name: "a", state: "uploaded", digest: "sha256:x" },
  ]);
  await github.deleteAsset(1);
  expect(calls).toStrictEqual([
    { url: `${api}/releases/8/assets?per_page=100&page=1`, init: { method: "GET", headers } },
    { url: `${api}/releases/assets/1`, init: { method: "DELETE", headers } },
  ]);
});

it("uploads a file and tells a rate limit from a failure", async () => {
  const content = new Uint8Array([1, 2]);
  const { calls, request } = fakeFetch([
    response(201, {}),
    response(403, "You have exceeded a secondary rate limit."),
    response(429, "", { "retry-after": "30" }),
    response(403, "Resource not accessible by integration"),
    response(422, "already_exists"),
    response(503, "", { "retry-after": "5" }),
  ]);
  const github = githubReleasePorts("owner/repo", "token", request, () => 0);
  expect(await github.upload(8, "a b", content)).toEqual({ status: "uploaded" });
  expect(calls).toStrictEqual([
    {
      url: "https://uploads.github.com/repos/owner/repo/releases/8/assets?name=a%20b",
      init: {
        method: "POST",
        headers: { ...headers, "content-type": "application/octet-stream" },
        body: content,
      },
    },
  ]);
  expect(await github.upload(8, "a", content)).toEqual({ status: "limited", waitSeconds: 60 });
  expect(await github.upload(8, "a", content)).toEqual({ status: "limited", waitSeconds: 30 });
  await expect(github.upload(8, "a", content)).rejects.toThrow(
    "GitHub upload of a failed with 403",
  );
  await expect(github.upload(8, "a", content)).rejects.toThrow(
    "GitHub upload of a failed with 422",
  );
  await expect(github.upload(8, "a", content)).rejects.toThrow(
    "GitHub upload of a failed with 503",
  );
});

it("reads how long GitHub asks to wait", () => {
  const limit = (status: number, headers: Record<string, string>, body = "") =>
    limitWait(new Response(null, { status, headers }), body, 10_500);
  expect(limit(403, { "retry-after": "12" })).toBe(12);
  expect(limit(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "40" })).toBe(30);
  expect(limit(403, { "x-ratelimit-remaining": "1", "x-ratelimit-reset": "40" })).toBeUndefined();
  expect(limit(403, { "x-ratelimit-remaining": "0" })).toBeUndefined();
  expect(limit(429, {})).toBe(60);
  expect(limit(403, {}, "API RATE LIMIT exceeded")).toBe(60);
  expect(limit(403, {}, "Forbidden")).toBeUndefined();
});

it("uses the clock by default", async () => {
  const { request } = fakeFetch([
    response(403, "", { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "0" }),
  ]);
  const result = await githubReleasePorts("owner/repo", "token", request).upload(
    1,
    "a",
    new Uint8Array(),
  );
  expect(result.status).toBe("limited");
  expect(result.status === "limited" && result.waitSeconds < 0).toBe(true);
});
