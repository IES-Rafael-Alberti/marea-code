import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "./manifest.js";
import { previewVersion, repositoryName } from "./preview-channel.js";

export interface ReleaseAsset {
  id: number;
  name: string;
  state: string;
  digest: string | null;
}
export interface Release {
  id: number;
  draft: boolean;
}

/** What publishing needs from GitHub, so a test can stand in for it. */
export interface ReleasePorts {
  tagExists(tag: string): Promise<boolean>;
  findRelease(tag: string): Promise<Release | undefined>;
  createDraft(tag: string, title: string, notes: string): Promise<Release>;
  listAssets(releaseId: number): Promise<ReleaseAsset[]>;
  deleteAsset(assetId: number): Promise<void>;
  upload(releaseId: number, name: string, content: Uint8Array): Promise<void>;
  sleep(milliseconds: number): Promise<void>;
  log(line: string): void;
}

/** One change a second stays below GitHub's 80 content-creating requests a minute. */
export const REQUEST_INTERVAL_MS = 1_000;
const MINIMUM_WAIT_SECONDS = 60;
const MAXIMUM_WAIT_SECONDS = 3_600;
/** Rate limits on one request before giving up; the waits add up to more than an hour. */
const MAXIMUM_LIMITS = 7;
/** Attempts of one request that fails without a rate limit: a server error or a lost connection. */
const MAXIMUM_FAILURES = 3;
const FAILURE_WAIT_SECONDS = 10;

function digests(publication: string): Map<string, string> {
  return new Map(
    readdirSync(publication)
      .sort()
      .map((name) => [name, `sha256:${sha256(readFileSync(join(publication, name)))}`]),
  );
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
  const held = (asset: ReleaseAsset) =>
    asset.state === "uploaded" && asset.digest === expected.get(asset.name);
  const pending = new Set(expected.keys());
  for (const asset of await ports.listAssets(release.id)) {
    if (held(asset)) pending.delete(asset.name);
    else {
      ports.log(`Removing ${asset.name} from the draft.`);
      await ports.deleteAsset(asset.id);
      await ports.sleep(REQUEST_INTERVAL_MS);
    }
  }
  ports.log(
    `${String(expected.size - pending.size)} files already uploaded, ${String(pending.size)} to go.`,
  );
  for (const name of pending) {
    await ports.upload(release.id, name, readFileSync(join(publication, name)));
    await ports.sleep(REQUEST_INTERVAL_MS);
  }
  const assets = await ports.listAssets(release.id);
  if (assets.length !== expected.size || !assets.every(held))
    throw new Error(`The draft release ${tag} does not hold exactly the publication`);
}

/** Seconds GitHub asks to wait, or undefined when the refusal is not a rate limit. */
export function limitWait(response: Response, body: string, now: number): number | undefined {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter !== null) {
    const seconds = Number(retryAfter);
    return Number.isFinite(seconds) ? seconds : MINIMUM_WAIT_SECONDS;
  }
  const reset = response.headers.get("x-ratelimit-reset");
  if (response.headers.get("x-ratelimit-remaining") === "0" && reset !== null)
    return Math.ceil(Number(reset) - now / 1_000);
  if (response.status === 429 || /rate limit/iu.test(body)) return MINIMUM_WAIT_SECONDS;
  return undefined;
}

/** What GitHub asked for, but at least a minute that doubles on each limit and at most an hour. */
export function backoffSeconds(asked: number, limits: number): number {
  return Math.min(Math.max(asked, MINIMUM_WAIT_SECONDS * 2 ** (limits - 1)), MAXIMUM_WAIT_SECONDS);
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
/** A response read whole, so a connection lost while reading it is retried like any other. */
interface Answer {
  status: number;
  text: string;
}
interface Outbound {
  body?: string | Uint8Array;
  contentType?: string;
}

/** GitHub's REST API through `fetch`, with the workflow's token, waiting out rate limits. */
export function githubReleasePorts(
  repository: string,
  token: string,
  request: Fetch,
  sleep: (milliseconds: number) => Promise<void>,
  log: (line: string) => void,
  now: () => number = Date.now,
): Omit<ReleasePorts, "sleep" | "log"> {
  repositoryName.parse(repository);
  const api = `https://api.github.com/repos/${repository}`;
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": "2022-11-28",
  };
  async function send(
    method: string,
    url: string,
    expected: number[],
    outbound: Outbound = {},
  ): Promise<Answer> {
    const init: RequestInit = {
      method,
      headers:
        outbound.contentType === undefined
          ? headers
          : { ...headers, "content-type": outbound.contentType },
      ...(outbound.body === undefined ? {} : { body: outbound.body as BodyInit }),
    };
    let limits = 0;
    let failures = 0;
    for (;;) {
      let response: Response | undefined;
      let reason: string;
      try {
        const received = await request(url, init);
        if (expected.includes(received.status))
          return { status: received.status, text: await received.text() };
        response = received;
        reason = String(received.status);
      } catch (error) {
        reason = String(error);
      }
      const asked =
        response?.status === 403 || response?.status === 429
          ? limitWait(response, await response.text(), now())
          : undefined;
      if (asked !== undefined) {
        limits += 1;
        if (limits === MAXIMUM_LIMITS) throw new Error(`GitHub kept limiting ${method} ${url}`);
        const seconds = backoffSeconds(asked, limits);
        log(`GitHub limited requests; waiting ${String(seconds)} s before ${method} ${url}.`);
        await sleep(seconds * 1_000);
      } else if (response === undefined || response.status >= 500) {
        failures += 1;
        if (failures === MAXIMUM_FAILURES)
          throw new Error(`GitHub ${method} ${url} kept failing: ${reason}`);
        log(`GitHub ${method} ${url} failed (${reason}); retrying.`);
        await sleep(FAILURE_WAIT_SECONDS * 1_000);
      } else throw new Error(`GitHub ${method} ${url} failed with ${reason}`);
    }
  }
  /** Pages of `size` items until the last one, or until one page holds a `wanted` item. */
  async function pages<T>(url: string, size: number, wanted?: (item: T) => boolean): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; ; page += 1) {
      const answer = await send(
        "GET",
        `${url}?per_page=${String(size)}&page=${String(page)}`,
        [200],
      );
      const items = JSON.parse(answer.text) as T[];
      all.push(...items);
      if (items.length < size || (wanted !== undefined && items.some(wanted))) return all;
    }
  }
  async function listAssets(releaseId: number): Promise<ReleaseAsset[]> {
    const assets = await pages<ReleaseAsset>(`${api}/releases/${String(releaseId)}/assets`, 100);
    return assets.map(({ id, name, state, digest }) => ({ id, name, state, digest }));
  }
  async function deleteAsset(assetId: number): Promise<void> {
    await send("DELETE", `${api}/releases/assets/${String(assetId)}`, [204]);
  }
  return {
    async tagExists(tag) {
      const response = await send("GET", `${api}/git/ref/tags/${tag}`, [200, 404]);
      return response.status === 200;
    },
    async findRelease(tag) {
      // Each release lists all its assets, so pages stay small and stop once the tag turns up.
      const named = (candidate: { tag_name: string }) => candidate.tag_name === tag;
      const releases = await pages<Release & { tag_name: string }>(`${api}/releases`, 10, named);
      const release = releases.find(named);
      return release === undefined ? undefined : { id: release.id, draft: release.draft };
    },
    async createDraft(tag, title, notes) {
      const response = await send("POST", `${api}/releases`, [201], {
        body: JSON.stringify({
          tag_name: tag,
          name: title,
          body: notes,
          draft: true,
          prerelease: true,
          make_latest: "false",
        }),
      });
      const release = JSON.parse(response.text) as Release;
      return { id: release.id, draft: release.draft };
    },
    listAssets,
    deleteAsset,
    async upload(releaseId, name, content) {
      const url = `https://uploads.github.com/repos/${repository}/releases/${String(releaseId)}/assets?name=${encodeURIComponent(name)}`;
      const outbound = { body: content, contentType: "application/octet-stream" };
      const response = await send("POST", url, [201, 422], outbound);
      if (response.status === 201) return;
      // A failed attempt can leave an incomplete asset with the same name behind.
      const stale = (await listAssets(releaseId)).find((asset) => asset.name === name);
      if (stale === undefined) throw new Error(`GitHub refused the upload of ${name}`);
      log(`Replacing the incomplete ${name}.`);
      await deleteAsset(stale.id);
      await send("POST", url, [201], outbound);
    },
  };
}
