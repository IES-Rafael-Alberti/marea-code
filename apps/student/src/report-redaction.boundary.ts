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
 * `report-known-secrets.ts`): they are learned only from the environment and from JSON fields
 * under credential names. Other credentials go on a best-effort basis, where they stand, through
 * rules that only replace a value's text and never change the structure around it:
 *
 * - JSON string fields under a credential name, also escaped inside another JSON string;
 * - `UPPER_CASE_NAME=value` assignments, and quoted values in code (`name = "…"`, `name: '…'`);
 * - `Authorization`, `Proxy-Authorization` and `X-Api-Key` header lines;
 * - well-known token shapes, credential-shaped `Bearer`/`Basic`/`Token` values, URL
 *   credentials and PEM keys.
 */
export const REDACTED = "[redacted]";

const SECRET_WORD =
  /token(?!s)|secret|passw(?:or)?d|(?<![a-z0-9])pwd(?![a-z0-9])|api[_-]?key|authorization|credential|private[_-]?key|access[_-]?key/iu;
/**
 * Names that look like credentials but hold ids, URLs, counts or the working directory. Marea's
 * ids `key`, `eventKeys` and `idempotencyKey` need no entry: a bare `key` is no credential word.
 */
const NOT_SECRET = new Set([
  "tokenBasis",
  "authorizationUrl",
  "inputTokenCeiling",
  "inputCostUnitsPerToken",
  "outputCostUnitsPerToken",
  "PWD",
  "pwd",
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
const escapedString = (most: string) =>
  String.raw`\\"(?:[^\\"\n]|\\[^\\"\n]|\\\\(?:\\"|\\\\|[^\\"\n]))${most}\\"`;
/**
 * A double-quoted value of at most 1,024 characters that is not just the comma or colon between
 * two JSON strings, as in `["API_KEY=", " x"]`.
 */
const QUOTED = String.raw`"(?![ \t]*[,:][ \t]*")(?:[^"\\\n]|\\.){0,1024}"`;
/** A single-quoted value, never across a double quote or backslash of the text around it. */
const SINGLE_QUOTED = String.raw`'[^'"\\\n]{0,1024}'`;

/** Rules that read JSON, whose values are learned as secrets wherever else they appear. */
const STRUCTURAL = [
  // "name": "value" or "name": ["value", …], whatever JSON whitespace surrounds the colon.
  new RegExp(
    String.raw`(?<prefix>(?<![\w\\])"${JSON_NAME}"${WS}:${WS})(?<value>${JSON_STRING}|\[${WS}(?:${JSON_STRING}(?:${WS},${WS}${JSON_STRING})*${WS})?\])`,
    "gu",
  ),
  // \"name\": \"value\" inside another JSON string.
  new RegExp(
    String.raw`(?<prefix>(?<!\\)\\"${JSON_NAME}\\"[ \t]*:[ \t]*)(?<value>${escapedString("*")})`,
    "gu",
  ),
];

/** Rules that remove a value where it stands, and nowhere else. */
const IN_PLACE = [
  // UPPER_NAME=value; a quoted value ends the assignment, a bare one stops before punctuation
  // that shells and JSON give a meaning, so `TOKEN=abc;echo x` keeps `;echo x`. An escaped
  // value, TOKEN=\"…\", is the next rule's.
  new RegExp(
    String.raw`(?<prefix>(?<![\w$.-])(?<name>${hint("[A-Z0-9_]")}[A-Z][A-Z0-9_]{0,63})=)(?<value>${QUOTED}(?=[\s;&|)]|$)|${SINGLE_QUOTED}|[^\s"'\\,;&|)}\]<>\x60]{1,1024})`,
    "gu",
  ),
  // name = "…", name: '…', name := "…", 'name' => '…', ["name"] = "…": quoted values only.
  new RegExp(
    String.raw`(?<prefix>(?<![\w$.-])(?<quote>["']?)(?<name>${hint(String.raw`[\w$.-]`)}[A-Za-z_$][\w$.-]{0,63})\k<quote>\]?[ \t]*(?::=|=>|=|:)[ \t]*)(?<value>${escapedString("{0,1024}")}|${QUOTED}(?=[\s,;.)\]}>']|$)|${SINGLE_QUOTED}(?=[\s,;.)\]}>"]|$))`,
    "gu",
  ),
  // Header lines, at the start of a line or a quoted string: the scheme and one credential. The
  // line start is checked only after the name, so ordinary text costs no look back.
  /(?<prefix>(?<name>(?:proxy-)?authorization|x-api-key)(?<=(?:^|[\r\n"']|\\[nr])[ \t]{0,64}(?:(?:proxy-)?authorization|x-api-key))[ \t]{0,64}:[ \t]{0,64})(?<value>(?:[a-z][\w-]{0,31}[ \t]+)?[\w.~+/=-]{1,4096})/giu,
];
const ARRAY_STRING = new RegExp(JSON_STRING, "gu");

interface Parts {
  readonly prefix: string;
  readonly name: string;
  readonly value: string;
}

const partsOf = (match: RegExpExecArray) => match.groups as unknown as Parts;
// Stryker disable next-line Regex: every quoted value starts with its quote, and an unquoted one
// holds none.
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

/** Adds the values a text stores in JSON fields with credential names, such as Marea's tokens. */
export function learnSecrets(text: string, into: KnownSecrets): void {
  for (const pattern of STRUCTURAL)
    for (const match of text.matchAll(pattern)) {
      // Stryker disable next-line ConditionalExpression: after an overflow nothing more is kept
      // either way; this only stops reading.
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
      // Stryker disable next-line ConditionalExpression: a replacement equal to its match changes
      // nothing; skipping it only saves work.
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
  ...[...STRUCTURAL, ...IN_PLACE].map((pattern) => rule(pattern, assignment)),
  // Credential-shaped values only: with a digit, and never a path such as `token /usr/bin`.
  rule(
    /(?<![\w-])(bearer|basic|token)([ \t]+)(?![/.])(?=[\w.~+/=-]{0,1024}?\d)[\w.~+/=-]{16,1024}/giu,
    ([, scheme, space]) => `${String(scheme)}${String(space)}${REDACTED}`,
  ),
  // Token shapes with a fixed prefix: OpenAI, GitHub, Google, Hugging Face, Slack and JWTs.
  rule(
    /(?<![\w-])(?:sk-[\w-]{16,1024}|gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_\w{22,255}|AIza[\w-]{35}|hf_[A-Za-z0-9]{30,255}|xox[abpr]-[A-Za-z0-9-]{10,255}|eyJ[\w-]{4,4096}\.eyJ[\w-]{4,4096}\.[\w-]{0,4096})(?![\w-])/gu,
    () => REDACTED,
  ),
  // scheme://user:password@, scheme://:password@ and a token alone, scheme://<token>@. The
  // scheme stays as it is, so only its last letter is matched.
  rule(
    /([a-z]:\/\/)(?:[^\s/?#@:"'\\]{0,256}:[^\s/?#@"'\\]{0,1024}|[\w.~+=-]{16,1024})@/giu,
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

/** What every text becomes when the known secrets could not all be kept: nothing is trusted. */
export const withheld: Redactor = (text) => (text === "" ? text : REDACTED);

/** Every text inside a JSON-like value, redacted; values under credential names go. */
// Stryker disable next-line StringLiteral: no other default is a credential name either.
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
