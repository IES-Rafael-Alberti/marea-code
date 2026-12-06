/**
 * A problem report carries everything the student's computer knows about Marea, including the
 * conversation. Only credentials are removed: Marea's own tokens, wherever they appear, and values
 * that look like keys, so the report can be forwarded to Marea's developers.
 */
export const REDACTED = "[redacted]";

/** Shorter values are too likely to match ordinary text elsewhere, and no token is that short. */
export const MIN_SECRET_LENGTH = 16;
const SECRET_NAME = /token|secret|password|passwd|authorization|credential|api[-_]?key/iu;
/** Counters such as `inputTokens` are numbers and stay visible. */
const secretField = (name: string) => SECRET_NAME.test(name) && !/tokens$/iu.test(name);
/** Variables and assignments also hide every `*_KEY`, such as `OPENROUTER_KEY`, and `KEY`. */
const secretVariable = (name: string) => secretField(name) || /(?:^|_)key$/iu.test(name);

/** A JSON string field, as written in a file: `"name": "value"`. */
const JSON_FIELD = /("([\w.-]+)"\s*:\s*")((?:[^"\\\n]|\\.)*)(")/gu;
/** The same field inside another JSON string, as logs often store it: `\"name\":\"value\"`. */
const ESCAPED_JSON_FIELD = /(\\"([\w.-]+)\\"\s*:\s*\\")((?:[^"\\\n]|\\[^"\n])*)(\\")/gu;
/** `NAME=value`, `name="value"` or `name='value'`, as in shells, `.env` files and URLs. */
const ASSIGNMENT = /\b(\w+)=("[^"\n]*"|'[^'\n]*'|[^\s"'&]+)/gu;

function collect(value: unknown, field: string, into: Set<string>): void {
  if (typeof value === "string") {
    if (secretField(field) && value.length >= MIN_SECRET_LENGTH) into.add(value);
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
 * Adds the values stored under secret-looking names: in a JSON document, in JSON lines, and as
 * written in any text, so a file that is not JSON (a truncated one) still teaches them.
 */
export function learnSecrets(text: string, into: Set<string>): void {
  const whole = parsed(text);
  for (const document of whole === undefined ? text.split("\n").map(parsed) : [whole])
    collect(document, "", into);
  for (const pattern of [JSON_FIELD, ESCAPED_JSON_FIELD])
    for (const [, , name, value] of text.matchAll(pattern))
      if (secretField(String(name)) && String(value).length >= MIN_SECRET_LENGTH)
        into.add(String(value));
}

/** Adds the values of environment variables whose names look like credentials. */
export function learnEnvironmentSecrets(
  environment: Readonly<Record<string, string | undefined>>,
  into: Set<string>,
): void {
  for (const [name, value] of Object.entries(environment))
    if (value !== undefined && secretVariable(name) && value.length >= MIN_SECRET_LENGTH)
      into.add(value);
}

export type Redactor = (text: string) => string;

/**
 * Removes the known secrets, longest first so one secret inside another leaves no remainder,
 * then secret-named JSON fields of any length, bearer tokens, `sk-` keys and secret assignments.
 */
export function createRedactor(secrets: ReadonlySet<string>): Redactor {
  const known = [...secrets]
    .filter((secret) => secret.length >= MIN_SECRET_LENGTH)
    .sort((left, right) => right.length - left.length);
  const field = (whole: string, start: string, name: string, value: string, end: string) =>
    secretField(name) && value !== "" ? `${start}${REDACTED}${end}` : whole;
  return (text) => {
    let result = text;
    for (const secret of known) result = result.replaceAll(secret, REDACTED);
    return result
      .replace(JSON_FIELD, field)
      .replace(ESCAPED_JSON_FIELD, field)
      .replace(/\bBearer\s+[\w.~+/=-]+/gu, `Bearer ${REDACTED}`)
      .replace(/\bsk-[\w-]{16,}/gu, REDACTED)
      .replace(ASSIGNMENT, (whole, name: string) =>
        secretVariable(name) ? `${name}=${REDACTED}` : whole,
      );
  };
}

/** Every text inside a JSON-like value, redacted; the structure stays as it was. */
export function redactValue(value: unknown, redact: Redactor): unknown {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, redact));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactValue(item, redact)]),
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
    result[name] = secretVariable(name) ? REDACTED : redact(value);
  }
  return result;
}
