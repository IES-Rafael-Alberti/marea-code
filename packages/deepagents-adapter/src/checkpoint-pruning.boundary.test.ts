import { expect, it } from "vitest";

import {
  awaitsInterrupt,
  pruneOrphanWrites,
  pruneSupersededCheckpoints,
  pruneBeforeHead,
} from "./checkpoint-pruning.boundary.js";

type CheckpointStore = Parameters<typeof pruneOrphanWrites>[0];

const bytes = (text: string) => new TextEncoder().encode(text);
const turn = (messageId: string) => bytes(JSON.stringify({ source: "loop", messageId }));
type Entry = readonly [Uint8Array, Uint8Array, string | undefined];
const entry = (metadata: Uint8Array): Entry => [bytes("{}"), metadata, undefined];
const key = (thread: string, id: string, namespace = "") => JSON.stringify([thread, namespace, id]);

function store(threads: Record<string, Record<string, Record<string, Entry>>>): CheckpointStore {
  const writes: CheckpointStore["writes"] = {};
  for (const [thread, namespaces] of Object.entries(threads))
    for (const [namespace, checkpoints] of Object.entries(namespaces))
      for (const id of Object.keys(checkpoints))
        writes[key(thread, id, namespace)] = { "task,0": ["task", "messages", bytes("[]")] };
  return { storage: threads, writes };
}

const ids = (value: CheckpointStore, thread: string, namespace = "") =>
  Object.keys(value.storage[thread]?.[namespace] ?? {}).sort();

it("keeps only the newest checkpoint of each turn in the conversation", () => {
  const value = store({
    class: {
      "": {
        "001": entry(turn("a")),
        "002": entry(turn("a")),
        "003": entry(turn("b")),
        "004": entry(turn("a")),
        "005": entry(bytes(JSON.stringify({ source: "input" }))),
        "006": entry(bytes("not json")),
        "007": entry(bytes(JSON.stringify({ messageId: 7 }))),
        "008": entry(bytes("also not json")),
        "009": entry(bytes(JSON.stringify({ source: "update" }))),
      },
      "tools:1": { "001": entry(turn("a")), "002": entry(turn("a")) },
    },
  });
  expect(pruneSupersededCheckpoints(value, "class")).toBe(true);
  expect(ids(value, "class")).toEqual(["003", "004", "005", "006", "007", "008", "009"]);
  // A subgraph's own steps are left as they are.
  expect(ids(value, "class", "tools:1")).toEqual(["001", "002"]);
  expect(Object.keys(value.writes).sort()).toEqual(
    [
      key("class", "003"),
      key("class", "004"),
      key("class", "005"),
      key("class", "006"),
      key("class", "007"),
      key("class", "008"),
      key("class", "009"),
      key("class", "001", "tools:1"),
      key("class", "002", "tools:1"),
    ].sort(),
  );
  expect(pruneSupersededCheckpoints(value, "class")).toBe(false);
  expect(pruneSupersededCheckpoints(value, "missing")).toBe(false);
});

it("drops writes whose checkpoint no longer exists", () => {
  const value = store({ class: { "": { "001": entry(turn("a")) } } });
  expect(pruneOrphanWrites(value)).toBe(false);
  value.writes[key("class", "002")] = {};
  value.writes[key("class", "001", "tools:1")] = {};
  value.writes[key("gone", "001")] = {};
  expect(pruneOrphanWrites(value)).toBe(true);
  expect(Object.keys(value.writes)).toEqual([key("class", "001")]);
});

it("keeps the head of a session and what follows it, and leaves other sessions alone", () => {
  const value = store({
    old: { "": { "001": entry(turn("x")) } },
    class: {
      "": {
        "010": entry(turn("a")),
        "011": entry(bytes(JSON.stringify({ source: "input" }))),
        "012": entry(turn("waiting")),
        "013": entry(turn("b")),
        "014": entry(turn("c")),
        "015": entry(turn("d")),
      },
      "tools:1": { "001": entry(turn("a")) },
    },
    later: { "": { "020": entry(turn("y")) } },
  });
  value.writes[key("class", "009")] = {};
  pruneBeforeHead(value, "class", "014", (id) => !["a", "b", "c"].includes(id));
  expect(Object.keys(value.storage).sort()).toEqual(["class", "later", "old"]);
  expect(ids(value, "old")).toEqual(["001"]);
  expect(ids(value, "class")).toEqual(["012", "014", "015"]);
  expect(ids(value, "class", "tools:1")).toEqual(["001"]);
  expect(Object.keys(value.writes).sort()).toEqual(
    [
      key("class", "012"),
      key("class", "014"),
      key("class", "015"),
      key("class", "001", "tools:1"),
      key("old", "001"),
      key("later", "020"),
    ].sort(),
  );
});

it("keeps every checkpoint of the session before it has a head", () => {
  const value = store({
    class: { "": { "001": entry(turn("a")), "002": entry(turn("b")) } },
    old: { "": { "001": entry(turn("a")) } },
  });
  pruneBeforeHead(value, "class", null, () => false);
  expect(ids(value, "class")).toEqual(["001", "002"]);
  pruneBeforeHead(value, "new", "001", () => false);
  expect(Object.keys(value.storage).sort()).toEqual(["class", "old"]);
});

it("finds an unanswered graph interrupt of a thread, and refuses to guess on damaged writes", () => {
  const value = store({ class: { "": { "001": entry(turn("a")) } }, other: { "": {} } });
  expect(awaitsInterrupt(value, "class")).toBe(false);
  value.writes[key("other", "009")] = { "t,0": ["t", "__interrupt__", bytes("[]")] };
  expect(awaitsInterrupt(value, "class")).toBe(false);
  value.writes[key("class", "001", "tools:1")] = {
    "t,0": ["t", "messages", bytes("[]")],
    "t,1": ["t", "__interrupt__", bytes("[]")],
  };
  expect(awaitsInterrupt(value, "class")).toBe(true);
  value.writes[key("class", "001", "tools:1")] = { "t,0": ["t", "__interrupt__"] };
  expect(() => awaitsInterrupt(value, "class")).toThrow();
  expect(() => awaitsInterrupt({ storage: {}, writes: { "not json": {} } }, "class")).toThrow();
});
