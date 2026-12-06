import { describe, expect, it } from "vitest";

import {
  createRedactor,
  learnEnvironmentSecrets,
  learnSecrets,
  MIN_SECRET_LENGTH,
  REDACTED,
  redactEnvironment,
  redactFileText,
  redactValue,
  secretName,
} from "./report-redaction.boundary.js";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);

function learned(text: string): string[] {
  const secrets = new Set<string>();
  learnSecrets(text, secrets);
  return [...secrets];
}

const redactor = (...secrets: string[]) => createRedactor(new Set(secrets));
const plain = redactor();

describe("learnSecrets", () => {
  it("finds values under secret-looking names anywhere in a JSON document", () => {
    const document = {
      token: SECRET,
      nested: { runToken: "r".repeat(20), list: [{ password: "p".repeat(16) }] },
      apiKey: "k".repeat(16),
      api_key: "u".repeat(16),
      "api-key": "h".repeat(16),
      clientSecret: "c".repeat(16),
      passwd: "w".repeat(16),
      Authorization: "a".repeat(16),
      credentialValue: "d".repeat(16),
      sessionTokens: ["t".repeat(16)],
      tokensSecret: "z".repeat(16),
      ordinary: "o".repeat(16),
      count: 3,
    };
    expect(learned(JSON.stringify(document, null, 2))).toEqual([
      SECRET,
      "r".repeat(20),
      "p".repeat(16),
      "k".repeat(16),
      "u".repeat(16),
      "h".repeat(16),
      "c".repeat(16),
      "w".repeat(16),
      "a".repeat(16),
      "d".repeat(16),
      "z".repeat(16),
    ]);
  });

  it("ignores values shorter than a token and non-text values", () => {
    expect(learned(JSON.stringify({ token: "s".repeat(MIN_SECRET_LENGTH - 1) }))).toEqual([]);
    expect(learned(JSON.stringify({ token: 1234567890123456 }))).toEqual([]);
    expect(learned(JSON.stringify({ token: null }))).toEqual([]);
  });

  it("reads JSON lines, once per value, and skips lines that are not JSON", () => {
    const lines = [
      JSON.stringify({ token: SECRET }),
      "not json",
      JSON.stringify({ token: SECRET }),
      JSON.stringify({ secret: "x".repeat(16) }),
    ].join("\n");
    expect(learned(lines)).toEqual([SECRET, "x".repeat(16)]);
  });

  it("learns from the text of a file that is not JSON, such as a truncated one", () => {
    const runToken = "R".repeat(40);
    const tail = `${"x".repeat(10)}", "runToken": "${runToken}", "conversation": "${runToken}`;
    expect(learned(tail)).toEqual([runToken]);
    expect(learned(`"password" : "${'q\\"'.repeat(8)}" "note": "${SECRET}"`)).toEqual([
      'q\\"'.repeat(8),
      'q\\\\\\"'.repeat(8),
      'q"'.repeat(8),
    ]);
  });

  it("learns fields written inside another JSON string, as logs store them", () => {
    const inner = JSON.stringify({ runToken: SECRET, other: "o".repeat(16) });
    const line = JSON.stringify({ event: "start", detail: inner });
    expect(learned(line)).toEqual([SECRET]);
    expect(learned(`\\"token\\": \\"${"t".repeat(15)}\\"`)).toEqual([]);
  });

  it("learns every credential form, as written, as decoded and as escaped in JSON", () => {
    const quoted = "abc\\def-0123456789";
    const command = `OPENAI_API_KEY="${quoted}" run`;
    const secrets = learned(JSON.stringify({ command }));
    expect(secrets).toContain(quoted);
    expect(secrets).toContain(JSON.stringify(quoted).slice(1, -1));
    expect(
      learned(
        [
          `x-api-key: ${"h".repeat(16)}`,
          `Authorization: Basic ${"b".repeat(16)}`,
          `Bearer ${"e".repeat(16)}`,
          `api_key = '${"q".repeat(16)}'`,
          `sk-${"k".repeat(16)}`,
        ].join("\n"),
      ),
    ).toEqual([
      "q".repeat(16),
      "h".repeat(16),
      "b".repeat(16),
      "e".repeat(16),
      `sk-${"k".repeat(16)}`,
    ]);
  });

  it("treats JSON field names like variable names", () => {
    expect(learned(JSON.stringify({ OPENROUTER_KEY: SECRET, MY_KEY: "m".repeat(16) }))).toEqual([
      SECRET,
      "m".repeat(16),
    ]);
    expect(
      ["key", "x-api-key", "MY_KEY", "monkey", "keyboard", "inputTokens"].map(secretName),
    ).toEqual([true, true, true, false, false, false]);
  });

  it("finds nothing in plain text", () => {
    expect(learned(`token ${SECRET}`)).toEqual([]);
  });

  it("adds to the secrets it is given", () => {
    const secrets = new Set(["known secret value"]);
    learnSecrets(JSON.stringify({ token: SECRET }), secrets);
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
        api_key: "l".repeat(16),
        PATH: "p".repeat(16),
        SHORT_TOKEN: "s".repeat(MIN_SECRET_LENGTH - 1),
        EMPTY_TOKEN: undefined,
        MAX_TOKENS: "4".repeat(16),
      },
      secrets,
    );
    expect([...secrets]).toEqual([SECRET, "k".repeat(16), "l".repeat(16)]);
  });
});

describe("createRedactor", () => {
  it("removes known secrets, the longest first", () => {
    const long = `${SECRET}tail`;
    expect(redactor(SECRET, long)(`a ${long} b ${SECRET} c`)).toBe(`a ${REDACTED} b ${REDACTED} c`);
  });

  it("ignores known values too short to be tokens", () => {
    const short = "s".repeat(MIN_SECRET_LENGTH - 1);
    expect(redactor(short)(`${short}!`)).toBe(`${short}!`);
    expect(redactor(SECRET)(`${SECRET} ${SECRET}`)).toBe(`${REDACTED} ${REDACTED}`);
  });

  it("removes secret-named JSON fields of any length, also inside JSON strings", () => {
    expect(plain(`{"password":"abc","name":"ana","inputTokens":"5","token" : ""}`)).toBe(
      `{"password":"${REDACTED}","name":"ana","inputTokens":"5","token" : ""}`,
    );
    expect(plain(`{"apiKey": "a\\"b", "ok": "c"}`)).toBe(`{"apiKey": "${REDACTED}", "ok": "c"}`);
    expect(plain(`"{\\"runToken\\":\\"xyz\\",\\"id\\":\\"1\\"}"`)).toBe(
      `"{\\"runToken\\":\\"${REDACTED}\\",\\"id\\":\\"1\\"}"`,
    );
  });

  it("removes bearer tokens, sk- keys and credential assignments", () => {
    expect(plain("Authorization: Bearer abc.def~+/=-_9 rest")).toBe(
      `Authorization: Bearer ${REDACTED} rest`,
    );
    expect(plain("Bearer  spaced")).toBe(`Bearer ${REDACTED}`);
    expect(plain("one Bearer x and Bearer y")).toBe(
      `one Bearer ${REDACTED} and Bearer ${REDACTED}`,
    );
    expect(plain(`key sk-${"a".repeat(16)} and sk-${"b-".repeat(10)} end`)).toBe(
      `key ${REDACTED} and ${REDACTED} end`,
    );
    expect(plain(`short sk-${"a".repeat(15)}`)).toBe(`short sk-${"a".repeat(15)}`);
    expect(
      plain("OPENAI_API_KEY=abc GH_TOKEN=def MY_SECRET_VALUE=ghi DB_PASSWORD=jkl other=mno"),
    ).toBe(
      `OPENAI_API_KEY=${REDACTED} GH_TOKEN=${REDACTED} MY_SECRET_VALUE=${REDACTED} DB_PASSWORD=${REDACTED} other=mno`,
    );
    expect(plain(`"API_KEY=v1" 'TOKEN=v2'`)).toBe(`"API_KEY=${REDACTED}" 'TOKEN=${REDACTED}'`);
  });

  it("removes quoted, lowercase and URL assignments whole", () => {
    expect(plain(`API_KEY="two words" token='x y' name="kept value"`)).toBe(
      `API_KEY=${REDACTED} token=${REDACTED} name="kept value"`,
    );
    expect(plain("https://h/?access_token=abc&page=2 api_key=def Password=ghi")).toBe(
      `https://h/?access_token=${REDACTED}&page=2 api_key=${REDACTED} Password=${REDACTED}`,
    );
  });

  it("removes credentials escaped inside JSON strings, without reading past their end", () => {
    const line = JSON.stringify({ command: `API_KEY="${SECRET}" TOKEN='x y' ok=1`, next: "v" });
    expect(plain(line)).toBe(
      JSON.stringify({ command: `API_KEY=${REDACTED} TOKEN=${REDACTED} ok=1`, next: "v" }),
    );
    const empty = JSON.stringify({ command: "API_KEY=", next: "v" });
    expect(plain(empty)).toBe(empty);
    expect(plain(`run TOKEN=\\'abc\\' done`)).toBe(`run TOKEN=${REDACTED} done`);
  });

  it("removes assignments with spaces and credential headers", () => {
    expect(plain(`api_key = "two words" and secret= x`)).toBe(
      `api_key = ${REDACTED} and secret= ${REDACTED}`,
    );
    expect(plain("Authorization: Basic dXNlcjpwYXNz\nx-api-key: abc\nhost: example")).toBe(
      `Authorization: Basic ${REDACTED}\nx-api-key: ${REDACTED}\nhost: example`,
    );
    expect(plain("basic usage: fine")).toBe("basic usage: fine");
  });

  it("removes many known secrets, escaped for patterns, in one pass", () => {
    const secrets = Array.from({ length: 500 }, (_, index) =>
      `secret.${String(index)}+(x)*`.padEnd(16, "z"),
    );
    const redact = redactor(...secrets);
    expect(redact(`${secrets[0] ?? ""} ${secrets[499] ?? ""} secret.0+(x)*`)).toBe(
      `${REDACTED} ${REDACTED} secret.0+(x)*`,
    );
  });

  it("keeps words that only resemble credentials", () => {
    expect(plain("xBearer abc bearer abc ask-aaaaaaaaaaaaaaaaaa monkey=banana")).toBe(
      "xBearer abc bearer abc ask-aaaaaaaaaaaaaaaaaa monkey=banana",
    );
  });
});

describe("redactValue", () => {
  it("redacts every text and keeps the structure and other values", () => {
    expect(
      redactValue(
        { a: [`x ${SECRET}`, 1, true, null], b: { c: SECRET }, d: undefined },
        redactor(SECRET),
      ),
    ).toEqual({ a: [`x ${REDACTED}`, 1, true, null], b: { c: REDACTED }, d: undefined });
    expect(redactValue(7, plain)).toBe(7);
    expect(redactValue(null, plain)).toBeNull();
  });
});

describe("redactFileText", () => {
  const redact = redactor(SECRET);

  it("redacts a JSON document decoded, keeping its layout", () => {
    const document = { command: `API_KEY="${"v".repeat(4)}"`, MY_KEY: "short", note: SECRET };
    const expected = { command: `API_KEY=${REDACTED}`, MY_KEY: REDACTED, note: REDACTED };
    expect(redactFileText(`${JSON.stringify(document, null, 2)}\n`, redact)).toBe(
      `${JSON.stringify(expected, null, 2)}\n`,
    );
    expect(redactFileText(JSON.stringify({ a: 1 }, null, "\t"), redact)).toBe(
      JSON.stringify({ a: 1 }, null, "\t"),
    );
    expect(redactFileText('{"a":1}', redact)).toBe('{"a":1}');
  });

  it("redacts JSON lines one by one and any other line as text", () => {
    const lines = [
      JSON.stringify({ command: 'TOKEN="abc def"' }),
      `partial":"TOKEN=\\"xyz\\"","runToken":"short"}`,
      "",
      `plain ${SECRET}`,
    ].join("\n");
    expect(redactFileText(lines, redact)).toBe(
      [
        JSON.stringify({ command: `TOKEN=${REDACTED}` }),
        `partial":"TOKEN=${REDACTED}","runToken":"${REDACTED}"}`,
        "",
        `plain ${REDACTED}`,
      ].join("\n"),
    );
    expect(redactFileText("  ", redact)).toBe("  ");
  });
});

describe("redactEnvironment", () => {
  it("keeps names in order and removes secret-looking values", () => {
    expect(
      redactEnvironment(
        {
          PATH: `/bin:${SECRET}`,
          OPENROUTER_KEY: "plain",
          monkey: "banana",
          openai_key: "lower",
          KEY: "bare",
          GITHUB_TOKEN: "t",
          MAX_TOKENS: "4096",
          DB_PASSWORD: "p",
          EMPTY: undefined,
          A_FIRST: "Bearer abc",
          KEYBOARD: "us",
        },
        redactor(SECRET),
      ),
    ).toEqual({
      A_FIRST: `Bearer ${REDACTED}`,
      DB_PASSWORD: REDACTED,
      GITHUB_TOKEN: REDACTED,
      KEYBOARD: "us",
      MAX_TOKENS: "4096",
      OPENROUTER_KEY: REDACTED,
      KEY: REDACTED,
      PATH: `/bin:${REDACTED}`,
      monkey: "banana",
      openai_key: REDACTED,
    });
    expect(Object.keys(redactEnvironment({ b: "1", a: "2", C: "3" }, plain))).toEqual([
      "C",
      "a",
      "b",
    ]);
  });
});
