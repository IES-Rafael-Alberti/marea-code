import { currentSqliteSchema } from "@marea/sqlite-storage";
import { expect, it, vi } from "vitest";

import { requireSchemaCatalog, schemaCatalogFor } from "./schema-catalog.js";

vi.mock("bun:sqlite", () => import("./bun-sqlite.fixture.js"));

it("finds the catalog of the newest schema", () => {
  const { catalog, version } = currentSqliteSchema();
  expect(schemaCatalogFor(version)).toBe(catalog);
  expect(requireSchemaCatalog(version)).toBe(catalog);
});

it("has no catalog without a database or for a newer schema", () => {
  const newer = currentSqliteSchema().version + 1;
  expect(schemaCatalogFor(null)).toBeUndefined();
  expect(schemaCatalogFor(newer)).toBeUndefined();
  expect(() => requireSchemaCatalog(newer)).toThrow("prerequisite-unavailable");
});
