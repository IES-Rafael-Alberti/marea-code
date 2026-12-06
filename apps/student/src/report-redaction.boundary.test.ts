import { describe, expect, it } from "vitest";

import {
  createRedactor,
  learnEnvironmentSecrets,
  learnSecrets,
  MAX_KNOWN_SECRETS,
  MIN_SECRET_LENGTH,
  REDACTED,
  redactEnvironment,
  redactValue,
  secretName,
} from "./report-redaction.boundary.js";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);
const R = REDACTED;

function learned(text: string): string[] {
  const secrets = new Set<string>();
  learnSecrets(text, secrets);
  return [...secrets];
}

const redactor = (...secrets: string[]) => createRedactor(new Set(secrets));
const plain = redactor();

describe("secretName", () => {
  it("matches names containing a credential word, in any case", () => {
    const names = ["runToken", "API_KEY", "x-api-key", "db_pwd", "PASS", "Authorization"];
    expect(names.map(secretName)).toEqual([true, true, true, true, true, true]);
    expect(["privateKey", "credential", "client_secret"].map(secretName)).toEqual([
      true,
      true,
      true,
    ]);
    expect(["inputTokens", "name", "path", "user"].map(secretName)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(MAX_KNOWN_SECRETS).toBe(10_000);
  });
});

describe("learnSecrets", () => {
  it("learns values assigned to credential names, long enough to be tokens", () => {
    const text = [
      JSON.stringify({ runToken: SECRET, short: { token: "abc" }, note: "n".repeat(20) }),
      `API_KEY=${"k".repeat(16)}`,
      `x-api-key: ${"h".repeat(16)}`,
      "inputTokens: 1234567890123456",
    ].join("\n");
    expect(learned(text)).toEqual(["h".repeat(16), SECRET, "k".repeat(16)]);
  });

  it("learns each secret as written, as escaped in JSON and as decoded", () => {
    const raw = 'abc\\"defghijklmnopqr';
    expect(learned(`{"password":"${raw}"}`)).toEqual([
      raw,
      'abc\\\\\\"defghijklmnopqr',
      'abc"defghijklmnopqr',
    ]);
  });

  it("keeps a secret that is not valid inside a JSON string as written", () => {
    const raw = String.raw`abc\qdefghijklmnopqr`;
    expect(learned(`token="${raw}"`)).toEqual([raw, String.raw`abc\\qdefghijklmnopqr`]);
  });

  it("adds to the secrets it is given", () => {
    const secrets = new Set(["known secret value"]);
    learnSecrets(`token=${SECRET}`, secrets);
    expect([...secrets]).toEqual(["known secret value", SECRET]);
  });
});

describe("learnEnvironmentSecrets", () => {
  it("adds the values of credential-like variables long enough to be tokens", () => {
    const secrets = new Set<string>();
    learnEnvironmentSecrets(
      {
        GITHUB_TOKEN: SECRET,
        OPENROUTER_KEY: "k".repeat(16),
        PATH: "p".repeat(16),
        SHORT_TOKEN: "s".repeat(MIN_SECRET_LENGTH - 1),
        EMPTY_TOKEN: undefined,
        MAX_TOKENS: "4".repeat(16),
      },
      secrets,
    );
    expect([...secrets]).toEqual([SECRET, "k".repeat(16)]);
  });
});

describe("createRedactor", () => {
  it("removes known secrets everywhere, keys included, the longest first", () => {
    const long = `${SECRET}tail`;
    const redact = redactor(SECRET, long, "short");
    expect(redact(`a ${long} b ${SECRET} c short`)).toBe(`a ${R} b ${R} c short`);
    expect(redact(`{"${SECRET}":1}`)).toBe(`{"${R}":1}`);
  });

  it("removes many known secrets, escaped for patterns, in one pass", () => {
    const secrets = Array.from({ length: 500 }, (_, index) =>
      `secret.${String(index)}+(x)*`.padEnd(16, "z"),
    );
    expect(redactor(...secrets)(`${secrets[0] ?? ""} ${secrets[499] ?? ""} secret.0+(x)*`)).toBe(
      `${R} ${R} secret.0+(x)*`,
    );
  });

  it.each([
    [`api_key="abc def",x`, `api_key="${R}",x`],
    [`api_key="abc def"}`, `api_key="${R}"}`],
    [`api_key="abc def">`, `api_key="${R}">`],
    [`api_key="abc def".`, `api_key="${R}".`],
    [`api_key="abc def";`, `api_key="${R}";`],
    [`api_key: "abc def"`, `api_key: "${R}"`],
    [`{ token: 'abc def' }`, `{ token: '${R}' }`],
    [`{'api_key': 'abc def'}`, `{'api_key': '${R}'}`],
    [`{"api_key": "abc"}`, `{"api_key": "${R}"}`],
    [`PASSWORD="abc\\"def ghi" rest`, `PASSWORD="${R}" rest`],
    [`DB_PASSWORD=p4ss,word next`, `DB_PASSWORD=${R} next`],
    [`api_key = "two words"`, `api_key = "${R}"`],
    [`MY_SECRET_VALUE=ghi other=mno`, `MY_SECRET_VALUE=${R} other=mno`],
    [`https://h/?access_token=abc`, `https://h/?access_token=${R}`],
  ])("removes the value in %s", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    ["authorization: bearer abc.def", `authorization: ${R}`],
    ["Authorization: Basic dXNlcjpwYXNz", `Authorization: ${R}`],
    ["AUTHORIZATION: BASIC dXNlcjpwYXNz", `AUTHORIZATION: ${R}`],
    ["authorization: Token abc def\nnext", `authorization: ${R}\nnext`],
    ["Authorization: ApiKey abc", `Authorization: ${R}`],
    ["proxy-authorization: Negotiate abc", `proxy-authorization: ${R}`],
    [`x-api-key: "abc"`, `x-api-key: "${R}"`],
    ["X-Api-Key: abc def", `X-Api-Key: ${R}`],
    [`{"Authorization":"Bearer abc","next":1}`, `{"Authorization":"${R}","next":1}`],
  ])("removes the whole header %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    ["curl -H Bearer abc.def~+/=-_9 rest", `curl -H Bearer ${R} rest`],
    ["BEARER x and basic y and token z", `BEARER ${R} and basic ${R} and token ${R}`],
    [`key sk-${"a".repeat(16)} and sk-${"b-".repeat(10)} end`, `key ${R} and ${R} end`],
    [`short sk-${"a".repeat(15)}`, `short sk-${"a".repeat(15)}`],
    [
      "https://user:pa55@host/x and postgres://admin@db",
      `https://${R}@host/x and postgres://${R}@db`,
    ],
  ])("removes schemes, keys and URL credentials in %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it("removes assignments inside JSON strings without reading past their end", () => {
    const line = JSON.stringify({ command: `API_KEY="${SECRET}" TOKEN='x y' ok=1`, next: "v" });
    expect(plain(line)).toBe(
      JSON.stringify({ command: `API_KEY="${R}" TOKEN='${R}' ok=1`, next: "v" }),
    );
    const escapedQuote = JSON.stringify({ command: 'PASSWORD="abc\\"def" run' });
    expect(plain(escapedQuote)).toBe(JSON.stringify({ command: `PASSWORD="${R}" run` }));
    for (const untouched of [
      JSON.stringify({ command: "API_KEY=", next: "v" }),
      JSON.stringify({ command: "API_KEY=" }),
      JSON.stringify({ token: "" }),
      `TOKEN=\\"\\" x`,
    ])
      expect(plain(untouched)).toBe(untouched);
  });

  it("keeps words that only resemble credentials", () => {
    const text = "xBearer abc ask-aaaaaaaaaaaaaaaaaa inputTokens: 5 user=ana";
    expect(plain(text)).toBe(text);
  });

  it("stays fast on long blobs", () => {
    const blob = `${"a-".repeat(200_000)} ${"x".repeat(400_000)} ${"key-".repeat(100_000)}`;
    const started = performance.now();
    plain(blob);
    learned(blob);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("redactValue", () => {
  it("redacts every text and values under credential names", () => {
    expect(
      redactValue(
        {
          a: [`x ${SECRET}`, 1, true, null],
          b: { c: SECRET, token: "abc", key: "" },
          d: undefined,
        },
        redactor(SECRET),
      ),
    ).toEqual({
      a: [`x ${R}`, 1, true, null],
      b: { c: R, token: R, key: "" },
      d: undefined,
    });
    expect(redactValue(7, plain)).toBe(7);
    expect(redactValue(null, plain)).toBeNull();
  });
});

describe("redactEnvironment", () => {
  it("keeps names in order and removes credential-like values", () => {
    expect(
      redactEnvironment(
        {
          PATH: `/bin:${SECRET}`,
          OPENROUTER_KEY: "plain",
          GITHUB_TOKEN: "t",
          MAX_TOKENS: "4096",
          DB_PASSWORD: "p",
          EMPTY: undefined,
          A_FIRST: "Bearer abc",
        },
        redactor(SECRET),
      ),
    ).toEqual({
      A_FIRST: `Bearer ${R}`,
      DB_PASSWORD: R,
      GITHUB_TOKEN: R,
      MAX_TOKENS: "4096",
      OPENROUTER_KEY: R,
      PATH: `/bin:${R}`,
    });
    expect(Object.keys(redactEnvironment({ b: "1", a: "2", C: "3" }, plain))).toEqual([
      "C",
      "a",
      "b",
    ]);
  });
});
