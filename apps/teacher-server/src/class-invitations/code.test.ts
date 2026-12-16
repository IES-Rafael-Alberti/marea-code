import { CLASS_INVITATION_ALPHABET, InvitationCodeSchema } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { generateClassInvitationCode } from "./code.js";
import { cryptoRandomBytes } from "./random.boundary.js";

function scripted(...chunks: readonly (readonly number[])[]) {
  const lengths: number[] = [];
  const queue = [...chunks];
  return {
    lengths,
    randomBytes: (length: number) => {
      lengths.push(length);
      return Uint8Array.from(queue.shift() ?? []);
    },
  };
}

describe("class invitation codes", () => {
  it("maps each byte to one letter in three groups of four", () => {
    const source = scripted([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 30]);
    expect(generateClassInvitationCode(source.randomBytes)).toBe("ABCD-EFGH-JKM9");
    expect(source.lengths).toEqual([12]);
  });

  it("wraps bytes below the unbiased limit and skips higher ones", () => {
    const source = scripted(
      [31, 247, 248, 255, 62, 32, 33, 34, 35, 36, 37, 38],
      [39, 40, 41, 42, 43, 44],
    );
    expect(generateClassInvitationCode(source.randomBytes)).toBe("A9AB-CDEF-GHJK");
    expect(source.lengths).toEqual([12, 12]);
  });

  it("ignores bytes beyond the twelve letters it needs", () => {
    const source = scripted([...Array.from({ length: 12 }, () => 2), 3, 3, 3]);
    expect(generateClassInvitationCode(source.randomBytes)).toBe("CCCC-CCCC-CCCC");
  });

  it("draws valid, varied codes from operating-system randomness", () => {
    const codes = new Set(
      Array.from({ length: 64 }, () => generateClassInvitationCode(cryptoRandomBytes)),
    );
    expect(codes.size).toBe(64);
    for (const code of codes) {
      expect(InvitationCodeSchema.safeParse(code).success).toBe(true);
      for (const letter of code.replaceAll("-", ""))
        expect(CLASS_INVITATION_ALPHABET).toContain(letter);
    }
    expect(cryptoRandomBytes(5)).toHaveLength(5);
  });
});
