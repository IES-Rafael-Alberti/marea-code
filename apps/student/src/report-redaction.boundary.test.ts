import { describe, expect, it } from "vitest";

import {
  MIN_SECRET_LENGTH,
  REDACTED,
  redactEnvironment,
  redactText,
  redactValue,
  secretsIn,
} from "./report-redaction.boundary.js";

const SECRET = "s".repeat(MIN_SECRET_LENGTH);

describe("secretsIn", () => {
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
    expect(secretsIn(JSON.stringify(document))).toEqual([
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
    expect(secretsIn(JSON.stringify({ token: "s".repeat(MIN_SECRET_LENGTH - 1) }))).toEqual([]);
    expect(secretsIn(JSON.stringify({ token: 1234567890123456 }))).toEqual([]);
    expect(secretsIn(JSON.stringify({ token: null }))).toEqual([]);
  });

  it("reads JSON lines and skips lines that are not JSON", () => {
    const lines = [
      JSON.stringify({ token: SECRET }),
      "not json",
      JSON.stringify({ token: SECRET }),
      JSON.stringify({ secret: "x".repeat(16) }),
    ].join("\n");
    expect(secretsIn(lines)).toEqual([SECRET, "x".repeat(16)]);
  });

  it("finds nothing in plain text", () => {
    expect(secretsIn(`token ${SECRET}`)).toEqual([]);
  });
});

describe("redactText", () => {
  it("removes known secrets, the longest first", () => {
    const long = `${SECRET}tail`;
    expect(redactText(`a ${long} b ${SECRET} c`, [SECRET, long])).toBe(
      `a ${REDACTED} b ${REDACTED} c`,
    );
  });

  it("ignores known values too short to be tokens and repeated values", () => {
    const short = "s".repeat(MIN_SECRET_LENGTH - 1);
    expect(redactText(`${short}!`, [short])).toBe(`${short}!`);
    expect(redactText(`${SECRET} ${SECRET}`, [SECRET, SECRET])).toBe(`${REDACTED} ${REDACTED}`);
  });

  it("removes bearer tokens, sk- keys and key-like assignments", () => {
    expect(redactText("Authorization: Bearer abc.def~+/=-_9 rest", [])).toBe(
      `Authorization: Bearer ${REDACTED} rest`,
    );
    expect(redactText("Bearer  spaced", [])).toBe(`Bearer ${REDACTED}`);
    expect(redactText("one Bearer x and Bearer y", [])).toBe(
      `one Bearer ${REDACTED} and Bearer ${REDACTED}`,
    );
    expect(redactText(`key sk-${"a".repeat(16)} and sk-${"b-".repeat(10)} end`, [])).toBe(
      `key ${REDACTED} and ${REDACTED} end`,
    );
    expect(redactText(`short sk-${"a".repeat(15)}`, [])).toBe(`short sk-${"a".repeat(15)}`);
    expect(
      redactText(
        "OPENAI_API_KEY=abc GH_TOKEN=def MY_SECRET_VALUE=ghi DB_PASSWORD=jkl other=mno",
        [],
      ),
    ).toBe(
      `OPENAI_API_KEY=${REDACTED} GH_TOKEN=${REDACTED} MY_SECRET_VALUE=${REDACTED} DB_PASSWORD=${REDACTED} other=mno`,
    );
    expect(redactText(`"API_KEY=v1" 'TOKEN=v2'`, [])).toBe(
      `"API_KEY=${REDACTED}" 'TOKEN=${REDACTED}'`,
    );
  });

  it("keeps words that only resemble credentials", () => {
    expect(redactText("xBearer abc bearer abc ask-aaaaaaaaaaaaaaaaaa", [])).toBe(
      "xBearer abc bearer abc ask-aaaaaaaaaaaaaaaaaa",
    );
  });
});

describe("redactValue", () => {
  it("redacts every text and keeps the structure and other values", () => {
    expect(
      redactValue({ a: [`x ${SECRET}`, 1, true, null], b: { c: SECRET }, d: undefined }, [SECRET]),
    ).toEqual({ a: [`x ${REDACTED}`, 1, true, null], b: { c: REDACTED }, d: undefined });
    expect(redactValue(7, [])).toBe(7);
    expect(redactValue(null, [])).toBeNull();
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
        [SECRET],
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
    expect(Object.keys(redactEnvironment({ b: "1", a: "2", C: "3" }, []))).toEqual(["C", "a", "b"]);
  });

  it("accepts the known secrets as any iterable", () => {
    expect(redactEnvironment({ PATH: SECRET }, new Set([SECRET]))).toEqual({ PATH: REDACTED });
  });
});
