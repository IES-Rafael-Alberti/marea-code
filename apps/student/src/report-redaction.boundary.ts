/**
 * A problem report carries everything the student's computer knows about Marea, including the
 * conversation. Only credentials are removed: Marea's own tokens, wherever they appear, and values
 * that look like keys, so the report can be forwarded to Marea's developers.
 */
export const REDACTED = "[redacted]";

/** Shorter values are too likely to match ordinary text, and no token is that short. */
export const MIN_SECRET_LENGTH = 16;
const SECRET_NAME = /token|secret|password|passwd|authorization|credential|api[-_]?key/iu;
/** Counters such as `inputTokens` are numbers and stay visible. */
const secretField = (name: string) => SECRET_NAME.test(name) && !/tokens$/iu.test(name);
/** Environment variables also hide every `*_KEY`, such as `OPENROUTER_KEY`, and `KEY` itself. */
const secretVariable = (name: string) => secretField(name) || /(?:^|_)key$/iu.test(name);

const PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\bBearer\s+[\w.~+/=-]+/gu, `Bearer ${REDACTED}`],
  [/\bsk-[\w-]{16,}/gu, REDACTED],
  [/\b(\w*(?:KEY|TOKEN|SECRET|PASSWORD)\w*)=[^\s"']+/gu, `$1=${REDACTED}`],
];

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

/** Secret values stored under a secret-looking name, in a JSON document or in JSON lines. */
export function secretsIn(text: string): readonly string[] {
  const found = new Set<string>();
  const whole = parsed(text);
  const documents = whole === undefined ? text.split("\n").map(parsed) : [whole];
  for (const document of documents) collect(document, "", found);
  return [...found];
}

/** Known secrets first, longest first so one secret inside another leaves no remainder. */
export function redactText(text: string, secrets: Iterable<string>): string {
  let result = text;
  const known = [...secrets].filter((secret) => secret.length >= MIN_SECRET_LENGTH);
  for (const secret of known.sort((left, right) => right.length - left.length))
    result = result.replaceAll(secret, REDACTED);
  for (const [pattern, replacement] of PATTERNS) result = result.replace(pattern, replacement);
  return result;
}

/** Every text inside a JSON-like value, redacted; the structure stays as it was. */
export function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactValue(item, secrets)]),
    );
  return value;
}

/** Environment variables keep their names, sorted; values under secret-looking names go. */
export function redactEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  secrets: Iterable<string>,
): Record<string, string> {
  const known = [...secrets];
  const result: Record<string, string> = {};
  for (const name of Object.keys(environment).sort()) {
    const value = environment[name];
    if (value === undefined) continue;
    result[name] = secretVariable(name) ? REDACTED : redactText(value, known);
  }
  return result;
}
