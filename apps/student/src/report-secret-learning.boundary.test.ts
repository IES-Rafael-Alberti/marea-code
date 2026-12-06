import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createKnownSecrets, MIN_SECRET_LENGTH } from "./report-known-secrets.js";
import {
  CUT_LINE_LIMIT,
  learnEnvironmentSecrets,
  learnSecrets,
} from "./report-redaction.boundary.js";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);
const LONG = "L".repeat(MIN_SECRET_LENGTH);

/** The secrets a text teaches, sorted. */
const learned = (text: string, atEnd?: boolean): string[] => {
  const secrets = createKnownSecrets();
  learnSecrets(text, secrets, atEnd);
  return [...secrets.values].sort();
};

describe("learnSecrets", () => {
  it("learns only values stored in JSON fields with credential names", () => {
    const text = [
      JSON.stringify({ runToken: "a".repeat(16), short: { token: "abc" }, note: "n".repeat(20) }),
      `{\n  "token":\n    "${"b".repeat(16)}"\n}`,
      JSON.stringify({ credentials: ["c".repeat(16), ""], authorizationUrl: "u".repeat(16) }),
      JSON.stringify({ command: JSON.stringify({ apiKey: "d".repeat(16) }) }),
      `API_KEY=${"e".repeat(16)}`,
      `password = "${"f".repeat(16)}"`,
      `x-api-key: ${"g".repeat(16)}`,
      `inputTokens: "${"h".repeat(16)}" note="${"i".repeat(16)}"`,
    ].join("\n");
    expect(learned(text)).toEqual(["a", "b", "c", "d"].map((letter) => letter.repeat(16)));
  });

  it("learns a value cut off at the end of a file, when it is long enough", () => {
    const end = (text: string) => learned(text, true);
    expect(end(`{"a":1}\n{"note":"x","token":"${SECRET}`)).toEqual([SECRET]);
    expect(end(`{\r\n  "token" :\r\n    "${SECRET}`)).toEqual([SECRET]);
    expect(end(`{"token":[\n  "${SECRET}`)).toEqual([SECRET]);
    expect(end(`{"token" : "a\\"b${SECRET}`)).toEqual(
      [`a\\\\\\"b${SECRET}`, `a\\"b${SECRET}`, `a"b${SECRET}`].sort(),
    );
    expect(end(`{"token":"${SECRET}\\`)).toEqual([`${SECRET}\\`, `${SECRET}\\\\`]);
    expect(end(String.raw`{"c":"{\"token\":\n \"${SECRET}`)).toEqual([SECRET]);
    expect(end(String.raw`{"c":"{\"token\":[\"a\\\"b${SECRET}`)).toEqual(
      [
        String.raw`a\\\"b${SECRET}`,
        String.raw`a\\\\\\\"b${SECRET}`,
        String.raw`a\"b${SECRET}`,
      ].sort(),
    );
    expect(end(`"${SECRET}`)).toEqual([]);
    expect(end(`{"token":\n"${SECRET}`)).toEqual([SECRET]);
    expect(end(`{"token":"${SECRET}\nmore`)).toEqual([]);
    // Only the last string written inside another one can run to the end.
    expect(end(String.raw`{"c":"{\"token\":\"abc\",\"note\":\"${SECRET}`)).toEqual([]);
    expect(end(`{"token":"${SECRET.slice(1)}`)).toEqual([]);
    expect(end(`{"note":"${SECRET}`)).toEqual([]);
    expect(end(`{"token":"${SECRET}\n`)).toEqual([]);
    // An escaped backslash before the quote: the value ends there, and is read as a whole one.
    expect(end(`{"token":"${SECRET}\\\\"`)).toEqual([
      `${SECRET}\\`,
      `${SECRET}\\\\`,
      `${SECRET}\\\\\\\\`,
    ]);
    expect(end(`{"token":${" ".repeat(4_096)}"${SECRET}`)).toEqual([]);
    expect(end(`{"token":${" ".repeat(4_085)}"${SECRET}`)).toEqual([SECRET]);
    expect(end(`{"token":"${SECRET}"}`)).toEqual([SECRET]);
    // Only at the end of a file: elsewhere the text may just stop inside a value.
    expect(learned(`{"token":"${SECRET}`)).toEqual([]);
    expect(learned(`{"token":"${SECRET}`, false)).toEqual([]);
  });

  it("cannot vouch for a file that ends in a line too long to search", () => {
    expect(CUT_LINE_LIMIT).toBe(1_048_576);
    const secrets = createKnownSecrets();
    expect(learnSecrets(`x\n${"a".repeat(CUT_LINE_LIMIT)}`, secrets, true)).toBe(true);
    expect(learnSecrets(`x\n${"a".repeat(CUT_LINE_LIMIT + 1)}`, secrets, true)).toBe(false);
    expect(learnSecrets("a".repeat(CUT_LINE_LIMIT + 1), secrets)).toBe(true);
  });

  it("stops once the secrets overflow", () => {
    const secrets = createKnownSecrets();
    secrets.overflow = true;
    expect(learnSecrets(`{"token":"${SECRET}"}`, secrets)).toBe(true);
    expect(secrets.values.size).toBe(0);
  });
});

/** The paths that exist, as far as the place tests are concerned. */
const PLACES = new Set([
  "/home/ana/.config/gcloud/key.json",
  "C:\\Users\\ana\\password-store",
  "\\\\server\\share\\credentials",
  "/run/secrets/api-token",
  "/home/ana/.tokens",
  "/var/lib/token",
  "/a folder/with spaces",
  `x/${SECRET}`,
  "/home/ana/tokendir",
  "/home/ana/password",
]);

describe("learnEnvironmentSecrets", () => {
  it("adds the values of credential variables long enough to be tokens", () => {
    const secrets = createKnownSecrets();
    learnEnvironmentSecrets(
      {
        GITHUB_TOKEN: SECRET,
        OPENROUTER_KEY: LONG,
        PATH: "p".repeat(16),
        SHORT_TOKEN: "s".repeat(MIN_SECRET_LENGTH - 1),
        EMPTY_TOKEN: undefined,
        MAX_TOKENS: "4".repeat(16),
        GOOGLE_APPLICATION_CREDENTIALS: "/home/ana/.config/gcloud/key.json",
        PASSWORD_STORE_DIR: "C:\\Users\\ana\\password-store",
        CREDENTIALS_DIRECTORY: "\\\\server\\share\\credentials",
        api_token_file: "/run/secrets/api-token",
        TOKEN_HOME: "/home/ana/.tokens",
        TOKEN_PATH: "/var/lib/token",
        REGISTRY_CREDENTIALS: "/aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7",
        TOKEN_DIR: "/a folder/with spaces",
        RELATIVE_TOKEN_FILE: `x/${SECRET}`,
        TOKENDIR: "/home/ana/tokendir",
        PASSWORD_FILENAME: "/home/ana/password",
      },
      secrets,
      (path) => PLACES.has(path),
    );
    expect([...secrets.values]).toEqual([
      SECRET,
      LONG,
      "/aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7",
      "/a folder/with spaces",
      `x/${SECRET}`,
      "/home/ana/tokendir",
      "/home/ana/password",
    ]);
  });

  it("only takes for a place a path that exists", () => {
    const place = mkdtempSync(join(tmpdir(), "marea-place-"));
    const secrets = createKnownSecrets();
    learnEnvironmentSecrets(
      {
        TOKEN_DIR: place,
        REGISTRY_CREDENTIALS: "/aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7",
        SECRET_FILE: join(place, "missing-secret"),
      },
      secrets,
    );
    expect([...secrets.values]).toEqual([
      "/aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7",
      join(place, "missing-secret"),
    ]);
  });
});
