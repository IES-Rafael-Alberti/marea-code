import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { ModelCall } from "@marea/protocol";
import { text, tree } from "../server-settings/forms.fixture.js";
import { ModelCallsPanel } from "./model-calls-panel.js";

const { hooks, mockReact } = await vi.hoisted(async () =>
  (await import("../server-settings/state-hooks.fixture.js")).stateHarness(),
);
vi.mock("react", async (original) => mockReact(original));
vi.mock("./session-time.js", () => ({ sessionTime: () => "08:00" }));

const client = { students: vi.fn(), download: vi.fn(), modelCalls: vi.fn() };
const CALLS: readonly ModelCall[] = [
  {
    id: "attempt:2",
    startedAt: "2026-12-03T08:00:00.000Z",
    purpose: "tutoring",
    servedBy: "Provider One",
    servedModel: "vendor/model-1017",
    finishReason: "length",
    inputTokens: 0,
    outputTokens: 8192,
  },
  {
    id: "attempt:1",
    startedAt: "2026-12-03T07:59:00.000Z",
    purpose: "evaluation",
    servedBy: null,
    servedModel: null,
    finishReason: null,
    inputTokens: null,
    outputTokens: null,
  },
];
const panel = (locale: "en" | "es" | "eu" = "es") => {
  hooks.index = 0;
  return <ModelCallsPanel client={client} locale={locale} runId="run:one" />;
};
const button = () => tree(panel()).find((node) => node.type === "button");
const load = () => {
  (button()?.props.onClick as () => void)();
};
const message = (role: string) =>
  tree(panel())
    .filter((node) => node.props.role === role)
    .map(text);
const cells = () =>
  tree(panel())
    .filter((node) => node.type === "tr")
    .map((row) =>
      tree(row)
        .filter((node) => node.type === "td")
        .map(text),
    )
    .slice(1);

beforeEach(() => {
  hooks.values = [];
  vi.clearAllMocks();
});

it("asks for the calls only when requested and shows who answered each one", async () => {
  expect(text(button())).toBe("Mostrar las llamadas al modelo");
  expect(tree(panel()).some((node) => node.type === "table")).toBe(false);
  expect(message("status")).toEqual([]);
  expect(client.modelCalls).not.toHaveBeenCalled();
  const pending = Promise.withResolvers<readonly ModelCall[]>();
  client.modelCalls.mockReturnValueOnce(pending.promise);
  load();
  expect(client.modelCalls).toHaveBeenCalledWith("run:one", expect.any(AbortSignal));
  expect(button()?.props.disabled).toBe(true);
  expect(message("status")).toEqual(["Cargando las llamadas al modelo…"]);
  pending.resolve(CALLS);
  await vi.waitFor(() => {
    expect(button()?.props.disabled).toBe(false);
  });
  expect(message("status")).toEqual([]);
  expect(text(button())).toBe("Actualizar las llamadas al modelo");
  const unknown = "Desconocido";
  expect(cells()).toEqual([
    ["08:00", "Tutor", "Provider One", "vendor/model-1017", "Cortada por longitud", "0", "8192"],
    ["08:00", "Evaluación", unknown, unknown, unknown, unknown, unknown],
  ]);
  for (const locale of ["en", "es", "eu"] as const)
    expect(renderToStaticMarkup(panel(locale))).toMatchSnapshot(`model calls in ${locale}`);
});

it("says when a session has no calls", async () => {
  client.modelCalls.mockResolvedValueOnce([]);
  load();
  await vi.waitFor(() => {
    expect(tree(panel()).map(text)).toContain("Esta sesión no tiene llamadas al modelo.");
  });
  expect(tree(panel()).some((node) => node.type === "table")).toBe(false);
});

it("keeps the calls already shown when a refresh fails, and can be tried again", async () => {
  client.modelCalls.mockResolvedValueOnce(CALLS);
  load();
  await vi.waitFor(() => {
    expect(cells()).toHaveLength(2);
  });
  client.modelCalls.mockRejectedValueOnce(new Error("offline"));
  load();
  await vi.waitFor(() => {
    expect(message("alert")).toEqual([
      "No se han podido cargar las llamadas al modelo. Inténtalo de nuevo.",
    ]);
  });
  expect(cells()).toHaveLength(2);
  expect(button()?.props.disabled).toBe(false);
});

it("shows nothing when the server client cannot list the calls", () => {
  hooks.index = 0;
  expect(tree(<ModelCallsPanel client={undefined} locale="es" runId="run:one" />)).toEqual([]);
});
