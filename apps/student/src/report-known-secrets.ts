/**
 * The secrets a problem report guarantees to remove: Marea's own tokens and the values of
 * credential variables, found anywhere, as written, escaped inside a JSON string or decoded from
 * one. They are matched by their first characters through a map rather than one large regular
 * expression, which V8 runs far too slowly once it holds thousands of alternatives.
 */

/** Shorter values are too likely to match ordinary text elsewhere, and no token is that short. */
export const MIN_SECRET_LENGTH = 16;
/** Longer values are left to the rule that found them, which removes them where they stand. */
export const MAX_SECRET_LENGTH = 1_024;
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
  if (value.length < MIN_SECRET_LENGTH || value.length > MAX_SECRET_LENGTH) return;
  if (into.overflow || into.values.has(value)) return;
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

function decoded(value: string): string | undefined {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return undefined;
  }
}

/** Keeps a secret as found, as written inside a JSON string, and as decoded from one. */
export function addKnownSecret(into: KnownSecrets, value: string): void {
  addVariant(into, value);
  addVariant(into, JSON.stringify(value).slice(1, -1));
  const plain = decoded(value);
  if (plain !== undefined) addVariant(into, plain);
}

/** A span of a text and what replaces it. */
export interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Finds known secrets left to right, the longest first where several start at one place. */
export function knownSecretMatcher(
  secrets: ReadonlySet<string>,
  replacement: string,
): (text: string) => Iterable<Replacement> {
  const byPrefix = new Map<string, string[]>();
  // A quick filter on the first two characters, before a prefix is cut and looked up.
  const pairs = new Uint8Array(65_536);
  const pair = (text: string, at: number) =>
    ((text.charCodeAt(at) & 255) << 8) | (text.charCodeAt(at + 1) & 255);
  for (const secret of [...secrets].sort((left, right) => right.length - left.length)) {
    const prefix = secret.slice(0, MIN_SECRET_LENGTH);
    const shared = byPrefix.get(prefix);
    if (shared === undefined) byPrefix.set(prefix, [secret]);
    else shared.push(secret);
    pairs[pair(secret, 0)] = 1;
  }
  return function* (text) {
    for (let at = 0; at + MIN_SECRET_LENGTH <= text.length; at += 1) {
      if (pairs[pair(text, at)] === 0) continue;
      const found = byPrefix
        .get(text.slice(at, at + MIN_SECRET_LENGTH))
        ?.find((secret) => text.startsWith(secret, at));
      if (found === undefined) continue;
      yield { start: at, end: at + found.length, text: replacement };
      at += found.length - 1;
    }
  };
}
