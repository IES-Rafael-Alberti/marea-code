import {
  CLASS_INVITATION_ALPHABET,
  CLASS_INVITATION_GROUP_LENGTH,
  CLASS_INVITATION_GROUPS,
  ClassInvitationCodeSchema,
} from "@marea/protocol";

/** Fills a buffer of this many cryptographically random bytes. */
export type RandomBytes = (length: number) => Uint8Array;

const LETTERS = CLASS_INVITATION_GROUPS * CLASS_INVITATION_GROUP_LENGTH;
/** The largest multiple of the alphabet size below 256: higher bytes would favour some letters. */
const UNBIASED_LIMIT = 256 - (256 % CLASS_INVITATION_ALPHABET.length);

/**
 * A new class code such as `K7QM-3XPA-WN4C`: twelve uniformly drawn letters of an alphabet without
 * look-alike characters, about 59 bits of entropy, in groups that are easy to read aloud.
 */
export function generateClassInvitationCode(randomBytes: RandomBytes): string {
  const letters: string[] = [];
  while (letters.length < LETTERS)
    for (const byte of randomBytes(LETTERS))
      if (byte < UNBIASED_LIMIT)
        letters.push(CLASS_INVITATION_ALPHABET.charAt(byte % CLASS_INVITATION_ALPHABET.length));
  const groups = Array.from({ length: CLASS_INVITATION_GROUPS }, (_, group) =>
    letters
      .slice(group * CLASS_INVITATION_GROUP_LENGTH, (group + 1) * CLASS_INVITATION_GROUP_LENGTH)
      .join(""),
  );
  return ClassInvitationCodeSchema.parse(groups.join("-"));
}
