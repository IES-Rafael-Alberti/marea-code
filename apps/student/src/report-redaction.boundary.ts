/**
 * A problem report carries everything the student's computer knows about Marea, including the
 * conversation. Only credentials are removed: values stored under credential-like names, wherever
 * else they appear, and values that look like keys, so the report can be forwarded to Marea's
 * developers.
 */
export const REDACTED = "[redacted]";

/** Shorter values are too likely to match ordinary text elsewhere, and no token is that short. */
export const MIN_SECRET_LENGTH = 16;
const SECRET_NAME = /token|secret|password|passwd|authorization|credential|api[-_]?key/iu;

/**
 * One rule for JSON fields, variables, assignments and headers: `runToken`, `api_key`,
 * `OPENROUTER_KEY`, `x-api-key` or `KEY`. Counters such as `inputTokens` stay visible.
 */
export const secretName = (name: string): boolean =>
  (SECRET_NAME.test(name) || /(?:^|[_-])key$/iu.test(name)) && !/tokens$/iu.test(name);

/** A JSON string field, as written in a file: `"name": "value"`. */
const JSON_FIELD = /("([\w.-]+)"\s*:\s*")((?:[^"\\\n]|\\.)*)(")/gu;
/** The same field inside another JSON string, as logs often store it: `\"name\":\"value\"`. */
const ESCAPED_JSON_FIELD = /(\\"([\w.-]+)\\"\s*:\s*\\")((?:[^"\\\n]|\\[^"\n])*)(\\")/gu;
/**
 * `NAME=value`, `name = "value"`, `name='value'`, and the same inside a JSON string, where the
 * quotes are escaped (`NAME=\"value\"`). A plain quote must end the value, so a JSON string that
 * only contains `NAME=` is never read past its closing quote.
 */
const ASSIGNMENT =
  /\b(\w+)([ \t]*=[ \t]*)(\\"(?:[^"\\\n]|\\[^"\n])*\\"|\\'(?:[^'\\\n]|\\[^'\n])*\\'|"[^"\n]*"(?=[\s;&|)]|$)|'[^'\n]*'(?=[\s;&|)]|$)|[^\s"'&\\,;]+)/gu;
/** `Authorization: Basic …` and `Bearer …`, wherever they appear. */
const SCHEME = /\b([Aa]uthorization:[ \t]*Basic|Bearer)\s+([\w.~+/=-]+)/gu;
/** `x-api-key: value`, as in headers and simple configuration files. */
const HEADER = /\b([\w-]+)([ \t]*:[ \t]*)(?!(?:Bearer|Basic)\s)([^\s"'[\\,;{}]+)/gu;
const KEY_LIKE = /\bsk-[\w-]{16,}/gu;

const unquoted = (value: string): string => value.replace(/^\\?["']|\\?["']$/gu, "");

/** Every value the patterns above would remove, as written in the text. */
function writtenCredentials(text: string): string[] {
  const values: string[] = [];
  for (const pattern of [JSON_FIELD, ESCAPED_JSON_FIELD])
    for (const [, , name, value] of text.matchAll(pattern))
      if (secretName(String(name))) values.push(String(value));
  for (const [, name, , value] of text.matchAll(ASSIGNMENT))
    if (secretName(String(name))) values.push(unquoted(String(value)));
  for (const [, name, , value] of text.matchAll(HEADER))
    if (secretName(String(name))) values.push(String(value));
  for (const [, , value] of text.matchAll(SCHEME)) values.push(String(value));
  for (const [value] of text.matchAll(KEY_LIKE)) values.push(value);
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

function collect(value: unknown, field: string, into: Set<string>): void {
  if (typeof value === "string") {
    if (secretName(field)) addSecret(value, into);
    for (const written of writtenCredentials(value)) addSecret(written, into);
  } else if (Array.isArray(value)) {
    for (const item of value) collect(item, field, into);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) collect(item, key, into);
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Adds the credentials in a text: values under secret-looking names in a JSON document or JSON
 * lines, including assignments inside their strings, and every credential as written in the
 * text, so a file that is not JSON (a truncated one, or a part of one) still teaches them.
 */
export function learnSecrets(text: string, into: Set<string>): void {
  const whole = parsed(text);
  for (const document of whole === undefined ? text.split("\n").map(parsed) : [whole])
    collect(document, "", into);
  for (const written of writtenCredentials(text)) addSecret(written, into);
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

/**
 * Removes the known secrets in one pass, the longest first so one inside another leaves no
 * remainder, then secret-named fields of any length, schemes, headers, `sk-` keys and
 * assignments.
 */
export function createRedactor(secrets: ReadonlySet<string>): Redactor {
  const known = [...secrets]
    .filter((secret) => secret.length >= MIN_SECRET_LENGTH)
    .sort((left, right) => right.length - left.length)
    .map(escapedPattern);
  const knownPattern = known.length === 0 ? undefined : new RegExp(known.join("|"), "gu");
  const field = (whole: string, start: string, name: string, value: string, end: string) =>
    secretName(name) && value !== "" ? `${start}${REDACTED}${end}` : whole;
  const named = (whole: string, name: string, separator: string) =>
    secretName(name) ? `${name}${separator}${REDACTED}` : whole;
  return (text) =>
    (knownPattern === undefined ? text : text.replace(knownPattern, REDACTED))
      .replace(JSON_FIELD, field)
      .replace(ESCAPED_JSON_FIELD, field)
      .replace(SCHEME, (_whole, scheme: string) => `${scheme} ${REDACTED}`)
      .replace(KEY_LIKE, REDACTED)
      .replace(HEADER, named)
      .replace(ASSIGNMENT, named);
}

function redactDecoded(value: unknown, field: string, redact: Redactor): unknown {
  if (typeof value === "string")
    return secretName(field) && value !== "" ? REDACTED : redact(value);
  if (Array.isArray(value)) return value.map((item) => redactDecoded(item, field, redact));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactDecoded(item, key, redact)]),
    );
  return value;
}

/** Every text inside a JSON-like value, redacted; values under secret-looking names go. */
export function redactValue(value: unknown, redact: Redactor): unknown {
  return redactDecoded(value, "", redact);
}

/**
 * A collected file, redacted. JSON documents and JSON lines are redacted value by value, decoded,
 * so escaping cannot hide a credential, and written again; any other text, such as a truncated
 * line, is redacted as text.
 */
export function redactFileText(text: string, redact: Redactor): string {
  const whole = text.trim() === "" ? undefined : parsed(text);
  if (whole !== undefined) {
    const indent = /\n(\t| +)/u.exec(text.trimEnd())?.[1] ?? "";
    const ending = text.endsWith("\n") ? "\n" : "";
    return `${JSON.stringify(redactValue(whole, redact), null, indent)}${ending}`;
  }
  return text
    .split("\n")
    .map((line) => {
      const value = line.trim() === "" ? undefined : parsed(line);
      return value === undefined ? redact(line) : JSON.stringify(redactValue(value, redact));
    })
    .join("\n");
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
