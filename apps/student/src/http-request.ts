import {
  CONTEXT_BUDGET_HEADER,
  MAX_JSON_REQUEST_BYTES,
  RUN_DEVICE_HEADER,
  RUN_TAKE_OVER_HEADER,
  SOCRATIC_GATE_HEADER,
} from "@marea/protocol";

const encoder = new TextEncoder();

export function parseBaseUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      "The teacher server URL must be HTTP or HTTPS without credentials, query, or fragment.",
    );
  }
  if (
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error(
      "The teacher server URL must be HTTP or HTTPS without credentials, query, or fragment.",
    );
  }
  return new URL(url.origin);
}

function serializeRequest(body: object, maxBytes: number): string {
  const serialized = JSON.stringify(body);
  if (encoder.encode(serialized).byteLength > maxBytes) {
    throw new Error("The teacher server request exceeds its size limit.");
  }
  return serialized;
}

function endpointUrl(baseUrl: URL, path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 256) {
    throw new Error("A teacher server endpoint path is invalid.");
  }
  const endpoint = new URL(path, baseUrl);
  if (
    endpoint.origin !== baseUrl.origin ||
    endpoint.search.length > 0 ||
    endpoint.hash.length > 0
  ) {
    throw new Error("A teacher server endpoint path is invalid.");
  }
  return endpoint.toString();
}

/** Names this computer to the server, and says when the student takes a run over from another. */
export function deviceHeaders(
  device: string | undefined,
  takeOver: boolean,
): Readonly<Record<string, string>> {
  if (device === undefined) return {};
  return { [RUN_DEVICE_HEADER]: device, ...(takeOver ? { [RUN_TAKE_OVER_HEADER]: "1" } : {}) };
}

export function createRequest(
  baseUrl: URL,
  device: Readonly<Record<string, string>>,
  path: string,
  body: object,
  signal: AbortSignal,
  credential?: string,
  maxBytes = MAX_JSON_REQUEST_BYTES,
): Request {
  // A fresh connection per request: Bun re-sends a POST whose reused connection closes
  // mid-response and splices both bodies, which would replay turns and model streams.
  const headers = new Headers({
    ...device,
    accept: "application/json",
    [SOCRATIC_GATE_HEADER]: "1",
    [CONTEXT_BUDGET_HEADER]: "1",
    connection: "close",
    "content-type": "application/json",
  });
  if (credential !== undefined) headers.set("authorization", `Bearer ${credential}`);
  return new Request(endpointUrl(baseUrl, path), {
    body: serializeRequest(body, maxBytes),
    headers,
    method: "POST",
    redirect: "error",
    signal,
  });
}

/** A request whose body is already encoded, such as a compressed problem report. */
export function createBinaryRequest(
  baseUrl: URL,
  path: string,
  body: Uint8Array,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Request {
  return new Request(endpointUrl(baseUrl, path), {
    body: new Uint8Array(body),
    headers: new Headers({ ...headers, accept: "application/json", connection: "close" }),
    method: "POST",
    redirect: "error",
    signal,
  });
}
