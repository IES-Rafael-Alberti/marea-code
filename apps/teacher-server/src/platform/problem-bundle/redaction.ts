import type { Pause } from "./cooperative.js";

/** What replaces a secret wherever it is removed. */
export const REDACTED = "[REDACTED]";

/**
 * Last name segments that hold a secret: `OPENAI_KEY`, `MAREA_TOKEN`, `db_password`, `apiKey`,
 * `sessionCookie`. Only the last segment counts, so `MONKEY`, `inputTokens` or `tokenCount` stay.
 */
const SECRET_WORDS = new Set([
  "apikey",
  "auth",
  "authorization",
  "cookie",
  "credential",
  "credentials",
  "key",
  "passwd",
  "password",
  "pwd",
  "secret",
  "session",
  "token",
]);

/** Whether a field or variable name says it holds a secret, judged by its last segment. */
export function isSecretName(name: string): boolean {
  const segments = name
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]/u)
    .filter((segment) => segment !== "");
  return SECRET_WORDS.has(String(segments.at(-1)));
}

/*
 * Every expression below runs in linear time on any text. Each starts only where a fixed word or
 * a whole name begins; whitespace runs are unbounded but never overlap the classes around them,
 * so a failing match gives its run back one character at a time and is not retried from inside
 * it; a name is at most 128 characters; and the separator after a name is read once, after the
 * name has matched, rather than by every position that could start one.
 */

/** Characters of a credential after `Bearer`/`Basic`. */
const CREDENTIAL = "[A-Za-z0-9._~+/=-]";
/**
 * A credential word after `Bearer`/`Basic`: 8 characters or more, so "bearer of" or "a basic
 * idea" stay while an opaque token, even an alphabetic one, goes.
 */
const AUTHORIZATION = new RegExp(`\\b(Bearer|Basic)([ \\t]+)${CREDENTIAL}{8,}`, "giu");
/** An authorization header names its credential, whatever its shape. */
const HEADER =
  /\b((?:Proxy-)?Authorization)([ \t]*:[ \t]*)(?:(Bearer|Basic|Token)([ \t]+))?[^\s"',;]+/giu;
const COOKIE = /\b((?:Set-)?Cookie)([ \t]*:[ \t]*)[^\r\n]+/giu;
const PROVIDER_KEY = /\bsk-[A-Za-z0-9_-]{8,}/gu;

/** Where a bare value ends: whitespace, quotes, `,`, `;` and `&`. */
const DELIMITER = "\"',;&";
/** A name, possibly quoted: not the tail of a longer word, and at most 128 characters. */
const NAME = "[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}";
/**
 * A name that ends a multi-word bare value: one starting with a letter, so a value such as
 * `my pass 12:00` stays whole.
 */
const NEXT_NAME = "[A-Za-z_][A-Za-z0-9_.-]{0,127}";
/**
 * A name followed by what may start its separator. An unquoted one is not the tail of a longer
 * word: only a run of `-` or `.` that no word comes before may precede it, as in `--password`,
 * `.token` or `?.password`, so `a-a-a-…` starts one name, not one at every segment. A quoted one
 * may follow anything, as `\"token\"` after a literal `\t`. The separator itself is read
 * afterwards by `SEPARATOR_AT`.
 */
const NAME_AT = new RegExp(
  `(\\\\?["']|)(?=[A-Za-z0-9_])(?<![A-Za-z0-9_][-.]*)(${NAME})\\1(?=[ \\t:=])`,
  "gu",
);
const SEPARATOR_AT = /[ \t]*[:=][ \t]*/uy;
/**
 * The value: quoted (`\"…\"`, `"…"`, `'…'`) up to its closing quote or the end of the line, or
 * bare and possibly several words long, up to a delimiter or the next `name=`/`name:`.
 */
const VALUE_AT = new RegExp(
  [
    '\\\\"[^"\\r\\n]*"?',
    '"(?:[^"\\\\\\r\\n]|\\\\.)*"?',
    "'[^'\\r\\n]*'?",
    `[^\\s${DELIMITER}](?:[^\\s${DELIMITER}]|[ \\t]+(?=[^\\s${DELIMITER}])(?![-.]*${NEXT_NAME}[ \\t]*[:=]))*`,
  ].join("|"),
  "uy",
);
/** JSON values that are not secrets whatever their name: they keep the document readable. */
const KEPT = new Set(["true", "false", "null"]);
/** A header's credential already removed: `Authorization: Bearer [REDACTED]` keeps its scheme. */
const REDACTED_SCHEME = /^(?:Bearer|Basic|Token)[ \t]+\[REDACTED\]$/iu;
const OPENERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };
const BLANKS = new Set([" ", "\t"]);

/**
 * How much of a bare value is the value: closers at its end that it never opened, as in
 * `{token: abc}` or `f(password=x)`, and the spaces before them, as in `{ token: abc }`, belong
 * to the text around it.
 */
function bareLength(value: string): number {
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  let end = value.length;
  for (;;) {
    // A bare value starts with neither, so this stops inside it.
    while (BLANKS.has(value.charAt(end - 1))) end--;
    const closer = value.charAt(end - 1);
    const opener = OPENERS[closer];
    const closers = counts.get(closer) ?? 0;
    if (opener === undefined || closers <= (counts.get(opener) ?? 0)) return end;
    counts.set(closer, closers - 1);
    end--;
  }
}

/** The quote a value starts with, or nothing for a bare value. */
function quoteOf(value: string): string {
  return ['\\"', '"', "'"].find((opening) => value.startsWith(opening)) ?? "";
}

/** The value without its secret, keeping its quotes. */
function redactValue(value: string): string {
  if (KEPT.has(value)) return value;
  const quote = quoteOf(value);
  // Without a quote this is true and adds nothing.
  const closed = value.length > quote.length && value.endsWith(quote);
  return `${quote}${REDACTED}${closed ? quote : ""}`;
}

/** The value assigned at `start`, closers of the surrounding text left out of a bare one. */
function valueAt(text: string, start: number): string | undefined {
  VALUE_AT.lastIndex = start;
  const value = VALUE_AT.exec(text)?.[0];
  if (value === undefined || quoteOf(value) !== "") return value;
  return value.slice(0, bareLength(value));
}

/**
 * Replaces the value of every assignment to a secret-named variable or field. Names, separators
 * and values are each read once and never overlap, so the work stays linear.
 */
function redactAssignments(text: string): string {
  let result = "";
  let copied = 0;
  for (const match of text.matchAll(NAME_AT)) {
    // A name inside a value already removed, or one that does not hold a secret.
    if (match.index < copied || !isSecretName(String(match[2]))) continue;
    SEPARATOR_AT.lastIndex = match.index + match[0].length;
    const separator = SEPARATOR_AT.exec(text)?.[0];
    if (separator === undefined) continue;
    const start = SEPARATOR_AT.lastIndex;
    const value = valueAt(text, start);
    if (value === undefined || REDACTED_SCHEME.test(value)) continue;
    result += `${text.slice(copied, start)}${redactValue(value)}`;
    copied = start + value.length;
  }
  return `${result}${text.slice(copied)}`;
}

/**
 * Removes key-looking values from free text: authorization and cookie headers, values assigned
 * to a secret-named variable or field, `Bearer`/`Basic` credentials and `sk-…` provider keys.
 */
export function redactText(text: string): string {
  return redactAssignments(
    text.replace(HEADER, `$1$2$3$4${REDACTED}`).replace(COOKIE, `$1$2${REDACTED}`),
  )
    .replace(AUTHORIZATION, `$1$2${REDACTED}`)
    .replace(PROVIDER_KEY, REDACTED);
}

/**
 * A value under a secret name or section: every text and number becomes `[REDACTED]`, while
 * booleans and null, which say whether something is set rather than what it is, stay.
 */
function blank(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(blank);
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, blank(item)]));
  return typeof value === "boolean" || value === null ? value : REDACTED;
}

/**
 * A JSON value without secrets: fields named like secrets and everything inside `sections` (such
 * as provider connections) are blanked, and every other text is passed through `redactText`.
 */
export function redactJson(value: unknown, sections: ReadonlySet<string> = new Set()): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactJson(item, sections));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      isSecretName(key) || sections.has(key) ? blank(item) : redactJson(item, sections),
    ]),
  );
}

/** Text redacted at a time between pauses: whole lines, about this many characters. */
export const REDACTION_STEP = 65_536;

/**
 * `redactText` in steps of whole lines with a pause before each, so a long text does not hold
 * the event loop. Every expression above stops at the end of a line, so the result is the same.
 */
export async function redactTextInSteps(
  text: string,
  pause: Pause,
  step = REDACTION_STEP,
): Promise<string> {
  let result = "";
  let start = 0;
  while (start < text.length) {
    await pause();
    const newline = text.indexOf("\n", start + step);
    const end = newline === -1 ? text.length : newline + 1;
    result += redactText(text.slice(start, end));
    start = end;
  }
  return result;
}

/** `redactJson` with a pause before each array item and each step of a long text. */
export async function redactJsonInSteps(value: unknown, pause: Pause): Promise<unknown> {
  if (typeof value === "string") return redactTextInSteps(value, pause);
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) {
      await pause();
      items.push(await redactJsonInSteps(item, pause));
    }
    return items;
  }
  if (typeof value !== "object" || value === null) return value;
  const entries: [string, unknown][] = [];
  for (const [key, item] of Object.entries(value))
    entries.push([key, isSecretName(key) ? blank(item) : await redactJsonInSteps(item, pause)]);
  return Object.fromEntries(entries);
}

/**
 * A JSON document without secrets, redacted field by field so it stays valid JSON; text that is
 * not JSON falls back to `redactText`. Steps are separated by `pause`; parsing the document, at
 * most the largest report accepted, stays one step.
 */
export async function redactJsonText(text: string, pause: Pause): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return redactTextInSteps(text, pause);
  }
  return JSON.stringify(await redactJsonInSteps(parsed, pause));
}

/** Settings sections that hold provider, identity or telemetry credentials. */
export const CREDENTIAL_SECTIONS: ReadonlySet<string> = new Set([
  "connections",
  "identityConnections",
  "observability",
  "telemetry",
]);
