import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "./manifest.js";
import { previewVersion, repositoryName } from "./preview-channel.js";

export type ReleaseAsset = { id: number; name: string; state: string; digest: string | null };
export type Release = { id: number; draft: boolean };
export type UploadResult = { status: "uploaded" } | { status: "limited"; waitSeconds: number };

/** What publishing needs from GitHub, so a test can stand in for it. */
export interface ReleasePorts {
  tagExists(tag: string): Promise<boolean>;
  findRelease(tag: string): Promise<Release | undefined>;
  createDraft(tag: string, title: string, notes: string): Promise<Release>;
  listAssets(releaseId: number): Promise<ReleaseAsset[]>;
  deleteAsset(assetId: number): Promise<void>;
  upload(releaseId: number, name: string, content: Uint8Array): Promise<UploadResult>;
  sleep(milliseconds: number): Promise<void>;
  log(line: string): void;
}

/** One upload a second stays below GitHub's 80 content-creating requests a minute. */
export const UPLOAD_INTERVAL_MS = 1_000;
const MINIMUM_WAIT_SECONDS = 60;
const MAXIMUM_WAIT_SECONDS = 3_600;
/** Consecutive limits on one asset; their waits add up to more than an hour. */
const MAXIMUM_LIMITS = 6;

function digests(publication: string): Map<string, string> {
  return new Map(
    readdirSync(publication)
      .sort()
      .map((name) => [name, `sha256:${sha256(readFileSync(join(publication, name)))}`]),
  );
}

async function uploadOne(
  ports: ReleasePorts,
  releaseId: number,
  publication: string,
  name: string,
): Promise<void> {
  for (let limits = 1; ; limits += 1) {
    const result = await ports.upload(releaseId, name, readFileSync(join(publication, name)));
    if (result.status === "uploaded") return;
    if (limits === MAXIMUM_LIMITS) throw new Error(`GitHub kept limiting the upload of ${name}`);
    const seconds = Math.min(
      Math.max(result.waitSeconds, MINIMUM_WAIT_SECONDS * 2 ** (limits - 1)),
      MAXIMUM_WAIT_SECONDS,
    );
    ports.log(`GitHub limited uploads; waiting ${String(seconds)} s before ${name}.`);
    await ports.sleep(seconds * 1_000);
  }
}

/**
 * Leaves a draft release holding exactly the files of `publication`. A run that stops halfway can
 * run again: files already uploaded with the same content are kept, other files are replaced or
 * removed, and a published release is never touched.
 */
export async function uploadPreviewRelease(
  ports: ReleasePorts,
  publication: string,
  version: string,
  notes: string,
): Promise<void> {
  previewVersion.parse(version);
  const tag = `v${version}`;
  if (!(await ports.tagExists(tag))) throw new Error(`Tag ${tag} does not exist`);
  const existing = await ports.findRelease(tag);
  if (existing?.draft === false) throw new Error(`Release ${tag} is already published`);
  const release = existing ?? (await ports.createDraft(tag, `Marea ${version}`, notes));
  const expected = digests(publication);
  const pending = new Set(expected.keys());
  for (const asset of await ports.listAssets(release.id)) {
    if (asset.state === "uploaded" && asset.digest === expected.get(asset.name))
      pending.delete(asset.name);
    else {
      ports.log(`Removing ${asset.name} from the draft.`);
      await ports.deleteAsset(asset.id);
    }
  }
  ports.log(
    `${String(expected.size - pending.size)} files already uploaded, ${String(pending.size)} to go.`,
  );
  for (const name of pending) {
    await uploadOne(ports, release.id, publication, name);
    await ports.sleep(UPLOAD_INTERVAL_MS);
  }
  const held = (await ports.listAssets(release.id))
    .filter((asset) => asset.state === "uploaded" && asset.digest === expected.get(asset.name))
    .map((asset) => asset.name)
    .sort();
  if (JSON.stringify(held) !== JSON.stringify([...expected.keys()]))
    throw new Error(`The draft release ${tag} does not hold exactly the publication`);
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Seconds GitHub asks to wait, or undefined when the refusal is not a rate limit. */
export function limitWait(response: Response, body: string, now: number): number | undefined {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter !== null) return Number(retryAfter);
  const reset = response.headers.get("x-ratelimit-reset");
  if (response.headers.get("x-ratelimit-remaining") === "0" && reset !== null)
    return Math.ceil(Number(reset) - now / 1_000);
  if (response.status === 429 || /rate limit/iu.test(body)) return MINIMUM_WAIT_SECONDS;
  return undefined;
}

/** GitHub's REST API through `fetch`, with the workflow's token. */
export function githubReleasePorts(
  repository: string,
  token: string,
  request: Fetch,
  now: () => number = Date.now,
): Pick<ReleasePorts, Exclude<keyof ReleasePorts, "sleep" | "log">> {
  repositoryName.parse(repository);
  const api = `https://api.github.com/repos/${repository}`;
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": "2022-11-28",
  };
  async function call(method: string, url: string, expected: number[], body?: unknown) {
    const response = await request(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!expected.includes(response.status))
      throw new Error(`GitHub ${method} ${url} failed with ${String(response.status)}`);
    return response;
  }
  async function pages<T>(url: string): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; ; page += 1) {
      const items = (await (
        await call("GET", `${url}?per_page=100&page=${String(page)}`, [200])
      ).json()) as T[];
      all.push(...items);
      if (items.length < 100) return all;
    }
  }
  return {
    async tagExists(tag) {
      const response = await call("GET", `${api}/git/ref/tags/${tag}`, [200, 404]);
      return response.status === 200;
    },
    async findRelease(tag) {
      const releases = await pages<Release & { tag_name: string }>(`${api}/releases`);
      const release = releases.find((candidate) => candidate.tag_name === tag);
      return release === undefined ? undefined : { id: release.id, draft: release.draft };
    },
    async createDraft(tag, title, notes) {
      const response = await call("POST", `${api}/releases`, [201], {
        tag_name: tag,
        name: title,
        body: notes,
        draft: true,
        prerelease: true,
        make_latest: "false",
      });
      const release = (await response.json()) as Release;
      return { id: release.id, draft: release.draft };
    },
    async listAssets(releaseId) {
      const assets = await pages<ReleaseAsset>(`${api}/releases/${String(releaseId)}/assets`);
      return assets.map(({ id, name, state, digest }) => ({ id, name, state, digest }));
    },
    async deleteAsset(assetId) {
      await call("DELETE", `${api}/releases/assets/${String(assetId)}`, [204]);
    },
    async upload(releaseId, name, content) {
      const url = `https://uploads.github.com/repos/${repository}/releases/${String(releaseId)}/assets?name=${encodeURIComponent(name)}`;
      const response = await request(url, {
        method: "POST",
        headers: { ...headers, "content-type": "application/octet-stream" },
        body: content,
      });
      if (response.status === 201) return { status: "uploaded" };
      const body = await response.text();
      const wait =
        response.status === 403 || response.status === 429
          ? limitWait(response, body, now())
          : undefined;
      if (wait === undefined)
        throw new Error(`GitHub upload of ${name} failed with ${String(response.status)}`);
      return { status: "limited", waitSeconds: wait };
    },
  };
}
