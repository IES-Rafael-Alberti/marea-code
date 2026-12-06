/**
 * A problem report carries everything the student's computer knows about Marea, including the
 * conversation. Only credentials are removed, with a small set of rules that work on the text as
 * written, so everything else keeps its exact content and size:
 *
 * 1. Known secrets (Marea's tokens and credential variables), as found, decoded from a JSON
 *    string and escaped inside one, wherever they appear.
 * 2. A value assigned to a credential-like name: `name=value`, `"name": "value"`, `name: 'v'`,
 *    `name=\"v\"` inside a JSON string, and headers such as `Authorization: …` to the line end.
 * 3. `sk-…` keys and `Bearer`, `Basic` or `Token` followed by a value.
 * 4. The user and password in a URL.
 */
export const REDACTED = "[redacted]";

/** Shorter values are too likely to match ordinary text elsewhere, and no token is that short. */
export const MIN_SECRET_LENGTH = 16;
/** Beyond this many known secrets, a report keeps no file content at all. */
export const MAX_KNOWN_SECRETS = 10_000;

const SECRET_WORD = /key|token|secret|pwd|pass|auth|credential|private/iu;
/** Counters such as `inputTokens` are numbers and stay visible. */
export const secretName = (name: string): boolean =>
  SECRET_WORD.test(name) && !/tokens$/iu.test(name);

/** A value in quotes inside a JSON string: `\"…\"`, where `\\\"` is an escaped quote. */
const ESCAPED_DOUBLE = String.raw`\\"(?:[^\\"\n]|\\[^\\"\n]|\\\\(?:\\"|\\\\|[^\\"\n]))*\\"`;
const ESCAPED_SINGLE = String.raw`\\'(?:[^\\'\n]|\\[^'\n])*\\'`;
/** Never a quote that closes a JSON string: `"API_KEY="` followed by `,` or `}` is empty. */
const DOUBLE = String.raw`"(?!\s*[,}\]:]|\s*$)(?:[^"\\\n]|\\.)*"`;
const SINGLE = String.raw`'(?:[^'\\\n]|\\.)*'`;
const UNQUOTED = String.raw`[^\s"'\\]+`;
const NAME = String.raw`(?<![\w-])(\\?["']?)((?=[\w.-]{0,64}?(?:key|token|secret|pwd|pass|auth|credential|private))[\w.-]{1,64})\1`;
const ASSIGNMENT = new RegExp(
  `${NAME}([ \\t]*[=:][ \\t]*)(${ESCAPED_DOUBLE}|${ESCAPED_SINGLE}|${DOUBLE}|${SINGLE}|${UNQUOTED})`,
  "giu",
);
/** Headers whose whole value is a credential, whatever its scheme: to the line end or quote. */
const HEADER = new RegExp(
  String.raw`(?<![\w-])(\\?["']?)((?:proxy-)?authorization|x-api-key)\1([ \t]*[=:][ \t]*)(${ESCAPED_DOUBLE}|${DOUBLE}|${SINGLE}|[^\n"'\\]+)`,
  "giu",
);
const SCHEME = /(?<![\w-])(bearer|basic|token)([ \t]+)([^\s"'\\[]+)/giu;
const KEY_LIKE = /(?<![\w-])sk-[\w-]{16,}/gu;
const USERINFO = /(?<![\w+.-])([a-z][\w+.-]{0,31}:\/\/)[^\s/@"'\\]+@/giu;

/** What the assignment and header rules would remove, without the quotes. */
function assignedValues(text: string): string[] {
  const values: string[] = [];
  for (const pattern of [HEADER, ASSIGNMENT])
    for (const [, , name, , value] of text.matchAll(pattern))
      if (secretName(String(name))) values.push(String(value).replace(/^\\?["']|\\?["']$/gu, ""));
  return values;
}

function decoded(value: string): string | undefined {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return undefined;
  }
}

/** A secret as found, decoded from a JSON string, and as written inside one. */
function addSecret(value: string, into: Set<string>): void {
  if (value.length < MIN_SECRET_LENGTH) return;
  into.add(value);
  into.add(JSON.stringify(value).slice(1, -1));
  const plain = decoded(value);
  if (plain !== undefined && plain.length >= MIN_SECRET_LENGTH) into.add(plain);
}

/** Adds the values a text assigns to credential-like names, such as Marea's tokens. */
export function learnSecrets(text: string, into: Set<string>): void {
  for (const value of assignedValues(text)) addSecret(value, into);
}

/** Adds the values of environment variables whose names look like credentials. */
export function learnEnvironmentSecrets(
  environment: Readonly<Record<string, string | undefined>>,
  into: Set<string>,
): void {
  for (const [name, value] of Object.entries(environment))
    if (value !== undefined && secretName(name)) addSecret(value, into);
}

export type Redactor = (text: string) => string;

const escapedPattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Applies the four rules; known secrets go in one pass, the longest first. */
export function createRedactor(secrets: ReadonlySet<string>): Redactor {
  const known = [...secrets]
    .filter((secret) => secret.length >= MIN_SECRET_LENGTH)
    .sort((left, right) => right.length - left.length)
    .map(escapedPattern);
  const knownPattern = known.length === 0 ? undefined : new RegExp(known.join("|"), "gu");
  // Quotes stay, so JSON and source code keep their shape; an empty value stays as it is.
  const assigned = (
    whole: string,
    quote: string,
    name: string,
    separator: string,
    value: string,
  ) => {
    const open = /^\\?["']/u.exec(value)?.[0] ?? "";
    if (!secretName(name) || value.length === 2 * open.length) return whole;
    return `${quote}${name}${quote}${separator}${open}${REDACTED}${open}`;
  };
  return (text) =>
    (knownPattern === undefined ? text : text.replace(knownPattern, REDACTED))
      .replace(HEADER, assigned)
      .replace(ASSIGNMENT, assigned)
      .replace(SCHEME, (_whole, scheme: string, space: string) => `${scheme}${space}${REDACTED}`)
      .replace(KEY_LIKE, REDACTED)
      .replace(USERINFO, `$1${REDACTED}@`);
}

/** Every text inside a JSON-like value, redacted; values under secret-looking names go. */
export function redactValue(value: unknown, redact: Redactor, field = ""): unknown {
  if (typeof value === "string")
    return secretName(field) && value !== "" ? REDACTED : redact(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, redact, field));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactValue(item, redact, key)]),
    );
  return value;
}

/** Environment variables keep their names, sorted; values under secret-looking names go. */
export function redactEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  redact: Redactor,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of Object.keys(environment).sort()) {
    const value = environment[name];
    if (value === undefined) continue;
    result[name] = secretName(name) ? REDACTED : redact(value);
  }
  return result;
}
