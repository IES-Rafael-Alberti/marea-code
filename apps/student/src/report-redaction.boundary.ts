import { statSync } from "node:fs";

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
/**
 * A quote that opens a value, rather than one that closes a string the name stands in: what
 * follows a closing quote, as in `["API_KEY=", " x"]` or `'TOKEN=' + token`, never comes next.
 */
const OPENS = String.raw`(?![ \t]*[,:+.)\]}])`;
/** A JSON string written inside another one: `\"…\"`, where `\\\"` is an escaped quote. */
const escapedString = (most: string, opens = "") =>
  String.raw`\\"${opens}(?:[^\\"\n]|\\[^\\"\n]|\\\\(?:\\"|\\\\|[^\\"\n]))${most}\\"`;
/** A double-quoted value of at most 1,024 characters. */
const QUOTED = String.raw`"${OPENS}(?:[^"\\\n]|\\.){0,1024}"`;
/** A single-quoted value, never across a double quote or backslash of the text around it. */
const SINGLE_QUOTED = String.raw`'${OPENS}[^'"\\\n]{0,1024}'`;
/**
 * What may follow a value's closing quote in a shell, and in code; in code, also the other quote,
 * of a string the assignment is written in (a double one is the escaped end below).
 */
const SHELL_END = String.raw`(?=[\s;&|)]|$)`;
const CODE_END = String.raw`(?=[\s,;.)\]}>]|$)`;
/**
 * A single-quoted value may also end where the JSON string it is written in has an escape or
 * ends, as in `"export DB_PASSWORD='x'\npsql"`.
 */
const ESCAPED_END = String.raw`(?=\\[nrt"]|")`;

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
    String.raw`(?<prefix>(?<![\w$.-])(?<name>${hint("[A-Z0-9_]")}[A-Z][A-Z0-9_]{0,63})=)(?<value>${QUOTED}${SHELL_END}|${SINGLE_QUOTED}(?:${SHELL_END}|${ESCAPED_END})|[^\s"'\\,;&|)}\]<>\x60]{1,1024})`,
    "gu",
  ),
  // name = "…", name: '…', name := "…", 'name' => '…', ["name"] = "…": quoted values only.
  new RegExp(
    String.raw`(?<prefix>(?<![\w$.-])(?<quote>["']?)(?<name>${hint(String.raw`[\w$.-]`)}[A-Za-z_$][\w$.-]{0,63})\k<quote>\]?[ \t]*(?::=|=>|=|:)[ \t]*)(?<value>${escapedString("{0,1024}", OPENS)}(?=[\s,;.)\]}>"]|\\[nrt]|$)|${QUOTED}(?:${CODE_END}|(?='))|${SINGLE_QUOTED}(?:${CODE_END}|${ESCAPED_END}))`,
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
  /** Where a value opens: the start of an array around it. */
  readonly array?: string;
}

const partsOf = (match: RegExpExecArray) => match.groups as unknown as Parts;
// Stryker disable next-line Regex: every quoted value starts with its quote, and an unquoted one
// holds none.
const openingQuote = (value: string) => /^(?:\\"|["'])/u.exec(value)?.[0] ?? "";

/** The value with its text replaced and its quotes kept; empty strings stay as they are. */
function hidden(value: string): string {
  if (value.startsWith("["))
    return value.replace(ARRAY_STRING, (text) => (text === '""' ? text : `"${REDACTED}"`));
  const quote = openingQuote(value);
  return value.length === 2 * quote.length ? value : `${quote}${REDACTED}${quote}`;
}

/**
 * Where a string value with a credential name opens, `"name": "` or `"name": ["`, and the same
 * written inside another JSON string, `\"name\": \"`. Only the opening is a regular expression;
 * the string itself is read with plain searches, so a value of many megabytes costs one pass and
 * is never missed for its size.
 */
const ESCAPED_WS = String.raw`(?:[ \t]|\\[nrt])*`;
const LEVELS = [
  {
    open: new RegExp(String.raw`(?<![\w\\])"${JSON_NAME}"${WS}:${WS}(?<array>\[${WS})?"`, "gu"),
    next: new RegExp(String.raw`${WS},${WS}"`, "uy"),
    // What may come between an array's strings, when the text ends before the next one.
    rest: new RegExp(String.raw`${WS}(?:,${WS})?$`, "uy"),
    // A name and colon, and the start of an array, that run to the end of the text. Each try
    // reads only the white space after one name, so the search stays linear.
    opening: new RegExp(String.raw`(?<![\w\\])"${JSON_NAME}"${WS}:${WS}(?:\[${WS})?$`, "u"),
    escaped: false,
  },
  {
    open: new RegExp(
      String.raw`(?<!\\)\\"${JSON_NAME}\\"${ESCAPED_WS}:${ESCAPED_WS}(?<array>\[${ESCAPED_WS})?\\"`,
      "gu",
    ),
    next: new RegExp(String.raw`${ESCAPED_WS},${ESCAPED_WS}\\"`, "uy"),
    // Also the first half of an escape, `\`, cut off from its second.
    rest: new RegExp(String.raw`${ESCAPED_WS}(?:,${ESCAPED_WS})?\\?$`, "uy"),
    opening: new RegExp(
      String.raw`(?<!\\)\\"${JSON_NAME}\\"${ESCAPED_WS}:${ESCAPED_WS}(?:\[${ESCAPED_WS})?\\?$`,
      "u",
    ),
    escaped: true,
  },
];
type Level = (typeof LEVELS)[number];

/** How many backslashes stand right before `at`. */
function backslashesBefore(text: string, at: number): number {
  let count = 0;
  while (text.charCodeAt(at - count - 1) === 92) count += 1;
  return count;
}

/**
 * Where the content of the string that starts at `from` ends: before its closing quote, at `-1`
 * when it runs to the end of the text, or undefined when it is not a string. One written inside
 * another JSON string ends at `\"`, and never outlasts the quote that ends the one around it.
 */
function stringEnd(text: string, from: number, escaped: boolean): number | undefined {
  for (let at = text.indexOf('"', from); at !== -1; at = text.indexOf('"', at + 1)) {
    const backslashes = backslashesBefore(text, at);
    if (!escaped && backslashes % 2 === 0) return at;
    if (escaped && backslashes % 4 === 1) return at - 1;
    if (escaped && backslashes % 2 === 0) return undefined;
  }
  return -1;
}

interface Reading {
  readonly text: string;
  readonly into: KnownSecrets;
  readonly atEnd: boolean;
}

/**
 * Learns the string that starts at `from` and, in an array, each one after it. True when the
 * value runs on past the end of a text that is not the end of its file: a string not yet closed,
 * or an array that may hold more strings.
 */
function learnStrings(reading: Reading, from: number, level: Level, inArray: boolean): boolean {
  const { text, into, atEnd } = reading;
  for (let start = from; ; start = level.next.lastIndex) {
    const end = stringEnd(text, start, level.escaped);
    if (end === undefined) return false;
    if (end === -1) {
      if (text.includes("\n", start)) return false;
      if (!atEnd) return true;
      addKnownSecret(into, text.slice(start));
      return false;
    }
    const content = text.slice(start, end);
    if (content.includes("\n")) return false;
    addKnownSecret(into, content);
    if (!inArray) return false;
    const after = end + (level.escaped ? 2 : 1);
    level.next.lastIndex = after;
    if (level.next.exec(text) === null) {
      level.rest.lastIndex = after;
      return !atEnd && level.rest.test(text);
    }
  }
}

/**
 * Adds the values a text stores in JSON fields with credential names, such as Marea's tokens,
 * every string of an array included; at the end of a file, also one cut off there,
 * `{"token":"abc…`. A string never spans a line break. Returns where the first such field still
 * unfinished at the end of the text begins, or the text's length when none is.
 */
export function learnSecrets(text: string, into: KnownSecrets, atEnd = false): number {
  let unfinished = text.length;
  for (const level of LEVELS) {
    for (const match of text.matchAll(level.open)) {
      // Stryker disable next-line ConditionalExpression: after an overflow nothing more is kept,
      // and nothing more can be vouched for, either way; this only stops reading.
      if (into.overflow) return unfinished;
      const { name, array } = partsOf(match);
      const from = match.index + match[0].length;
      if (secretName(name) && learnStrings({ text, into, atEnd }, from, level, array !== undefined))
        unfinished = Math.min(unfinished, match.index);
    }
    // A name whose value has not begun when the text ends is unfinished too.
    const opening = level.opening.exec(text);
    if (opening !== null && secretName(partsOf(opening).name))
      unfinished = Math.min(unfinished, opening.index);
  }
  return unfinished;
}

/**
 * A variable named for a place (`*_FILE`, `*_PATH`, `*_DIR`, `*_DIRECTORY`, `*_HOME`,
 * `*_CREDENTIALS`) that holds the absolute path, without spaces, of something that exists (or,
 * on Windows, of a network share), such as `GOOGLE_APPLICATION_CREDENTIALS`: where a credential
 * is, not the credential, and learning it would blank every path under it. Any other value is
 * learned, even one that starts with `/`, as base64 may.
 */
const PLACE_NAME = /(?:^|_)(?:FILE|PATH|DIR|DIRECTORY|HOME|CREDENTIALS)$/iu;
const ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:\\|\\\\)\S*$/u;
const NETWORK_PATH = /^[\\/]{2}[^\\/]/u;

function exists(path: string): boolean {
  // On Windows, a network path (`\\server…`, `//server…`) is taken as a place unasked: asking
  // could stall the report while the server does not answer.
  if (process.platform === "win32" && NETWORK_PATH.test(path)) return true;
  let found = false;
  try {
    statSync(path);
    found = true;
  } catch {
    // Missing or out of reach: not known to be a place.
  }
  return found;
}

/** Adds the values of environment variables with credential names, except places. */
export function learnEnvironmentSecrets(
  environment: Readonly<Record<string, string | undefined>>,
  into: KnownSecrets,
  isPath: (path: string) => boolean = exists,
): void {
  for (const [name, value] of Object.entries(environment))
    if (
      value !== undefined &&
      secretName(name) &&
      !(PLACE_NAME.test(name) && ABSOLUTE_PATH.test(value) && isPath(value))
    )
      addKnownSecret(into, value);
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

const PEM_BEGIN = /-----BEGIN ((?:[A-Z]+ )*)PRIVATE KEY-----/gu;
const PEM_END = /-----END ((?:[A-Z]+ )*)PRIVATE KEY-----/gu;
/** The longest PEM key body that is looked for. */
const PEM_BODY = 16_384;

/**
 * PEM private key blocks, each up to its first END of the same kind. The ENDs are found once,
 * so a text full of BEGINs without an END costs no more than reading it.
 */
function* pemKeys(text: string): Iterable<Replacement> {
  const ends = new Map<string, { readonly at: number[]; next: number }>();
  for (const { index, 1: kind } of text.matchAll(PEM_END)) {
    const found = ends.get(String(kind));
    if (found === undefined) ends.set(String(kind), { at: [index], next: 0 });
    else found.at.push(index);
  }
  let from = 0;
  for (const { index, 0: begin, 1: group } of text.matchAll(PEM_BEGIN)) {
    // The group always takes part, if only as "".
    const kind = String(group);
    const body = index + begin.length;
    const found = ends.get(kind);
    if (index < from || found === undefined) continue;
    while ((found.at[found.next] ?? Infinity) < body) found.next += 1;
    const end = found.at[found.next] ?? Infinity;
    if (end - body > PEM_BODY) continue;
    // Only the body goes; the END line stays as it is.
    from = end;
    yield { start: body, end, text: REDACTED };
  }
}

const RULES: readonly Pass[] = [
  pemKeys,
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

const redactor =
  (passes: readonly Pass[]): Redactor =>
  (text, from = 0) => {
    let current = text;
    let cut = from;
    for (const pass of passes) [current, cut] = applied(current, cut, pass(current));
    return current.slice(cut);
  };

/** Known secrets go first, the longest at each place, then each rule in turn. */
export const createRedactor = (secrets: ReadonlySet<string>): Redactor =>
  redactor([knownSecretMatcher(secrets, REDACTED), ...RULES]);

/** Known secrets only: for names, such as paths and keys, which no other rule reads. */
export const createNameRedactor = (secrets: ReadonlySet<string>): Redactor =>
  redactor([knownSecretMatcher(secrets, REDACTED)]);

/** What every text becomes when the known secrets could not all be kept: nothing is trusted. */
export const withheld: Redactor = (text) => (text === "" ? text : REDACTED);

/** How a report redacts its texts, and the names of its keys and files. */
export interface Redaction {
  readonly text: Redactor;
  readonly name: Redactor;
}

/** Object entries with redacted keys; keys that become the same get a number to stay apart. */
function redactedEntries<T>(
  entries: readonly (readonly [string, T])[],
  name: Redactor,
): [string, T][] {
  const used = new Set<string>();
  // The last number given to each name, so many keys that become the same cost no more each.
  const numbered = new Map<string, number>();
  return entries.map(([key, value]) => {
    const redacted = name(key);
    let count = numbered.get(redacted) ?? 1;
    let unique = redacted;
    while (used.has(unique)) {
      count += 1;
      unique = `${redacted} (${String(count)})`;
    }
    numbered.set(redacted, count);
    used.add(unique);
    return [unique, value];
  });
}

/** Every text and key inside a JSON-like value, redacted; values under credential names go. */
// Stryker disable next-line StringLiteral: no other default is a credential name either.
export function redactValue(value: unknown, redaction: Redaction, field = ""): unknown {
  if (typeof value === "string")
    return secretName(field) && value !== "" ? REDACTED : redaction.text(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, redaction, field));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      redactedEntries(
        Object.entries(value).map(([key, item]) => [key, redactValue(item, redaction, key)]),
        redaction.name,
      ),
    );
  return value;
}

/** Environment variables, sorted by name; values under credential names go. */
export function redactEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  redaction: Redaction,
): Record<string, string> {
  const entries = Object.keys(environment)
    .sort()
    .flatMap((name): [string, string][] => {
      const value = environment[name];
      if (value === undefined) return [];
      return [[name, secretName(name) ? REDACTED : redaction.text(value)]];
    });
  return Object.fromEntries(redactedEntries(entries, redaction.name));
}
