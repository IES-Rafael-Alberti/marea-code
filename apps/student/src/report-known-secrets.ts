/**
 * The secrets a problem report guarantees to remove: Marea's own tokens and the values of
 * credential variables, found anywhere, as written, escaped inside a JSON string or decoded from
 * one. They are matched by their first characters through a map rather than one large regular
 * expression, which V8 runs far too slowly once it holds thousands of alternatives.
 */

/**
 * Shorter values are too likely to match ordinary text elsewhere, so they are not guaranteed to
 * go; Marea's tokens are far longer. There is no upper bound: only the totals below.
 */
export const MIN_SECRET_LENGTH = 16;
/** Beyond this many known secrets, or this many characters in all, they are not all kept. */
export const MAX_KNOWN_SECRETS = 10_000;
export const MAX_KNOWN_SECRET_CHARACTERS = 2 * 1_048_576;

export interface KnownSecrets {
  readonly values: Set<string>;
  characters: number;
  /** Some secret could not be kept, so no file content can be trusted to be free of it. */
  overflow: boolean;
}

export const createKnownSecrets = (): KnownSecrets => ({
  values: new Set(),
  characters: 0,
  overflow: false,
});

function addVariant(into: KnownSecrets, value: string): void {
  if (value.length < MIN_SECRET_LENGTH || into.overflow || into.values.has(value)) return;
  if (
    into.values.size >= MAX_KNOWN_SECRETS ||
    into.characters + value.length > MAX_KNOWN_SECRET_CHARACTERS
  ) {
    into.overflow = true;
    return;
  }
  into.values.add(value);
  into.characters += value.length;
}

// Stryker disable BlockStatement: an empty catch also returns undefined.
function decoded(value: string): string | undefined {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return undefined;
  }
}
// Stryker restore BlockStatement

/** Keeps a secret as found, as written inside a JSON string, and as decoded from one. */
export function addKnownSecret(into: KnownSecrets, value: string): void {
  addVariant(into, value);
  addVariant(into, JSON.stringify(value).slice(1, -1));
  const plain = decoded(value);
  if (plain !== undefined) addVariant(into, plain);
}

/**
 * Characters a text may cost in comparisons with secrets that share a beginning with it: a fixed
 * allowance, and a few per character. Past it, the rest of the text is withheld rather than
 * trusted, so secrets made to share long beginnings cannot make a report take hours.
 */
export const COMPARISON_ALLOWANCE = 65_536;
export const COMPARISONS_PER_CHARACTER = 4;

/** A span of a text and what replaces it. */
export interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Finds known secrets left to right, the longest first where several start at one place; once
 * the comparisons run out, the rest of the text is one replacement.
 */
export function knownSecretMatcher(
  secrets: ReadonlySet<string>,
  replacement: string,
): (text: string) => Iterable<Replacement> {
  const byPrefix = new Map<string, string[]>();
  // A quick filter on the first two characters, before a prefix is cut and looked up. It only
  // saves work: the prefix map alone finds the same secrets.
  const pairs = new Uint8Array(65_536);
  // Stryker disable next-line ArrowFunction: a constant pair lets every place through the filter.
  const pair = (text: string, at: number) =>
    ((text.charCodeAt(at) & 255) << 8) | (text.charCodeAt(at + 1) & 255);
  for (const secret of [...secrets].sort((left, right) => right.length - left.length)) {
    const prefix = secret.slice(0, MIN_SECRET_LENGTH);
    const shared = byPrefix.get(prefix);
    if (shared === undefined) byPrefix.set(prefix, [secret]);
    else shared.push(secret);
    pairs[pair(secret, 0)] = 1;
  }
  // Stryker disable next-line ConditionalExpression: without secrets the scan finds nothing
  // either way; this only saves walking the text.
  if (secrets.size === 0) return () => [];
  return function* (text) {
    let budget = COMPARISON_ALLOWANCE + COMPARISONS_PER_CHARACTER * text.length;
    for (let at = 0; at + MIN_SECRET_LENGTH <= text.length; at += 1) {
      // Stryker disable next-line ConditionalExpression: the filter only saves work.
      if (pairs[pair(text, at)] === 0) continue;
      const shared = byPrefix.get(text.slice(at, at + MIN_SECRET_LENGTH)) ?? [];
      let found: string | undefined;
      for (const secret of shared) {
        budget -= Math.min(secret.length, text.length - at);
        if (budget < 0) {
          yield { start: at, end: text.length, text: replacement };
          return;
        }
        if (text.startsWith(secret, at)) {
          found = secret;
          break;
        }
      }
      if (found === undefined) continue;
      yield { start: at, end: at + found.length, text: replacement };
      at += found.length - 1;
    }
  };
}
