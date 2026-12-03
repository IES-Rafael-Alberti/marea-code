import { createHash } from "node:crypto";

export const digest = (value: string): string =>
  `sha256:${createHash("sha256").update(value).digest("hex")}`;
