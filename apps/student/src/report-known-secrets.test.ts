import { describe, expect, it } from "vitest";

import {
  addKnownSecret,
  createKnownSecrets,
  knownSecretMatcher,
  MAX_KNOWN_SECRET_CHARACTERS,
  MAX_KNOWN_SECRETS,
  MAX_SECRET_LENGTH,
  MIN_SECRET_LENGTH,
} from "./report-known-secrets.js";

const filled = (count: number, length: number) =>
  Array.from({ length: count }, (_, index) => String(index).padStart(length, "s"));

describe("addKnownSecret", () => {
  it("keeps a secret as found, escaped inside a JSON string and decoded from one", () => {
    const secrets = createKnownSecrets();
    addKnownSecret(secrets, 'abc\\"defghijklmnopqr');
    addKnownSecret(secrets, String.raw`abc\qdefghijklmnopqr`);
    expect([...secrets.values]).toEqual([
      'abc\\"defghijklmnopqr',
      'abc\\\\\\"defghijklmnopqr',
      'abc"defghijklmnopqr',
      String.raw`abc\qdefghijklmnopqr`,
      String.raw`abc\\qdefghijklmnopqr`,
    ]);
    expect(secrets.characters).toBe(20 + 22 + 19 + 20 + 21);
  });

  it("skips values too short or too long to be kept, without overflowing", () => {
    const secrets = createKnownSecrets();
    addKnownSecret(secrets, "s".repeat(MIN_SECRET_LENGTH - 1));
    addKnownSecret(secrets, "s".repeat(MAX_SECRET_LENGTH + 1));
    addKnownSecret(secrets, "s".repeat(MAX_SECRET_LENGTH));
    expect(secrets.values.size).toBe(1);
    expect(secrets.overflow).toBe(false);
  });

  it("overflows at the most secrets it keeps, and keeps no more", () => {
    const secrets = createKnownSecrets();
    for (const secret of filled(MAX_KNOWN_SECRETS, MIN_SECRET_LENGTH))
      addKnownSecret(secrets, secret);
    expect(secrets.overflow).toBe(false);
    addKnownSecret(secrets, "x".repeat(MIN_SECRET_LENGTH));
    addKnownSecret(secrets, "y".repeat(MIN_SECRET_LENGTH));
    expect(secrets.values.size).toBe(MAX_KNOWN_SECRETS);
    expect(secrets.overflow).toBe(true);
  });

  it("overflows at the most characters it keeps", () => {
    const secrets = createKnownSecrets();
    const count = MAX_KNOWN_SECRET_CHARACTERS / MAX_SECRET_LENGTH;
    for (const secret of filled(count, MAX_SECRET_LENGTH)) addKnownSecret(secrets, secret);
    expect(secrets.overflow).toBe(false);
    addKnownSecret(secrets, "x".repeat(MIN_SECRET_LENGTH));
    expect(secrets.characters).toBe(MAX_KNOWN_SECRET_CHARACTERS);
    expect(secrets.overflow).toBe(true);
  });
});

describe("knownSecretMatcher", () => {
  const S = "s".repeat(MIN_SECRET_LENGTH);
  const spans = (secrets: string[], text: string) => [
    ...knownSecretMatcher(new Set(secrets), "R")(text),
  ];

  it("finds every secret, the longest where several start at one place", () => {
    expect(spans([S, `${S}tail`, `${S}t`], `a ${S}tail ${S}${S}`)).toEqual([
      { start: 2, end: 22, text: "R" },
      { start: 23, end: 39, text: "R" },
      { start: 39, end: 55, text: "R" },
    ]);
  });

  it("finds nothing in text that only shares a beginning with a secret", () => {
    expect(spans([`${S}x`], `${S}y s${"s".repeat(14)}`)).toEqual([]);
    expect(spans([], S)).toEqual([]);
  });

  it("stays fast with the most secrets on a long text", () => {
    const secrets = filled(MAX_KNOWN_SECRETS, 64);
    const started = performance.now();
    const found = spans(secrets, `${"0123456789abcdef".repeat(65_536)}${secrets[7] ?? ""}`);
    expect(found).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
