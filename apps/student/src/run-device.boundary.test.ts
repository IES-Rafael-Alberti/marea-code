import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { RunDeviceIdSchema } from "@marea/protocol";
import { afterEach, describe, expect, it } from "vitest";

import { TemporaryDirectories } from "./filesystem-test.fixture.js";
import { loadRunDevice } from "./run-device.boundary.js";

const temporaryDirectories = new TemporaryDirectories();

afterEach(async () => {
  await temporaryDirectories.removeAll();
});

async function stateDirectory(): Promise<string> {
  const directory = join(await temporaryDirectories.create("run-device"), "state");
  await mkdir(directory, { mode: 0o700 });
  return directory;
}

describe("the name of this computer", () => {
  it("is random and stays the same", async () => {
    const directory = await stateDirectory();
    const id = await loadRunDevice(directory);
    expect(RunDeviceIdSchema.parse(id)).toBe(id);
    expect(await readFile(join(directory, "device.json"), "utf8")).toBe(JSON.stringify({ id }));
    expect(await loadRunDevice(directory)).toBe(id);
    expect(await loadRunDevice(await stateDirectory())).not.toBe(id);
  });

  it.each(["{", '{"id":"short"}', '{"id":"a-valid-identifier","owner":"someone"}'])(
    "is chosen again when its file holds %s",
    async (content) => {
      const directory = await stateDirectory();
      await writeFile(join(directory, "device.json"), content, { mode: 0o600 });
      const id = await loadRunDevice(directory);
      expect(content).not.toContain(id);
      expect(await loadRunDevice(directory)).toBe(id);
    },
  );

  it("is used even when it cannot be saved", async () => {
    const directory = join(await stateDirectory(), "file");
    await writeFile(directory, "not a directory");
    expect(RunDeviceIdSchema.safeParse(await loadRunDevice(directory)).success).toBe(true);
  });
});
