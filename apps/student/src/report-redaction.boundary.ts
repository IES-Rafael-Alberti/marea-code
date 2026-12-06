import {
  addKnownSecret,
  knownSecretMatcher,
  type KnownSecrets,
  type Replacement,
} from "./report-known-secrets.js";

/**
 * A problem report carries everything the student's computer knows about Marea, including the
 * conversation, so precision comes first. Marea's own tokens and the values of credential
 * variables are guaranteed to go, wherever and however they are written (see
 * `report-known-secrets.ts`). Other credentials go on a best-effort basis, through rules that
 * only replace a value's text and never change the structure around it:
 *
 * - JSON string fields under a credential name, also escaped inside another JSON string;
 * - `UPPER_CASE_NAME=value` assignments, and quoted values in code (`name = "…"`, `name: '…'`);
 * - `Authorization`, `Proxy-Authorization` and `X-Api-Key` header values;
 * - `sk-…` keys, credential-shaped `Bearer`/`Basic`/`Token` values, URL passwords, PEM keys.
 */
export const REDACTED = "[redacted]";

const SECRET_WORD =
  /token(?!s)|secret|passw(?:or)?d|pwd|api[_-]?key|authorization|credential|private[_-]?key|access[_-]?key/iu;
/** Fields of Marea's own state whose names look like credentials but hold ids, URLs or counts. */
const NOT_SECRET = new Set([
  "key",
  "eventKeys",
  "idempotencyKey",
  "tokenBasis",
  "authorizationUrl",
  "inputTokenCeiling",
  "inputCostUnitsPerToken",
  "outputCostUnitsPerToken",
]);

/** A credential name: one with a credential word, or an upper-case `*_KEY` variable. */
export const secretName = (name: string): boolean =>
  !NOT_SECRET.has(name) && (SECRET_WORD.test(name) || /^[A-Z0-9_-]*[_-]KEY$/u.test(name));

/** `token` as `[tT][oO][kK][eE][nN]`, since the rules that use it are case-sensitive. */
const anyCase = (word: string) =>
  word.replace(/[a-z]/gu, (letter) => `[${letter}${letter.toUpperCase()}]`);
/**
 * Only names that may be credentials match at all, so a rule never takes in an ordinary
 * assignment, such as a whole JSON string, and hides what is inside it from the next match.
 */
const hint = (characters: string) =>
  String.raw`(?=${characters}{0,63}?(?:${anyCase("token|secret|passw|pwd|authorization|credential|(?:api|private|access)[_-]?key")}|[_-]KEY))`;
const JSON_NAME = String.raw`(?<name>${hint(String.raw`[^"\\\n]`)}[^"\\\n]{1,64})`;

const WS = String.raw`[ \t\r\n]*`;
const JSON_STRING = String.raw`"(?:[^"\\\n]|\\.)*"`;
/** A JSON string written inside another one: `\"…\"`, where `\\\"` is an escaped quote. */
const ESCAPED_STRING = String.raw`\\"(?:[^\\"\n]|\\[^\\"\n]|\\\\(?:\\"|\\\\|[^\\"\n]))*\\"`;

/** Each rule names its parts: everything kept before the value, the name and the value. */
const ASSIGNMENTS = [
  // "name": "value" or "name": ["value", …], whatever JSON whitespace surrounds the colon.
  new RegExp(
    String.raw`(?<prefix>(?<![\w\\])"${JSON_NAME}"${WS}:${WS})(?<value>${JSON_STRING}|\[${WS}(?:${JSON_STRING}(?:${WS},${WS}${JSON_STRING})*)?${WS}\])`,
    "gu",
  ),
  // \"name\": \"value\" inside another JSON string.
  new RegExp(
    String.raw`(?<prefix>(?<!\\)\\"${JSON_NAME}\\"[ \t]*:[ \t]*)(?<value>${ESCAPED_STRING})`,
    "gu",
  ),
  // UPPER_NAME=value; a double quote counts only when it ends the assignment, so a quote that
  // closes the JSON string around `NAME=` is never taken for the value.
  new RegExp(
    String.raw`(?<prefix>(?<![\w$.-])(?<name>${hint("[A-Z0-9_]")}[A-Z][A-Z0-9_]{0,63})=)(?<value>${ESCAPED_STRING}|"(?:[^"\\\n]|\\.)*"(?=[\s;&|)]|$)|'[^'\n]*'|[^\s"'\\]+)`,
    "gu",
  ),
  // name = "…", name: '…', name := "…", 'name' => '…', ["name"] = "…": quoted values only.
  new RegExp(
    String.raw`(?<prefix>(?<![\w$.-])(?<quote>["']?)(?<name>${hint(String.raw`[\w$.-]`)}[A-Za-z_$][\w$.-]{0,63})\k<quote>\]?[ \t]*(?::=|=>|=|:)[ \t]*)(?<value>${ESCAPED_STRING}|"(?:[^"\\\n]|\\.)*"(?=[\s,;.)\]}>']|$)|'(?:[^'\\\n]|\\.)*'(?=[\s,;.)\]}>"]|$))`,
    "gu",
  ),
  // Headers whose whole value is a credential, whatever its scheme, to the end of the line.
  /(?<prefix>(?<![\w-])(?<name>(?:proxy-)?authorization|x-api-key)[ \t]*:[ \t]*)(?<value>[^\r\n"'\\]*[^\s"'\\])/giu,
];
const ARRAY_STRING = new RegExp(JSON_STRING, "gu");

interface Parts {
  readonly prefix: string;
  readonly name: string;
  readonly value: string;
}

const partsOf = (match: RegExpExecArray) => match.groups as unknown as Parts;
const openingQuote = (value: string) => /^(?:\\"|["'])/u.exec(value)?.[0] ?? "";

/** The secret texts of a value: each string of an array, or the value without its quotes. */
function contents(value: string): string[] {
  if (value.startsWith("["))
    return [...value.matchAll(ARRAY_STRING)].map(([text]) => text.slice(1, -1));
  const quote = openingQuote(value);
  return [value.slice(quote.length, value.length - quote.length)];
}

/** The value with its text replaced and its quotes kept; empty strings stay as they are. */
function hidden(value: string): string {
  if (value.startsWith("["))
    return value.replace(ARRAY_STRING, (text) => (text === '""' ? text : `"${REDACTED}"`));
  const quote = openingQuote(value);
  return value.length === 2 * quote.length ? value : `${quote}${REDACTED}${quote}`;
}

/** Adds the values a text assigns to credential names, such as Marea's tokens. */
export function learnSecrets(text: string, into: KnownSecrets): void {
  for (const pattern of ASSIGNMENTS)
    for (const match of text.matchAll(pattern)) {
      if (into.overflow) return;
      const { name, value } = partsOf(match);
      if (secretName(name)) for (const content of contents(value)) addKnownSecret(into, content);
    }
}

/** Adds the values of environment variables with credential names. */
export function learnEnvironmentSecrets(
  environment: Readonly<Record<string, string | undefined>>,
  into: KnownSecrets,
): void {
  for (const [name, value] of Object.entries(environment))
    if (value !== undefined && secretName(name)) addKnownSecret(into, value);
}

type Pass = (text: string) => Iterable<Replacement>;

/** A rule as a pass: every match whose replacement differs from it. */
function rule(pattern: RegExp, replace: (match: RegExpExecArray) => string): Pass {
  return function* (text) {
    for (const match of text.matchAll(pattern)) {
      const replacement = replace(match);
      if (replacement !== match[0])
        yield { start: match.index, end: match.index + match[0].length, text: replacement };
    }
  };
}

const assignment = (match: RegExpExecArray) => {
  const { prefix, name, value } = partsOf(match);
  return secretName(name) ? `${prefix}${hidden(value)}` : match[0];
};

const RULES: readonly Pass[] = [
  rule(
    /-----BEGIN (?<kind>(?:[A-Z]+ )*)PRIVATE KEY-----[\s\S]{0,16384}?-----END \k<kind>PRIVATE KEY-----/gu,
    ([, kind]) =>
      `-----BEGIN ${String(kind)}PRIVATE KEY-----${REDACTED}-----END ${String(kind)}PRIVATE KEY-----`,
  ),
  ...ASSIGNMENTS.map((pattern) => rule(pattern, assignment)),
  rule(
    /(?<![\w-])(bearer|basic|token)([ \t]+)[A-Za-z0-9._~+/=-]{16,}/giu,
    ([, scheme, space]) => `${String(scheme)}${String(space)}${REDACTED}`,
  ),
  rule(/(?<![\w-])sk-[\w-]{16,}/gu, () => REDACTED),
  rule(
    /(?<![\w+.-])([a-z][\w+.-]{0,31}:\/\/)[^\s/?#@:"'\\]+:[^\s/?#@"'\\]*@/giu,
    ([, scheme]) => `${String(scheme)}${REDACTED}@`,
  ),
];

/**
 * Applies the replacements of one pass, and moves `from` along: the kept part starts at the same
 * place, or at the start of a replacement that spans it.
 */
function applied(
  text: string,
  from: number,
  replacements: Iterable<Replacement>,
): [string, number] {
  let result = "";
  let last = 0;
  let cut: number | undefined;
  for (const { start, end, text: replacement } of replacements) {
    if (cut === undefined && end > from) cut = result.length + Math.min(start, from) - last;
    result += text.slice(last, start) + replacement;
    last = end;
  }
  cut ??= result.length + from - last;
  return [result + text.slice(last), cut];
}

/** Redacts a whole text, and returns the redacted text from where `from` was. */
export type Redactor = (text: string, from?: number) => string;

/** Known secrets go first, the longest at each place, then each rule in turn. */
export function createRedactor(secrets: ReadonlySet<string>): Redactor {
  const passes = [knownSecretMatcher(secrets, REDACTED), ...RULES];
  return (text, from = 0) => {
    let current = text;
    let cut = from;
    for (const pass of passes) [current, cut] = applied(current, cut, pass(current));
    return current.slice(cut);
  };
}

/** Every text inside a JSON-like value, redacted; values under credential names go. */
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

/** Environment variables keep their names, sorted; values under credential names go. */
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
