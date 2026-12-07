import { inflateRawSync } from "node:zlib";

import { expect, it } from "vitest";
import { deflatedZip, sessionZip } from "./zip.js";
it("preserves the interoperable ZIP headers, checksums, offsets and UTF-8 flag", () => {
  // Independently opened and CRC-checked using Python zipfile in browser acceptance.
  const files = [
    { name: "README.txt", content: "synthetic only" },
    { name: "conversations/session-1.md", content: "# Conversación\n\n    print(á)\n" },
  ];
  expect(Buffer.from(sessionZip(files)).toString("hex")).toMatchSnapshot();
  expect(Buffer.from(sessionZip([])).toString("hex")).toBe(
    "504b0506000000000000000000000000000000000000",
  );
});

it("deflates every member, text or bytes, behind the same headers", async () => {
  const text = "repeated line\n".repeat(200);
  const bytes = new Uint8Array([0, 1, 2, 255]);
  const zip = Buffer.from(
    await deflatedZip([
      { name: "logs/server.jsonl", content: text },
      { name: "b.bin", content: bytes },
    ]),
  );
  // Local header: deflate method, UTF-8 flag, CRC, compressed and original sizes.
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  expect(zip.readUInt16LE(6)).toBe(0x800);
  expect(zip.readUInt16LE(8)).toBe(8);
  const compressed = zip.readUInt32LE(18);
  expect(zip.readUInt32LE(22)).toBe(text.length);
  expect(compressed).toBeLessThan(text.length);
  const nameLength = zip.readUInt16LE(26);
  expect(zip.subarray(30, 30 + nameLength).toString()).toBe("logs/server.jsonl");
  const start = 30 + nameLength;
  expect(inflateRawSync(zip.subarray(start, start + compressed)).toString()).toBe(text);
  const second = start + compressed;
  expect(zip.readUInt32LE(second + 22)).toBe(4);
  const secondName = zip.readUInt16LE(second + 26);
  const secondData = second + 30 + secondName;
  expect([
    ...inflateRawSync(zip.subarray(secondData, secondData + zip.readUInt32LE(second + 18))),
  ]).toEqual([0, 1, 2, 255]);
  // Central directory: same method and the offset of the second member.
  const central = secondData + zip.readUInt32LE(second + 18);
  expect(zip.readUInt32LE(central)).toBe(0x02014b50);
  expect(zip.readUInt16LE(central + 10)).toBe(8);
  const nextCentral = central + 46 + nameLength;
  expect(zip.readUInt32LE(nextCentral + 42)).toBe(second);
  expect(zip.readUInt16LE(zip.length - 22 + 8)).toBe(2);
  expect(Buffer.from(await deflatedZip([])).toString("hex")).toBe(
    "504b0506000000000000000000000000000000000000",
  );
});
