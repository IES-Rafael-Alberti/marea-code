import type {
  InferenceProviderCatalogEntry,
  InferenceProviderConfiguration,
} from "@marea/plugin-api";
import { inferenceProviderCatalog } from "@marea/plugin-runtime";
import { expect, it, vi } from "vitest";

import type { ServerSettings } from "../server-settings/contracts.js";
import { managedProviderResolver } from "./managed-provider-resolver.js";
import { connectionConfiguration, ModelCatalogs } from "./model-catalogs.js";
import { classContextWindow, notesModels } from "../platform/teacher-host/notes-models.js";
import type { TeachingConfigurationRepository } from "../teaching/configuration/contracts.js";

const found = inferenceProviderCatalog[0];
if (found === undefined) throw new Error("missing provider fixture");
const base = found;
const route = { providerId: base.manifest.id, model: "synthetic/common" };
const listed = (contextWindowTokens: number) => [
  { id: "synthetic/common", name: "Common", pricing: null, contextWindowTokens },
];
const signal = () => new AbortController().signal;

/** Inference admission and the teacher's lookups over one host's shared catalogs. */
function host(listModels: InferenceProviderCatalogEntry["listModels"], now: () => number) {
  const created: InferenceProviderConfiguration[] = [];
  const entry = {
    ...base,
    listModels,
    create: (configuration: InferenceProviderConfiguration) => {
      created.push(configuration);
      return base.create(configuration);
    },
  } as InferenceProviderCatalogEntry;
  const connections = { [base.manifest.id]: { apiKey: "synthetic-shared-key" } };
  const state: ServerSettings = {
    version: 1,
    revision: 0,
    administrators: ["owner"],
    connections,
    route,
    education: {},
    legacyRoutes: [],
    useCommonRoute: true,
  };
  const settings = { store: { read: () => state, write: vi.fn() }, catalog: [entry] };
  const models = new ModelCatalogs(now);
  managedProviderResolver([entry], () => ({ revision: 0, connections }), {}, models).resolve(
    base.manifest.id,
  );
  const configurations: Pick<TeachingConfigurationRepository, "loadForTeacher"> = {
    loadForTeacher: () => null,
  };
  const lookup = classContextWindow(notesModels(configurations, settings, models));
  const admission = created[0]?.models;
  if (admission === undefined) throw new Error("Admission must receive the shared catalog.");
  return { admission, teacher: () => lookup("teacher", "class:one", signal()) };
}

it("lets the teacher's lookup use the window inference admission last loaded, through an outage", async () => {
  let now = 0;
  const listModels = vi
    .fn()
    .mockResolvedValueOnce(listed(32_000))
    .mockRejectedValue(new Error("down"));
  const shared = host(listModels, () => now);
  expect(await shared.admission(signal())).toEqual(listed(32_000));
  now = 300_000;
  expect(await shared.teacher()).toBe(32_000);
  expect(listModels).toHaveBeenCalledTimes(2);
});

it("lets admission use the window the teacher's lookup last loaded", async () => {
  let now = 0;
  const listModels = vi
    .fn()
    .mockResolvedValueOnce(listed(16_000))
    .mockRejectedValue(new Error("down"));
  const shared = host(listModels, () => now);
  expect(await shared.teacher()).toBe(16_000);
  now = 300_000;
  expect(await shared.admission(signal())).toEqual(listed(16_000));
});

it("coalesces simultaneous first loads from both sides into one", async () => {
  const listModels = vi.fn().mockResolvedValue(listed(64_000));
  const shared = host(listModels, () => 0);
  const [admitted, window] = await Promise.all([shared.admission(signal()), shared.teacher()]);
  expect(admitted).toEqual(listed(64_000));
  expect(window).toBe(64_000);
  expect(listModels).toHaveBeenCalledOnce();
});

it("keeps connections with different credentials or settings apart", async () => {
  const listModels = vi
    .fn()
    .mockResolvedValueOnce(listed(1))
    .mockResolvedValueOnce(listed(2))
    .mockResolvedValueOnce(listed(3));
  const entry = { ...base, listModels } as InferenceProviderCatalogEntry;
  const models = new ModelCatalogs(() => 0);
  const one = connectionConfiguration({ apiKey: "synthetic-key-one" });
  const read = (configuration: InferenceProviderConfiguration) =>
    models.catalogFor(entry, configuration)?.(signal());
  expect(await read(one)).toEqual(listed(1));
  expect(await read(connectionConfiguration({ apiKey: "synthetic-key-one" }))).toEqual(listed(1));
  expect(await read(connectionConfiguration({ apiKey: "synthetic-key-two" }))).toEqual(listed(2));
  expect(
    await read(
      connectionConfiguration({ apiKey: "synthetic-key-one", endpoint: "https://x.test/v1" }),
    ),
  ).toEqual(listed(3));
  expect(listModels).toHaveBeenCalledWith(one, expect.any(AbortSignal));
  expect(models.catalogFor({ manifest: base.manifest, create: base.create }, one)).toBeUndefined();
});

it("turns saved connection fields into the provider configuration", () => {
  expect(connectionConfiguration({ apiKey: "k", endpoint: "https://x.test/v1" })).toEqual({
    apiKey: "k",
    endpoint: "https://x.test/v1",
    settings: { apiKey: "k", endpoint: "https://x.test/v1" },
  });
  expect(connectionConfiguration({ endpoint: "" })).toEqual({
    apiKey: "",
    settings: { endpoint: "" },
  });
});
