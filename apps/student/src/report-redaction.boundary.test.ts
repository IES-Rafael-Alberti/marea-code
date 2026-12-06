import { describe, expect, it } from "vitest";

import { createKnownSecrets, MIN_SECRET_LENGTH } from "./report-known-secrets.js";
import {
  createRedactor,
  learnEnvironmentSecrets,
  learnSecrets,
  REDACTED,
  redactEnvironment,
  redactValue,
  secretName,
} from "./report-redaction.boundary.js";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);
const LONG = "L".repeat(MIN_SECRET_LENGTH);
const R = REDACTED;

function learned(text: string): string[] {
  const secrets = createKnownSecrets();
  learnSecrets(text, secrets);
  return [...secrets.values].sort();
}

const redactor = (...secrets: string[]) => createRedactor(new Set(secrets));
const plain = redactor();

describe("secretName", () => {
  it.each([
    "runToken",
    "API_KEY",
    "apikey",
    "x-api-key",
    "db_pwd",
    "PASSWORD",
    "passwd",
    "Authorization",
    "privateKey",
    "private_key",
    "accessKey",
    "credential",
    "client_secret",
    "OPENROUTER_KEY",
    "SSH-KEY",
  ])("takes %s for a credential", (name) => {
    expect(secretName(name)).toBe(true);
  });

  it.each([
    "inputTokens",
    "MAX_TOKENS",
    "key",
    "eventKeys",
    "idempotencyKey",
    "tokenBasis",
    "authorizationUrl",
    "inputTokenCeiling",
    "outputCostUnitsPerToken",
    "authenticated",
    "author",
    "monkey",
    "keyboard",
    "pass",
    "openrouter_key",
  ])("does not take %s for a credential", (name) => {
    expect(secretName(name)).toBe(false);
  });
});

describe("learnSecrets", () => {
  it("learns values assigned to credential names, in every form the rules read", () => {
    const text = [
      JSON.stringify({ runToken: "a".repeat(16), short: { token: "abc" }, note: "n".repeat(20) }),
      `{\n  "token":\n    "${"b".repeat(16)}"\n}`,
      JSON.stringify({ credentials: ["c".repeat(16), ""] }),
      JSON.stringify({ command: JSON.stringify({ apiKey: "d".repeat(16) }) }),
      `API_KEY=${"e".repeat(16)}`,
      `password = "${"f".repeat(16)}"`,
      `x-api-key: ${"g".repeat(16)}`,
      `inputTokens: "${"h".repeat(16)}" note="${"i".repeat(16)}"`,
    ].join("\n");
    expect(learned(text)).toEqual(
      ["a", "b", "c", "d", "e", "f", "g"].map((letter) => letter.repeat(16)),
    );
  });

  it("stops once the secrets overflow", () => {
    const secrets = createKnownSecrets();
    secrets.overflow = true;
    learnSecrets(`API_KEY=${SECRET}`, secrets);
    expect(secrets.values.size).toBe(0);
  });
});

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
      },
      secrets,
    );
    expect([...secrets.values]).toEqual([SECRET, LONG]);
  });
});

describe("createRedactor", () => {
  it("removes known secrets everywhere, keys included, the longest first", () => {
    const long = `${SECRET}tail`;
    const redact = redactor(SECRET, long, "short");
    expect(redact(`a ${long} b ${SECRET} c short`)).toBe(`a ${R} b ${R} c short`);
    expect(redact(`{"${SECRET}":1}`)).toBe(`{"${R}":1}`);
  });

  it.each([
    [`{"runToken":"abc","next":1}`, `{"runToken":"${R}","next":1}`],
    [`{"token" :\n  "abc"\r\n}`, `{"token" :\n  "${R}"\r\n}`],
    [`{"credentials": ["abc", "", "d\\"e"]}`, `{"credentials": ["${R}", "", "${R}"]}`],
    [`{"password":",abc"}`, `{"password":"${R}"}`],
    [
      JSON.stringify({ command: JSON.stringify({ apiKey: "abc", n: 1 }) }),
      JSON.stringify({ command: JSON.stringify({ apiKey: R, n: 1 }) }),
    ],
    [`API_KEY=abc def`, `API_KEY=${R} def`],
    [`DB_PASSWORD=p4ss,word next`, `DB_PASSWORD=${R} next`],
    [`OPENROUTER_KEY="a b" x`, `OPENROUTER_KEY="${R}" x`],
    [`export GITHUB_TOKEN='x y'`, `export GITHUB_TOKEN='${R}'`],
    [`PASSWORD="abc\\"def ghi" rest`, `PASSWORD="${R}" rest`],
    [`API_KEY=",abc" next`, `API_KEY="${R}" next`],
    [`API_KEY=":abc"`, `API_KEY="${R}"`],
    [`API_KEY=}abc`, `API_KEY=${R}`],
    [`API_KEY="]abc"`, `API_KEY="${R}"`],
    [`api_key="abc def",x`, `api_key="${R}",x`],
    [`api_key="abc def"}`, `api_key="${R}"}`],
    [`api_key="abc def">`, `api_key="${R}">`],
    [`api_key="abc def".`, `api_key="${R}".`],
    [`api_key="abc def";`, `api_key="${R}";`],
    [`api_key: "abc def"`, `api_key: "${R}"`],
    [`{ token: 'abc def' }`, `{ token: '${R}' }`],
    [`{'api_key': 'abc def'}`, `{'api_key': '${R}'}`],
    [`password := "abc"`, `password := "${R}"`],
    [`'password' => 'abc'`, `'password' => '${R}'`],
    [`headers["x-api-key"] = "abc"`, `headers["x-api-key"] = "${R}"`],
    [`config.secretKey = ",}]"`, `config.secretKey = "${R}"`],
    [
      JSON.stringify({ text: "name: 'a' and password: 'x' and const apiKey = env.KEY;" }),
      JSON.stringify({ text: `name: 'a' and password: '${R}' and const apiKey = env.KEY;` }),
    ],
    [`NAME="a" OPENAI_API_KEY=abc`, `NAME="a" OPENAI_API_KEY=${R}`],
    [
      JSON.stringify({ command: `API_KEY="${SECRET}" TOKEN='x y' ok=1` }),
      JSON.stringify({ command: `API_KEY="${R}" TOKEN='${R}' ok=1` }),
    ],
    [
      JSON.stringify({ command: 'PASSWORD="abc\\"def" run' }),
      JSON.stringify({ command: `PASSWORD="${R}" run` }),
    ],
  ])("removes the value in %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    ["authorization: bearer abc.def", `authorization: ${R}`],
    ["Authorization: Basic dXNlcjpwYXNz", `Authorization: ${R}`],
    ["AUTHORIZATION: BASIC dXNlcjpwYXNz", `AUTHORIZATION: ${R}`],
    ["authorization: Token abc def\r\nnext", `authorization: ${R}\r\nnext`],
    ["Authorization: ApiKey abc  \nnext", `Authorization: ${R}  \nnext`],
    ["proxy-authorization: Negotiate abc", `proxy-authorization: ${R}`],
    [`x-api-key: "abc"`, `x-api-key: "${R}"`],
    ["X-Api-Key: abc def", `X-Api-Key: ${R}`],
    [`-H "Authorization: Bearer abc" next`, `-H "Authorization: ${R}" next`],
    [`{"Authorization":"Bearer abc","next":1}`, `{"Authorization":"${R}","next":1}`],
  ])("removes the whole header %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    [`curl Bearer ${LONG}/+= rest`, `curl Bearer ${R} rest`],
    [
      `BEARER ${LONG} and basic ${LONG} and token ${LONG}`,
      `BEARER ${R} and basic ${R} and token ${R}`,
    ],
    [`key sk-${"a".repeat(16)} and sk-${"b-".repeat(10)} end`, `key ${R} and ${R} end`],
    [`https://user:pa55@host/x and ftp://u:@h`, `https://${R}@host/x and ftp://${R}@h`],
    [
      "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\nnext",
      `-----BEGIN RSA PRIVATE KEY-----${R}-----END RSA PRIVATE KEY-----\nnext`,
    ],
    [
      JSON.stringify({ pem: "-----BEGIN PRIVATE KEY-----\nMII\n-----END PRIVATE KEY-----" }),
      JSON.stringify({ pem: `-----BEGIN PRIVATE KEY-----${R}-----END PRIVATE KEY-----` }),
    ],
  ])("removes schemes, keys, URL passwords and PEM keys in %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    `{"runToken":null,"eventKeys":[],"authenticated":true}}`,
    `{"key":"student:abc","idempotencyKey":"student:abc:1","tokenBasis":"provider"}`,
    `{"inputTokens":5,"tokens":["a"],"externalAuthorization":{"x":1},"token":""}`,
    `{"authorizationUrl":"https://h/authorize?state=abc"}`,
    "a basic example of a token de acceso, Bearer abc, ask-aaaaaaaaaaaaaaaaaa",
    "https://host?email=a@b.com and postgres://admin@db and https://h:8080/x?u=a@b",
    `{"command":"API_KEY=","next":"v"}`,
    `{"command":"API_KEY="}`,
    `{"a":"token=","b":"c"} ["token=", "x"]`,
    `TOKEN=\\"\\" x and TOKEN="" y and password = ''`,
    `token == "abc" and monkey = "banana" and author: "Ana" and api_key=abc`,
    "-----BEGIN PRIVATE KEY-----\nno end",
  ])("keeps %j as it is", (text) => {
    expect(plain(text)).toBe(text);
  });

  it("returns the text from where it was asked, after redacting all of it", () => {
    const redact = redactor(SECRET);
    const text = `${SECRET} x\nkeep ${SECRET}`;
    expect(redact(text, SECRET.length + 3)).toBe(`keep ${R}`);
    expect(redact(text, 3)).toBe(`${R} x\nkeep ${R}`);
    expect(redact(`API_KEY=abc\nkeep`, 4)).toBe(`API_KEY=${R}\nkeep`);
    expect(redact(`one\nAPI_KEY=abc`, 4)).toBe(`API_KEY=${R}`);
    expect(redact("abc", 3)).toBe("");
  });

  it("stays fast on long blobs", () => {
    const blob = [
      "a-".repeat(200_000),
      "x".repeat(400_000),
      "key-".repeat(100_000),
      '"'.repeat(200_000),
      '"a":'.repeat(100_000),
      "TOKEN=".repeat(100_000),
      "token: '".repeat(100_000),
      "-----BEGIN PRIVATE KEY-----".repeat(10_000),
      "https://".repeat(100_000),
    ].join(" ");
    const started = performance.now();
    plain(blob);
    learned(blob);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});

describe("redactValue", () => {
  it("redacts every text and values under credential names", () => {
    expect(
      redactValue(
        {
          a: [`x ${SECRET}`, 1, true, null],
          b: { c: SECRET, token: "abc", password: "", key: "k" },
          d: undefined,
        },
        redactor(SECRET),
      ),
    ).toEqual({
      a: [`x ${R}`, 1, true, null],
      b: { c: R, token: R, password: "", key: "k" },
      d: undefined,
    });
    expect(redactValue(7, plain)).toBe(7);
    expect(redactValue(null, plain)).toBeNull();
  });
});

describe("redactEnvironment", () => {
  it("keeps names in order and removes credential values", () => {
    expect(
      redactEnvironment(
        {
          PATH: `/bin:${SECRET}`,
          OPENROUTER_KEY: "plain",
          GITHUB_TOKEN: "t",
          MAX_TOKENS: "4096",
          DB_PASSWORD: "p",
          EMPTY: undefined,
          A_FIRST: `Bearer ${LONG}`,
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
