import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { hooks } from "../../hook-stub.fixture.js";
import { text, tree } from "../server-settings/forms.fixture.js";
import type { ClassInvitationOutcome } from "./class-invitation-client.boundary.js";
import { ClassInvitationView } from "./class-invitation.js";
import { classInvitationMessages } from "./messages.js";

vi.mock("react", async (original) =>
  (await import("../../hook-stub.fixture.js")).stubbedReact(await original<object>()),
);
const client = vi.hoisted(() => ({ classInvitation: vi.fn() }));
vi.mock("./class-invitation-client.boundary.js", () => client);

const m = classInvitationMessages("en");

interface Handlers {
  readonly onChange?: (event: { readonly target: { readonly value: string } }) => void;
  readonly onSubmit?: (event: { readonly preventDefault: () => void }) => void;
  readonly onClick?: () => void;
  readonly "aria-busy"?: boolean;
  readonly disabled?: boolean;
  readonly value?: string;
  readonly min?: number;
  readonly max?: number;
  readonly type?: string;
  readonly required?: boolean;
  readonly inputMode?: string;
}
const fetchRequest = vi.fn();
const CODE = "ABCD-EFGH-JKMN";
const response = (invitation: object | null, available = true) => ({
  kind: "class-invitation",
  protocolVersion: "0.1",
  requestId: "r",
  classId: "class:a",
  available,
  invitation:
    invitation === null
      ? null
      : { code: CODE, capacity: 30, used: 3, updatedAt: "2026-12-16T10:00:00.000Z", ...invitation },
});
const ok = (value: object = response({})) => Promise.resolve({ ok: true, value });
const failed = (reason: "missing" | "conflict" | "error") =>
  Promise.resolve({ ok: false, reason } satisfies ClassInvitationOutcome);

function render(classId: string | null = "class:a", locale: "es" | "en" | "eu" = "en") {
  hooks.index = 0;
  hooks.effects = [];
  hooks.dependencies = [];
  return tree(
    <ClassInvitationView fetchRequest={fetchRequest} locale={locale} classId={classId} />,
  );
}
const settle = async () => {
  for (let index = 0; index < 4; index += 1) await Promise.resolve();
};
async function load(result: Promise<object>) {
  client.classInvitation.mockReturnValue(result);
  render();
  const cleanup = hooks.effects[0]?.();
  await settle();
  return cleanup;
}
/** The headings and paragraphs a teacher reads, in order. */
const visible = () =>
  render()
    .filter((node) => ["h2", "p", "code"].includes(String(node.type)))
    .map((node) => text(node))
    .join("|");
function find(type: string, caption?: string): Handlers {
  const found = render().find(
    (node) => node.type === type && (caption === undefined || text(node) === caption),
  ) as ReactElement<Handlers> | undefined;
  if (found === undefined) throw new Error(`Missing ${type} ${caption ?? ""}.`);
  return found.props;
}
const buttons = () =>
  render()
    .filter((node) => node.type === "button")
    .map((node) => text(node));
const submit = () => {
  const preventDefault = vi.fn();
  find("form").onSubmit?.({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
};
const type = (value: string) => {
  find("input").onChange?.({ target: { value } });
};
const sent = (index = 1) => client.classInvitation.mock.calls[index]?.[1] as object;
const confirm = vi.fn<(message: string) => boolean>();

beforeEach(() => {
  hooks.values = [];
  vi.stubGlobal("crypto", { randomUUID: () => "uuid" });
  vi.stubGlobal("window", { confirm });
});
afterEach(() => {
  vi.unstubAllGlobals();
  client.classInvitation.mockReset();
  confirm.mockReset();
});

it("renders nothing without a class and loads the selected class otherwise", async () => {
  expect(render(null)).toEqual([]);
  expect(hooks.effects[0]?.()).toBeUndefined();
  expect(client.classInvitation).not.toHaveBeenCalled();
  expect(visible()).toBe(
    `${m.title}|${m.intro("Create my account with an invitation")}|${m.loading}`,
  );
  expect(find("section")["aria-busy"]).toBe(true);
  expect(hooks.dependencies[0]).toEqual([fetchRequest, "class:a", 0]);
  await load(ok());
  expect(client.classInvitation).toHaveBeenCalledWith(
    fetchRequest,
    {
      kind: "class-invitation-query",
      protocolVersion: "0.1",
      requestId: "class-invitation:uuid",
      classId: "class:a",
    },
    expect.any(AbortSignal),
  );
  expect(visible()).toBe(
    `${m.title}|${m.intro("Create my account with an invitation")}|${CODE}|${CODE}|${m.usage(3, 30)}`,
  );
  expect(find("section")["aria-busy"]).toBe(false);
  expect(find("fieldset").disabled).toBe(false);
  expect(find("input")).toMatchObject({
    type: "number",
    inputMode: "numeric",
    min: 3,
    max: 1000,
    required: true,
    value: "30",
  });
  expect(buttons()).toEqual([m.raise, m.rotate, m.disable]);
});

it("uses the student client's own words in every language", () => {
  const intro = (locale: "es" | "eu") =>
    render("class:a", locale)
      .filter((node) => node.type === "p")
      .map((node) => text(node))[0];
  expect(intro("es")).toContain("«Crear mi cuenta con una invitación»");
  expect(intro("eu")).toContain("«Sortu nire kontua gonbidapen batekin»");
});

it("words the counts and the student's choice in every language", () => {
  expect(
    (["es", "en", "eu"] as const).map((locale) => {
      const words = classInvitationMessages(locale);
      return [words.usage(3, 30), words.belowUsed(3), words.intro("X")];
    }),
  ).toEqual([
    [
      "3 de 30 altas",
      "Las altas permitidas no pueden ser menos que las ya hechas (3).",
      "Con un único código, cada alumno crea su propia cuenta: ejecuta marea, elige «X» y escribe su nombre, este código, el usuario que quiera y una contraseña.",
    ],
    [
      "3 of 30 sign-ups",
      "Sign-ups allowed cannot be fewer than those already made (3).",
      "With one code, each student creates their own account: they run marea, choose “X” and enter their name, this code, the username they want and a password.",
    ],
    [
      "3 alta, 30 onartutatik",
      "Onartutako altak ezin dira dagoeneko egindakoak baino gutxiago izan (3).",
      "Kode bakar batekin, ikasle bakoitzak bere kontua sortzen du: marea exekutatzen du, «X» aukeratzen du eta bere izena, kode hau, nahi duen erabiltzailea eta pasahitz bat idazten ditu.",
    ],
  ]);
});

it("tells when the code is full and keeps the capacity at least one", async () => {
  await load(ok(response({ used: 30 })));
  expect(visible()).toContain(`${m.usage(30, 30)}|${m.full}`);
  hooks.values = [];
  await load(ok(response({ used: 0, capacity: 1 })));
  expect(visible()).not.toContain(m.full);
  expect(find("input").min).toBe(1);
});

it("explains that a class outside center administration has no code", async () => {
  await load(ok(response(null, false)));
  expect(visible()).toBe(
    `${m.title}|${m.intro("Create my account with an invitation")}|${m.unavailable}`,
  );
  expect(buttons()).toEqual([]);
});

it("leaves the block out on a server without class codes", async () => {
  await load(failed("missing"));
  expect(render()).toEqual([]);
});

it("offers to reload after a failed load and ignores answers after leaving", async () => {
  await load(failed("error"));
  expect(find("p", `${m.error} ${m.reload}`)).toBeDefined();
  expect(visible()).not.toContain(m.loading);
  find("button", m.reload).onClick?.();
  expect(hooks.values[6]).toBe(1);
  hooks.values = [];
  let finish: (value: object) => void = () => undefined;
  client.classInvitation.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render();
  const cleanup = hooks.effects[0]?.();
  expect(typeof cleanup).toBe("function");
  cleanup?.();
  finish({ ok: true, value: response({}) });
  await settle();
  expect(hooks.values[0]).toBeNull();
  expect(hooks.values[2]).toBe(true);
});

it("forgets every earlier answer, problem and saved change when it loads again", () => {
  hooks.values = [response({}), "error", false, true, true];
  expect(render()).toEqual([]);
  client.classInvitation.mockReturnValue(new Promise(() => undefined));
  hooks.effects[0]?.();
  expect(hooks.values.slice(0, 5)).toEqual([null, null, true, false, false]);
});

it("creates a code with the chosen capacity", async () => {
  await load(ok(response(null)));
  expect(visible()).toContain(m.none);
  expect(buttons()).toEqual([m.create]);
  expect(find("input")).toMatchObject({ min: 1, value: "30" });
  type("25");
  client.classInvitation.mockReturnValue(ok(response({ capacity: 25, used: 0 })));
  submit();
  expect(find("section")["aria-busy"]).toBe(true);
  expect(find("fieldset").disabled).toBe(true);
  expect(render().some((node) => node.props.role === "status")).toBe(false);
  expect(sent()).toEqual({
    kind: "class-invitation-create",
    protocolVersion: "0.1",
    classId: "class:a",
    requestId: "class-invitation:uuid",
    capacity: 25,
  });
  expect(confirm).not.toHaveBeenCalled();
  await settle();
  expect(visible()).toContain(m.usage(0, 25));
  expect(find("p", m.saved)).toBeDefined();
  expect(find("section")["aria-busy"]).toBe(false);
});

it("allows more sign-ups but never fewer than those made or outside the bounds", async () => {
  await load(ok());
  for (const [value, message] of [
    ["2", m.belowUsed(3)],
    ["0", m.invalidCapacity],
    ["1001", m.invalidCapacity],
    ["", m.invalidCapacity],
    ["2.5", m.invalidCapacity],
  ] as const) {
    type(value);
    submit();
    expect(render().find((node) => node.props.role === "alert")).toBeDefined();
    expect(text(render().find((node) => node.props.role === "alert"))).toBe(message);
  }
  expect(client.classInvitation).toHaveBeenCalledOnce();
  type("3");
  expect(hooks.values[3]).toBe(false);
  client.classInvitation.mockReturnValue(ok(response({ capacity: 3 })));
  submit();
  expect(sent()).toMatchObject({ kind: "class-invitation-capacity", capacity: 3 });
  await settle();
  expect(find("input").value).toBe("3");
  expect(render().some((node) => node.props.role === "alert")).toBe(false);
});

it("replaces the code only after confirmation", async () => {
  await load(ok());
  confirm.mockReturnValue(false);
  find("button", m.rotate).onClick?.();
  expect(confirm).toHaveBeenCalledWith(m.rotateConfirm);
  expect(client.classInvitation).toHaveBeenCalledOnce();
  type("0");
  find("button", m.rotate).onClick?.();
  expect(confirm).toHaveBeenCalledOnce();
  type("2");
  confirm.mockReturnValue(true);
  client.classInvitation.mockReturnValue(ok(response({ code: "PQRS-TUVW-XYZ2", used: 0 })));
  find("button", m.rotate).onClick?.();
  expect(sent()).toMatchObject({ kind: "class-invitation-rotate", capacity: 2 });
  await settle();
  expect(visible()).toContain("PQRS-TUVW-XYZ2");
});

it("disables the code only after confirmation, whatever the capacity field says", async () => {
  await load(ok());
  type("not a number");
  confirm.mockReturnValue(false);
  find("button", m.disable).onClick?.();
  expect(confirm).toHaveBeenCalledWith(m.disableConfirm);
  expect(client.classInvitation).toHaveBeenCalledOnce();
  confirm.mockReturnValue(true);
  client.classInvitation.mockReturnValue(ok(response(null)));
  find("button", m.disable).onClick?.();
  expect(sent()).toEqual({
    kind: "class-invitation-disable",
    protocolVersion: "0.1",
    classId: "class:a",
    requestId: "class-invitation:uuid",
  });
  await settle();
  expect(visible()).toContain(m.none);
  expect(find("input").value).toBe("30");
});

it.each([
  ["conflict", m.conflict],
  ["error", m.error],
] as const)("explains a %s while saving and offers to reload", async (reason, message) => {
  await load(ok());
  client.classInvitation.mockReturnValue(failed(reason));
  submit();
  await settle();
  expect(find("p", `${message} ${m.reload}`)).toBeDefined();
  expect(visible()).toContain(CODE);
  expect(find("section")["aria-busy"]).toBe(false);
  expect(render().some((node) => node.props.role === "status")).toBe(false);
});
