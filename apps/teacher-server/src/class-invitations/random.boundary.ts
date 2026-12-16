import { randomFillSync } from "node:crypto";

import type { RandomBytes } from "./code.js";

/** Operating-system randomness for class invitation codes. */
export const cryptoRandomBytes: RandomBytes = (length) => randomFillSync(new Uint8Array(length));
