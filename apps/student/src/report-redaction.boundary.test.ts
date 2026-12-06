import { describe, expect, it } from "vitest";

import { createKnownSecrets, MIN_SECRET_LENGTH } from "./report-known-secrets.js";
import {
  createNameRedactor,
  createRedactor,
  learnEnvironmentSecrets,
  learnSecrets,
  REDACTED,
  redactEnvironment,
  redactValue,
  secretName,
  withheld,
} from "./report-redaction.boundary.js";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);
const LONG = "L".repeat(MIN_SECRET_LENGTH);
/** Credential-shaped: long enough, with digits. */
const CRED = "abc123DEF456ghi789";
const R = REDACTED;

function learned(text: string): string[] {
  const secrets = createKnownSecrets();
  learnSecrets(text, secrets);
  return [...secrets.values].sort();
}

const redactor = (...secrets: string[]) => createRedactor(new Set(secrets));
const plain = redactor();
const redaction = (...secrets: string[]) => ({
  text: redactor(...secrets),
  name: createNameRedactor(new Set(secrets)),
});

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
    "access_key",
    "ACCESS-KEY",
    "credential",
    "client_secret",
    "OPENROUTER_KEY",
    "SSH-KEY",
    "DB_PWD",
    "PWD_FILE",
    "db-pwd",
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
    "inputCostUnitsPerToken",
    "outputCostUnitsPerToken",
    "my_KEY",
    "SSH_KEY_PATH",
    "authenticated",
    "author",
    "monkey",
    "keyboard",
    "pass",
    "openrouter_key",
    "PWD",
    "OLDPWD",
    "pwd",
    "dbPwdHint",
  ])("does not take %s for a credential", (name) => {
    expect(secretName(name)).toBe(false);
  });
});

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

  it("learns a value cut off at the end of the text, when it is long enough", () => {
    expect(learned(`{"a":1}\n{"note":"x","token":"${SECRET}`)).toEqual([SECRET]);
    expect(learned(`{"token" : "a\\"b${SECRET}`)).toEqual(
      [`a\\\\\\"b${SECRET}`, `a\\"b${SECRET}`, `a"b${SECRET}`].sort(),
    );
    expect(learned(`{"token":"${SECRET.slice(1)}`)).toEqual([]);
    expect(learned(`{"note":"${SECRET}`)).toEqual([]);
    expect(learned(`{"token":"${SECRET}\n"}`)).toEqual([]);
    expect(learned(`{"token":"${SECRET}"}`)).toEqual([SECRET]);
  });

  it("stops once the secrets overflow", () => {
    const secrets = createKnownSecrets();
    secrets.overflow = true;
    learnSecrets(`{"token":"${SECRET}"}`, secrets);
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
        GOOGLE_APPLICATION_CREDENTIALS: "/home/ana/.config/gcloud/key.json",
        PASSWORD_STORE_DIR: "C:\\Users\\ana\\password-store",
        CREDENTIALS_DIRECTORY: "\\\\server\\share\\credentials",
        api_token_file: "/run/secrets/api-token",
        TOKEN_HOME: "/home/ana/.tokens",
        TOKEN_PATH: "/var/lib/token",
        AWS_SECRET_ACCESS_KEY: "/aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5zA7",
        TOKEN_DIR: "/a folder/with spaces",
        RELATIVE_TOKEN_FILE: `x/${SECRET}`,
        TOKENDIR: "/home/ana/tokendir",
        PASSWORD_FILENAME: "/home/ana/password",
      },
      secrets,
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
    [`DB_PASSWORD=p4ss,word next`, `DB_PASSWORD=${R},word next`],
    [`TOKEN=abc;echo x && TOKEN=d|grep y`, `TOKEN=${R};echo x && TOKEN=${R}|grep y`],
    [`(API_KEY=abc) {X_TOKEN=d} <API_KEY=e>`, `(API_KEY=${R}) {X_TOKEN=${R}} <API_KEY=${R}>`],
    [`OPENROUTER_KEY="a b" x`, `OPENROUTER_KEY="${R}" x`],
    [`export GITHUB_TOKEN='x y'`, `export GITHUB_TOKEN='${R}'`],
    [`PASSWORD="abc\\"def ghi" rest`, `PASSWORD="${R}" rest`],
    [`API_KEY=:abc`, `API_KEY=${R}`],
    [`TOKEN="a"|x and TOKEN='b' && y`, `TOKEN="${R}"|x and TOKEN='${R}' && y`],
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
    [`config.secretKey = "a,}]"`, `config.secretKey = "${R}"`],
    [String.raw`{\"password\": \"abc\"}`, String.raw`{\"password\": \"${R}\"}`],
    [String.raw`password = \"abc\"\n`, String.raw`password = \"${R}\"\n`],
    [
      String.raw`{"command":"export DB_PASSWORD='hunter2'\npsql -c x","b":"TOKEN='a'"}`,
      String.raw`{"command":"export DB_PASSWORD='${R}'\npsql -c x","b":"TOKEN='${R}'"}`,
    ],
    [
      String.raw`{"c":"password = 'x'\t","d":"password: 'y'\r","e":"\"TOKEN='z'\""}`,
      String.raw`{"c":"password = '${R}'\t","d":"password: '${R}'\r","e":"\"TOKEN='${R}'\""}`,
    ],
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
    [
      JSON.stringify({ command: 'password = "abc def" run' }),
      JSON.stringify({ command: `password = "${R}" run` }),
    ],
    [
      JSON.stringify({ command: `TOKEN="${"a".repeat(1_024)}"` }),
      JSON.stringify({ command: `TOKEN="${R}"` }),
    ],
  ])("removes the value in %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    ["authorization: bearer abc.def", `authorization: ${R}`],
    ["Authorization: Basic dXNlcjpwYXNz", `Authorization: ${R}`],
    ["AUTHORIZATION: BASIC dXNlcjpwYXNz", `AUTHORIZATION: ${R}`],
    ["authorization: Token abc def\r\nnext", `authorization: ${R} def\r\nnext`],
    ["  Authorization: Bearer abc and then more", `  Authorization: ${R} and then more`],
    [
      JSON.stringify({ request: "Host: h\nAuthorization: Bearer abc1\nAccept: */*" }),
      JSON.stringify({ request: `Host: h\nAuthorization: ${R}\nAccept: */*` }),
    ],
    ["Authorization: ApiKey abc  \nnext", `Authorization: ${R}  \nnext`],
    ["proxy-authorization: Negotiate abc", `proxy-authorization: ${R}`],
    [`x-api-key: "abc"`, `x-api-key: "${R}"`],
    ["X-Api-Key: abc def", `X-Api-Key: ${R}`],
    ["X-Api-Key: abc123", `X-Api-Key: ${R}`],
    ["Authorization:Bearer abc1", `Authorization:${R}`],
    ["Authorization: Bearer  abc", `Authorization: ${R}`],
    [`-H "Authorization: Bearer abc" next`, `-H "Authorization: ${R}" next`],
    [`{"Authorization":"Bearer abc","next":1}`, `{"Authorization":"${R}","next":1}`],
  ])("removes the scheme and credential of the header line %j", (text, expected) => {
    expect(plain(text)).toBe(expected);
  });

  it.each([
    [`curl Bearer ${CRED}/+= rest`, `curl Bearer ${R} rest`],
    [`Bearer  ${CRED}`, `Bearer  ${R}`],
    [
      `BEARER ${CRED} and basic ${CRED} and token ${CRED}`,
      `BEARER ${R} and basic ${R} and token ${R}`,
    ],
    [`key sk-${"a".repeat(16)} and sk-${"b-".repeat(10)} end`, `key ${R} and ${R} end`],
    [
      `ghp_${"a".repeat(36)} gho_${"b".repeat(36)} ghu_${"c".repeat(36)} ghs_${"d".repeat(36)}`,
      `${R} ${R} ${R} ${R}`,
    ],
    [`github_pat_${"e".repeat(22)} AIza${"f".repeat(35)}`, `${R} ${R}`],
    [`hf_${"g".repeat(30)} xoxb-123-abc xoxp-${"h".repeat(10)}`, `${R} xoxb-123-abc ${R}`],
    ["jwt eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl end", `jwt ${R} end`],
    [`https://user:pa55@host/x and ftp://u:@h`, `https://${R}@host/x and ftp://${R}@h`],
    [
      `redis://:pa55@cache and https://${CRED}@github.com`,
      `redis://${R}@cache and https://${R}@github.com`,
    ],
    [`https://ghp_${"a".repeat(36)}@github.com/x`, `https://${R}@github.com/x`],
    [
      "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\nnext",
      `-----BEGIN RSA PRIVATE KEY-----${R}-----END RSA PRIVATE KEY-----\nnext`,
    ],
    [
      JSON.stringify({ pem: "-----BEGIN PRIVATE KEY-----\nMII\n-----END PRIVATE KEY-----" }),
      JSON.stringify({ pem: `-----BEGIN PRIVATE KEY-----${R}-----END PRIVATE KEY-----` }),
    ],
  ])("removes schemes, token shapes, URL credentials and PEM keys in %j", (text, expected) => {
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
    "const status = { authorization: null, status: 401 }; let authorization: string;",
    `["API_KEY=", " x"] and ["API_KEY="," "]`,
    "PWD=/home/ana OLDPWD=/tmp cd $PWD",
    `token /usr/local/bin/tool12345678 and token .cache/file12345678 and Bearer ${LONG}`,
    `ghp_${"a".repeat(35)} xoxq-${"b".repeat(10)} https://short@host`,
    `TOKEN='it"s' and TOKEN='a\\b'`,
    `API_KEY=",abc" API_KEY=":abc" API_KEY="}abc" API_KEY="]abc" API_KEY=")x" API_KEY=".x"`,
    `config.secretKey = ",}]" and TOKEN='x'y and password = "x"y and password = 'x'y`,
    String.raw`{"arguments":"{\"command\":\"API_KEY=\",\"next\":\"v\"}"}`,
    String.raw`[{\"q\":\"Enter password:\"},{\"q\":\"x\"}]`,
    "const line = 'TOKEN=' + token + '\\n'",
    `"API_KEY=" + key + " "`,
    String.raw`print(\"Password: \" + pw + \"!\")`,
    String.raw`password = \"x\"y`,
    String.raw`"export DB_PASSWORD='x'\qy" and "password = 'x'\qy"`,
    JSON.stringify({
      command: `TOKEN="${"a".repeat(1_025)}" and password = "${"b".repeat(1_025)}"`,
    }),
  ])("keeps %j as it is", (text) => {
    expect(plain(text)).toBe(text);
  });

  it("removes each PEM key up to the first end of its own kind, near enough", () => {
    const key = (kind: string, body: string) =>
      `-----BEGIN ${kind}PRIVATE KEY-----${body}-----END ${kind}PRIVATE KEY-----`;
    const text = [
      "-----END EC PRIVATE KEY----- before",
      key("RSA ", `a${key("", "inner")}b`),
      key("EC ", "x".repeat(16_384)),
      key("EC ", "x".repeat(16_385)),
      `-----BEGIN DSA PRIVATE KEY-----x-----END RSA PRIVATE KEY-----`,
      "-----BEGIN EC PRIVATE KEY----- without an end",
      key("", ""),
    ].join("\n");
    expect(plain(text)).toBe(
      [
        "-----END EC PRIVATE KEY----- before",
        key("RSA ", R),
        key("EC ", R),
        key("EC ", "x".repeat(16_385)),
        `-----BEGIN DSA PRIVATE KEY-----x-----END RSA PRIVATE KEY-----`,
        "-----BEGIN EC PRIVATE KEY----- without an end",
        key("", R),
      ].join("\n"),
    );
  });

  it("returns the text from where it was asked, after redacting all of it", () => {
    const redact = redactor(SECRET);
    const text = `${SECRET} x\nkeep ${SECRET}`;
    expect(redact(text, SECRET.length + 3)).toBe(`keep ${R}`);
    expect(redact(text, 3)).toBe(`${R} x\nkeep ${R}`);
    expect(redact(`API_KEY=abc\nkeep`, 4)).toBe(`API_KEY=${R}\nkeep`);
    expect(redact(`one\nAPI_KEY=abc`, 4)).toBe(`API_KEY=${R}`);
    expect(redact("abc", 3)).toBe("");
    expect(redact("API_KEY=abc|rest", 11)).toBe("|rest");
    expect(redact("API_KEY=abc\nkeep", 12)).toBe("keep");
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
      `{"token":[${" ".repeat(50_000)}"a"${" ".repeat(50_000)}`,
      `{"token":${" ".repeat(100_000)}`,
      "Authorization: ".repeat(50_000),
      "eyJa.".repeat(100_000),
    ].join(" ");
    const started = performance.now();
    plain(blob);
    learned(blob);
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 60_000);

  it("stays fast on many PEM beginnings without an end", () => {
    const text = `${"-----BEGIN PRIVATE KEY-----\n".repeat(200_000)}-----END RSA PRIVATE KEY-----`;
    const started = performance.now();
    expect(plain(text)).toBe(text);
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 60_000);
});

describe("withheld", () => {
  it("trusts no text once the known secrets could not all be kept", () => {
    expect([withheld("anything"), withheld("")]).toEqual([R, ""]);
  });
});

describe("createNameRedactor", () => {
  it("removes known secrets only", () => {
    const name = createNameRedactor(new Set([SECRET]));
    expect(name(`logs/${SECRET}.log`)).toBe(`logs/${R}.log`);
    expect(name(`API_KEY=abc Bearer ${CRED}`)).toBe(`API_KEY=abc Bearer ${CRED}`);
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
        redaction(SECRET),
      ),
    ).toEqual({
      a: [`x ${R}`, 1, true, null],
      b: { c: R, token: R, password: "", key: "k" },
      d: undefined,
    });
    expect(redactValue(7, redaction())).toBe(7);
    expect(redactValue(null, redaction())).toBeNull();
  });

  it("redacts keys, keeping apart those that become the same", () => {
    const value = redactValue(
      { [SECRET]: 1, [`${R} (2)`]: 2, [LONG]: { [`x${SECRET}`]: SECRET }, "API_KEY=abc": 4 },
      redaction(SECRET, LONG),
    );
    expect(value).toEqual({
      [R]: 1,
      [`${R} (2)`]: 2,
      [`${R} (3)`]: { [`x${R}`]: R },
      "API_KEY=abc": 4,
    });
    expect(Object.keys(value as object)).toEqual([R, `${R} (2)`, `${R} (3)`, "API_KEY=abc"]);
  });

  it("numbers many keys that become the same without slowing down", () => {
    const secrets = Array.from({ length: 10_000 }, (_, index) => String(index).padStart(16, "k"));
    const started = performance.now();
    const value = redactValue(
      Object.fromEntries(secrets.map((secret) => [secret, 1])),
      redaction(...secrets),
    );
    expect(performance.now() - started).toBeLessThan(5_000);
    const keys = Object.keys(value as object);
    expect(keys).toHaveLength(10_000);
    expect(keys.at(-1)).toBe(`${R} (10000)`);
  }, 60_000);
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
          A_FIRST: `Bearer ${CRED}`,
        },
        redaction(SECRET),
      ),
    ).toEqual({
      A_FIRST: `Bearer ${R}`,
      DB_PASSWORD: R,
      GITHUB_TOKEN: R,
      MAX_TOKENS: "4096",
      OPENROUTER_KEY: R,
      PATH: `/bin:${R}`,
    });
    expect(Object.keys(redactEnvironment({ b: "1", a: "2", C: "3" }, redaction()))).toEqual([
      "C",
      "a",
      "b",
    ]);
    const environment = Object.fromEntries([
      [SECRET, SECRET],
      [LONG, "x"],
      ["__proto__", "p"],
    ]);
    expect(Object.entries(redactEnvironment(environment, redaction(SECRET, LONG)))).toEqual([
      [R, "x"],
      ["__proto__", "p"],
      [`${R} (2)`, R],
    ]);
  });
});
