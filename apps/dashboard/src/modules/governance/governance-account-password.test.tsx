import type { ReactElement, SubmitEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { reviewElements } from "../evaluation/react-tree.fixture.js";
import { AccountPasswordForm, checkAccountPasswords } from "./governance-account-password.js";
import type {
  GovernanceControllerActions,
  GovernanceState,
} from "./governance-controller-contracts.js";
import { GovernanceController } from "./governance-controller.js";
import { governanceMessages } from "./governance-messages.js";
import { GovernanceModule } from "./governance-module.js";
import {
  USER_A,
  USER_B,
  controllerClient,
  openTwoClassCenter,
} from "./governance-controller-test-support.fixture.js";

const m = governanceMessages("en");

type Element = ReactElement<{
  readonly children?: string;
  readonly disabled?: boolean;
  readonly onSubmit?: (event: SubmitEvent<HTMLFormElement>) => void;
  readonly onInput?: (event: { currentTarget: object; target: object }) => void;
}>;

async function selectedStudent(
  state: "pending" | "active" | "disabled",
  role: "student" | "teacher" = "student",
): Promise<GovernanceState> {
  const { controller } = await openTwoClassCenter();
  controller.selectAccount(USER_A);
  return {
    ...controller.state,
    accounts: controller.state.accounts.map((row) => ({
      ...row,
      login: "ana-garcia",
      role,
      state,
    })),
  };
}

function markup(state: GovernanceState, locale: "en" | "es" | "eu" = "en"): string {
  const controller = new GovernanceController(controllerClient(), () => undefined);
  return renderToStaticMarkup(
    <GovernanceModule locale={locale} state={state} controller={controller} />,
  );
}

function passwordForm(state: GovernanceState) {
  const setAccountPassword = vi.fn<GovernanceControllerActions["setAccountPassword"]>();
  const controller = Object.assign(new GovernanceController(controllerClient(), () => undefined), {
    setAccountPassword,
  });
  const elements = reviewElements(
    <GovernanceModule locale="en" state={state} controller={controller} />,
  ) as readonly Element[];
  const forms = elements.filter((element) => element.type === "form");
  return { setAccountPassword, elements, form: forms[forms.length - 1] };
}

function submit(form: Element | undefined, fields: Record<string, string>): void {
  vi.stubGlobal(
    "FormData",
    class {
      get(name: string) {
        return fields[name] ?? null;
      }
    },
  );
  form?.props.onSubmit?.({ currentTarget: {}, preventDefault: vi.fn() } as never);
}

class Input {
  dataset: Record<string, string> = {};
  validity = { valid: true };
  validationMessage = "";
  setAttribute = vi.fn();
  setCustomValidity = vi.fn();
  closest = () => null;
  constructor(public value: string) {}
}

function passwordInputs(password: string, confirmation: string) {
  vi.stubGlobal("HTMLInputElement", Input);
  const inputs = { password: new Input(password), confirmation: new Input(confirmation) };
  const form = {
    elements: { namedItem: (name: "password" | "confirmation") => inputs[name] },
  } as never;
  return { form, ...inputs };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("governance student password controls", () => {
  it("offers to set a pending student's password instead of activating the account", async () => {
    const html = markup(await selectedStudent("pending"));
    expect(html).toContain("<p>Login: ana-garcia</p>");
    expect(html).toContain("<summary>Set password</summary>");
    expect(html).not.toContain("Reset password");
    expect(html).not.toContain(">Enable<");
    expect(html).not.toContain(">Disable<");
    expect(html).toMatchSnapshot();
  });

  it("offers a reset beside the state toggle for active and disabled students", async () => {
    for (const [state, toggle] of [
      ["active", ">Disable<"],
      ["disabled", ">Enable<"],
    ] as const) {
      const html = markup(await selectedStudent(state));
      expect(html).toContain(toggle);
      expect(html).toContain("<summary>Reset password</summary>");
      expect(html).not.toContain("Set password");
    }
    const spanish = markup(await selectedStudent("active"), "es");
    expect(spanish).toContain("<p>Usuario de acceso: ana-garcia</p>");
    expect(spanish).toContain("<summary>Restablecer contraseña</summary>");
    expect(markup(await selectedStudent("pending"), "es")).toContain(
      "<summary>Establecer contraseña</summary>",
    );
    expect(markup(await selectedStudent("pending"), "eu")).toContain(
      "<summary>Ezarri pasahitza</summary>",
    );
  });

  it("never offers a password to teacher accounts and hides a pending teacher's activation", async () => {
    for (const state of ["pending", "active"] as const) {
      const html = markup(await selectedStudent(state, "teacher"));
      expect(html).not.toContain("governance-password");
      expect(html).toContain("<p>Login: ana-garcia</p>");
    }
    expect(markup(await selectedStudent("pending", "teacher"))).not.toContain(">Enable<");
  });

  it("tells the teacher only about the selected account whose password was saved", async () => {
    const state = await selectedStudent("active");
    expect(markup(state)).not.toContain(m.passwordSaved);
    expect(markup({ ...state, credentialSetFor: USER_A })).toContain(
      `<p role="status">${m.passwordSaved}</p>`,
    );
    expect(markup({ ...state, credentialSetFor: USER_B })).not.toContain(m.passwordSaved);
  });

  it("submits only matching passwords within the server bounds", async () => {
    const { form, setAccountPassword } = passwordForm(await selectedStudent("pending"));
    submit(form, { password: "short", confirmation: "short" });
    submit(form, { password: "x".repeat(257), confirmation: "x".repeat(257) });
    submit(form, { password: "student password", confirmation: "student passwort" });
    expect(setAccountPassword).not.toHaveBeenCalled();
    submit(form, { password: "x".repeat(12), confirmation: "x".repeat(12) });
    expect(setAccountPassword).toHaveBeenCalledExactlyOnceWith("x".repeat(12));
  });

  it("disables saving while busy or when the account cannot be managed", async () => {
    const state = await selectedStudent("active");
    const enabled = passwordForm(state);
    const button = (elements: readonly Element[]) =>
      elements.find(
        (element) => element.type === "button" && element.props.children === "Reset password",
      );
    expect(button(enabled.elements)?.props.disabled).toBe(false);
    expect(button(passwordForm({ ...state, busy: true }).elements)?.props.disabled).toBe(true);
    const unmanaged = {
      ...state,
      accounts: state.accounts.map((row) => ({ ...row, canManageAccount: false })),
    };
    expect(button(passwordForm(unmanaged).elements)?.props.disabled).toBe(true);
  });

  it("validates both fields with the server bounds and shows errors on edited or touched fields", () => {
    const short = passwordInputs("short", "");
    checkAccountPasswords(short.form, short.password as never, m);
    expect(short.password.setCustomValidity).toHaveBeenLastCalledWith(m.passwordHelp);
    expect(short.confirmation.setCustomValidity).toHaveBeenLastCalledWith(m.mismatch);
    expect(short.password.dataset.touched).toBe("true");
    expect(short.confirmation.dataset.touched).toBeUndefined();

    const touched = passwordInputs("x".repeat(257), "x".repeat(257));
    touched.password.dataset.touched = "true";
    checkAccountPasswords(touched.form, touched.confirmation as never, m);
    expect(touched.password.setCustomValidity).toHaveBeenLastCalledWith(m.passwordHelp);
    expect(touched.confirmation.setCustomValidity).toHaveBeenLastCalledWith("");
    expect(touched.password.setAttribute).toHaveBeenCalledWith("aria-invalid", "false");
    expect(touched.confirmation.dataset.touched).toBe("true");

    const valid = passwordInputs("x".repeat(12), "x".repeat(12));
    checkAccountPasswords(valid.form, {} as EventTarget, m);
    expect(valid.password.setCustomValidity).toHaveBeenLastCalledWith("");
    expect(valid.confirmation.setCustomValidity).toHaveBeenLastCalledWith("");
    expect(valid.password.setAttribute).not.toHaveBeenCalled();
  });

  it("ignores input events from forms without both password fields", () => {
    vi.stubGlobal("HTMLInputElement", Input);
    const password = new Input("x".repeat(12));
    for (const elements of [
      { password: undefined, confirmation: password },
      { password, confirmation: undefined },
    ]) {
      const form = {
        elements: { namedItem: (name: "password" | "confirmation") => elements[name] ?? null },
      } as never;
      checkAccountPasswords(form, password as never, m);
    }
    expect(password.setCustomValidity).not.toHaveBeenCalled();
  });

  it("wires the form input event to field validation", async () => {
    const { form } = passwordForm(await selectedStudent("pending"));
    const inputs = passwordInputs("x".repeat(12), "");
    form?.props.onInput?.({ currentTarget: inputs.form, target: inputs.confirmation });
    expect(inputs.confirmation.setCustomValidity).toHaveBeenLastCalledWith(m.mismatch);
    expect(inputs.confirmation.dataset.touched).toBe("true");
  });

  it("renders the standalone form with private password inputs", () => {
    const html = renderToStaticMarkup(
      <AccountPasswordForm m={m} locale="en" label="Set password" disabled save={vi.fn()} />,
    );
    expect(html.match(/type="password"/gu)).toHaveLength(2);
    expect(html.match(/autoComplete="new-password"/gu)).toHaveLength(2);
    expect(html).toContain('<button type="submit" disabled="">Set password</button>');
  });
});
