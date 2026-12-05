import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { RunDeviceIdSchema } from "@marea/protocol";
import * as z from "zod";

import { readPrivateTextFile, writePrivateFileAtomically } from "./filesystem.boundary.js";

const DeviceFileSchema = z.object({ id: RunDeviceIdSchema }).strict().readonly();

/**
 * A random name for this copy of the student's local state, so that the teacher server can tell
 * two computers apart. It says nothing about the computer. Without its file, or when it cannot be
 * saved, a new name is used: the student then simply takes the session over.
 */
export async function loadRunDevice(stateDirectory: string): Promise<string> {
  const path = join(stateDirectory, "device.json");
  try {
    const content = String(await readPrivateTextFile(path));
    return DeviceFileSchema.parse(JSON.parse(content)).id;
  } catch {
    // A missing or unreadable name is replaced below.
  }
  const id = randomUUID();
  await writePrivateFileAtomically(path, JSON.stringify({ id })).catch(() => undefined);
  return id;
}
