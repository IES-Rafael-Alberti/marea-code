import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createKnownSecrets, MIN_SECRET_LENGTH } from "./report-known-secrets.js";
import { learnEnvironmentSecrets, learnSecrets } from "./report-redaction.boundary.js";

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
    expect(end(`{"token":${" ".repeat(10_000)}"${SECRET}`)).toEqual([SECRET]);
    expect(end(`{"token":"${SECRET}"}`)).toEqual([SECRET]);
    // Only at the end of a file: elsewhere the text may just stop inside a value.
    expect(learned(`{"token":"${SECRET}`)).toEqual([]);
    expect(learned(`{"token":"${SECRET}`, false)).toEqual([]);
  });

  it("learns every string of an array, the one cut off at the end included", () => {
    const [first, second] = [SECRET, LONG];
    expect(learned(`{"token": ["${first}", "${second}`, true)).toEqual([LONG, SECRET]);
    expect(learned(`{"token": ["${first}", "${second}`)).toEqual([SECRET]);
    expect(learned(`{"token":["${first}"\n,\n"${second}"]}`)).toEqual([LONG, SECRET]);
    expect(learned(String.raw`{"c":"{\"token\":[\"${first}\", \"${second}\"]}"}`)).toEqual([
      LONG,
      SECRET,
    ]);
    // Only strings of the array itself: not what follows it, nor what follows a single value.
    expect(learned(`{"token":["${first}"], "${second}"}`)).toEqual([SECRET]);
    expect(learned(`{"token":["${first}"], "${second}":1}`)).toEqual([SECRET]);
    expect(learned(String.raw`{"c":"{\"token\":[\"${first}\"], \"${second}\":1}"}`)).toEqual([
      SECRET,
    ]);
    expect(learned(`{"token":"${first}", "${second}"}`)).toEqual([SECRET]);
    // Nor anything once a string runs to the end.
    expect(learned(`,"${LONG}" {"token":["${SECRET}`, true)).toEqual([SECRET]);
  });

  it("learns no string that crosses a line or the string it is written in", () => {
    expect(learned(`{"token":"${SECRET}\n${LONG}"}`)).toEqual([]);
    expect(learned(String.raw`{"c":"{\"token\":\"${SECRET}", "e":"\"}`, true)).toEqual([]);
    expect(learned(String.raw`{"c":"{\"token\":\"${SECRET}\\"\"}`, true)).toEqual([]);
  });

  it("learns a value of any size, or overflows when it cannot be kept", () => {
    const fits = "v".repeat(1_048_576);
    expect(learned(`{"token":"${fits}"}`)).toEqual([fits]);
    const secrets = createKnownSecrets();
    learnSecrets(`{"token":"${"v".repeat(3 * 1_048_576)}`, secrets, true);
    expect(secrets.overflow).toBe(true);
  });

  it("stops once the secrets overflow", () => {
    const secrets = createKnownSecrets();
    secrets.overflow = true;
    learnSecrets(`{"token":"${SECRET}"}`, secrets);
    expect(secrets.values.size).toBe(0);
  });

  it("says where the first credential value left unfinished by the text begins", () => {
    const unfinished = (text: string, atEnd = false) =>
      learnSecrets(text, createKnownSecrets(), atEnd);
    expect(unfinished(`x\n{"token":"abc`)).toBe(3);
    const others = ['{"c":"{\\"token\\":\\"a"}', `{"token":"a\nb"}`];
    for (const done of [`{"token":"abc"}`, `{"note":"abc`, `{"token":"abc\nx`, ...others])
      expect(unfinished(done)).toBe(done.length);
    expect(unfinished(`{"token":["a"]`)).toBe(14);
    // At the end of a file a value cut off is learned, so nothing is left unfinished.
    for (const cut of [`x\n{"token":"${SECRET}`, `{"token":["${SECRET}",`])
      expect(unfinished(cut, true)).toBe(cut.length);
    expect(unfinished(`{"token":["a",\n`)).toBe(1);
    expect(unfinished(`\n{"token":["a",`)).toBe(2);
    expect(unfinished(`{"token":["a" , "b`)).toBe(1);
    expect(unfinished(`{"token":["a"`)).toBe(1);
    expect(unfinished('{"c":"{\\"token\\":[\\"a\\",\\')).toBe(7);
    expect(unfinished(String.raw`{"token":"{\"apiKey\":[\"a\",`)).toBe(1);
    // A name whose value has not begun yet, also before an array or inside another string.
    expect(unfinished('x {"token" :\n ')).toBe(3);
    expect(unfinished('{"token": [ ')).toBe(1);
    expect(unfinished('{"c":"{\\"token\\":\\n[ \\')).toBe(7);
    expect(unfinished('{"authorizationUrl": ')).toBe(21);
    expect(unfinished('{"token":"{\\"apiKey\\": ')).toBe(1);
    // Names are counted in characters, not in halves of them.
    const wide = `token${"😀".repeat(30)}`;
    expect(unfinished(`{"${wide}": `)).toBe(1);
    expect(unfinished(`{"c":"{\\"${wide}\\": `)).toBe(7);
    const closed = String.raw`{"c":"{\"token\":[\"a\"]}"}`;
    expect(unfinished(closed)).toBe(closed.length);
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
        CREDENTIALS: "/run/secrets/api-token",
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

  it("takes a network path for a place without asking for it only on Windows", () => {
    const paths = [
      "\\\\nowhere-invalid-server",
      "//nowhere-invalid/x",
      "/nowhere-invalid-path",
      "/nowhere-invalid//path",
    ];
    const learnedOn = (platform: string) => {
      const original = process.platform;
      Object.defineProperty(process, "platform", { value: platform });
      try {
        const secrets = createKnownSecrets();
        const [TOKEN_DIR, TOKEN_FILE, SECRET_PATH, SECRET_FILE] = paths;
        learnEnvironmentSecrets({ TOKEN_DIR, TOKEN_FILE, SECRET_PATH, SECRET_FILE }, secrets);
        return paths.map((value) => secrets.values.has(value));
      } finally {
        Object.defineProperty(process, "platform", { value: original });
      }
    };
    // Elsewhere network paths are asked for, and are not found; a network path starts with two
    // slashes, wherever else they stand.
    expect(learnedOn("win32")).toEqual([false, false, true, true]);
    expect(learnedOn("linux")).toEqual([true, true, true, true]);
  });
});
