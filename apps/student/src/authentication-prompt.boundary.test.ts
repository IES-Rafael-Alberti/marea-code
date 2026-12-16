import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface PromptContext {
  readonly input: NodeJS.ReadableStream;
}

interface InputOptions {
  readonly message: string;
  readonly required: boolean;
  readonly validate?: (value: string) => true | string;
}

interface PasswordOptions {
  readonly mask: string;
  readonly message: string;
  readonly validate: (value: string) => boolean | string;
}

interface SelectOptions {
  readonly choices: readonly { readonly name: string; readonly value: string }[];
  readonly message: string;
}

const vendor = vi.hoisted(() => ({
  input: vi.fn<(options: InputOptions, context?: PromptContext) => Promise<string>>(),
  password: vi.fn<(options: PasswordOptions, context?: PromptContext) => Promise<string>>(),
  select: vi.fn<(options: SelectOptions, context?: PromptContext) => Promise<string>>(),
}));

vi.mock("@inquirer/input", () => ({ default: vendor.input }));
vi.mock("@inquirer/password", () => ({ default: vendor.password }));
vi.mock("@inquirer/select", () => ({ default: vendor.select }));

import { createTranslator } from "@marea/i18n";
import { IdentityProviderIdSchema } from "@marea/protocol";

import {
  createAuthenticationPrompt,
  createInquirerAuthenticationQuestions,
  type AuthenticationMethodChoice,
  type AuthenticationQuestions,
} from "./authentication-prompt.boundary.js";

const NO_PROVIDERS = { providers: [] };
const GOOGLE = {
  providerId: IdentityProviderIdSchema.parse("org.marea.google-workspace"),
  displayName: { es: "Google del centro", en: "School Google", eu: "Ikastetxeko Google" },
};

class ScriptedQuestions implements AuthenticationQuestions {
  readonly choices: {
    readonly message: string;
    readonly values: readonly AuthenticationMethodChoice[];
  }[] = [];
  readonly prompts: string[] = [];
  method = "login";
  secrets: string[] = ["password"];
  texts: string[] = ["student"];

  choose(message: string, choices: readonly AuthenticationMethodChoice[]) {
    this.choices.push({ message, values: choices });
    return Promise.resolve(this.method);
  }

  secret(message: string): Promise<string> {
    this.prompts.push(message);
    return Promise.resolve(this.secrets.shift() ?? "");
  }

  readonly validators = new Map<string, (value: string) => true | string>();

  text(message: string, validate?: (value: string) => true | string): Promise<string> {
    this.prompts.push(message);
    if (validate !== undefined) this.validators.set(message, validate);
    return Promise.resolve(this.texts.shift() ?? "");
  }
}

describe("student authentication prompt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("collects a login with localized labels", async () => {
    const questions = new ScriptedQuestions();
    const translator = createTranslator("en");

    await expect(
      createAuthenticationPrompt(questions, translator).authenticate("missing", NO_PROVIDERS),
    ).resolves.toEqual({
      kind: "login",
      login: "student",
      password: "password",
    });
    expect(questions.choices).toEqual([
      {
        message: "How would you like to continue?",
        values: [
          { name: "Sign in", value: "login" },
          { name: "Create my account with an invitation", value: "enroll" },
        ],
      },
    ]);
    expect(questions.prompts).toEqual(["Username", "Password"]);
  });

  it("collects enrollment and explains a rejected stored session", async () => {
    const questions = new ScriptedQuestions();
    questions.method = "enroll";
    questions.texts = ["Student Ada", "physics_invite_2026", "ada.student"];
    const prompt = createAuthenticationPrompt(questions, createTranslator("en"));

    await expect(prompt.authenticate("rejected", NO_PROVIDERS)).resolves.toEqual({
      displayName: "Student Ada",
      invitationCode: "physics_invite_2026",
      kind: "enroll",
      login: "ada.student",
      password: "password",
    });
    expect(questions.choices[0]?.message).toContain("saved session is no longer valid");
    expect(questions.prompts).toEqual([
      "Name shown to your teacher",
      "Invitation code",
      "Username",
      "Password",
    ]);
  });

  it("offers each external provider in the interface language and returns its choice", async () => {
    const questions = new ScriptedQuestions();
    questions.method = "external:org.marea.google-workspace";
    const prompt = createAuthenticationPrompt(questions, createTranslator("es"));

    await expect(prompt.authenticate("missing", { providers: [GOOGLE] })).resolves.toEqual({
      kind: "external",
      providerId: "org.marea.google-workspace",
    });
    expect(questions.choices[0]?.values).toEqual([
      { name: "Iniciar sesión", value: "login" },
      { name: "Crear mi cuenta con una invitación", value: "enroll" },
      { name: "Entrar con Google del centro", value: "external:org.marea.google-workspace" },
    ]);
    expect(questions.prompts).toEqual([]);
    questions.method = "external:org.other";
    questions.texts = ["Student Ada", "physics_invite_2026", "ada.student"];
    await expect(prompt.authenticate("missing", { providers: [GOOGLE] })).resolves.toMatchObject({
      kind: "enroll",
    });
  });

  it("asks which class to work in by its display name", async () => {
    const questions = new ScriptedQuestions();
    questions.method = "class:two";
    const prompt = createAuthenticationPrompt(questions, createTranslator("en"));
    await expect(
      prompt.chooseClass([
        { classId: "class:one", displayName: "Databases" },
        { classId: "class:two", displayName: "Programming" },
      ]),
    ).resolves.toBe("class:two");
    expect(questions.choices).toEqual([
      {
        message: "Which class are you working in?",
        values: [
          { name: "Databases", value: "class:one" },
          { name: "Programming", value: "class:two" },
        ],
      },
    ]);
  });

  describe("a session left open", () => {
    // Local times, as the student reads them on their own clock.
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 15);
    beforeEach(() => {
      vi.useFakeTimers({ now: at(4, 18), toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const ask = async (locale: "es" | "en" | "eu", opened: Date, answer = "continue") => {
      const questions = new ScriptedQuestions();
      questions.method = answer;
      const prompt = createAuthenticationPrompt(questions, createTranslator(locale), () => true);
      const choice = await prompt.chooseSession({
        projectDisplayName: "practica-web",
        openedAt: opened.toISOString(),
      });
      return { choice, questions };
    };

    it("offers to continue it first, which is what Enter takes, or to start a new one", async () => {
      const continued = await ask("es", at(4, 10));
      expect(continued.choice).toBe("continue");
      expect(continued.questions.choices).toEqual([
        {
          message: "Tienes una sesión abierta de hoy a las 10:15 en «practica-web».",
          values: [
            { name: "Continuar", value: "continue" },
            { name: "Empezar una nueva", value: "new" },
          ],
        },
      ]);
      expect((await ask("es", at(4, 10), "new")).choice).toBe("new");
    });

    it.each([
      ["es", at(3, 23), "Tienes una sesión abierta de ayer a las 23:15 en «practica-web»."],
      [
        "es",
        at(2, 23),
        "Tienes una sesión abierta del 2 de diciembre a las 23:15 en «practica-web».",
      ],
      ["en", at(4, 0), "You have a session open from today at 12:15 AM in “practica-web”."],
      ["en", at(3, 10), "You have a session open from yesterday at 10:15 AM in “practica-web”."],
      ["en", at(1, 10), "You have a session open from December 1 at 10:15 AM in “practica-web”."],
      ["eu", at(4, 10), "Gaur 10:15 orduko saio bat irekita duzu «practica-web» proiektuan."],
      ["eu", at(3, 10), "Atzo 10:15 orduko saio bat irekita duzu «practica-web» proiektuan."],
      [
        "eu",
        at(2, 10),
        "Saio bat irekita duzu «practica-web» proiektuan (abenduaren 2(a), 10:15).",
      ],
    ] as const)("says in %s when it was opened (%s)", async (locale, opened, message) => {
      const { questions } = await ask(locale, opened);
      expect(questions.choices[0]?.message.replaceAll(/\s/gu, " ")).toBe(message);
    });

    it("continues it without asking where nobody can answer", async () => {
      const questions = new ScriptedQuestions();
      questions.method = "new";
      const prompt = createAuthenticationPrompt(questions, createTranslator("es"), () => false);
      await expect(
        prompt.chooseSession({ projectDisplayName: "p", openedAt: at(4, 10).toISOString() }),
      ).resolves.toBe("continue");
      expect(questions.choices).toEqual([]);
    });
  });

  it("asks again for a malformed code with a friendly message and trims a pasted one", async () => {
    const questions = new ScriptedQuestions();
    questions.method = "enroll";
    questions.texts = ["Ada", "  abcd-efgh-jkmn \t", "ada"];
    const prompt = createAuthenticationPrompt(questions, createTranslator("es"));
    await expect(prompt.authenticate("missing", NO_PROVIDERS)).resolves.toMatchObject({
      invitationCode: "abcd-efgh-jkmn",
    });
    expect([...questions.validators.keys()]).toEqual(["Código de invitación"]);
    const validate = questions.validators.get("Código de invitación");
    if (validate === undefined) throw new Error("The code was not validated.");
    expect(validate(" ABCD-EFGH-JKMN ")).toBe(true);
    expect(validate("physics_invite_2026")).toBe(true);
    for (const malformed of ["", "ABCD", "ABCD EFGH JKMN", "código-de-clase"])
      expect(validate(malformed)).toBe(
        "Código no válido. Escríbelo tal como te lo ha dado tu profesor, por ejemplo ABCD-EFGH-JKMN.",
      );
  });

  it("rejects an invalid invitation at the input boundary", async () => {
    const questions = new ScriptedQuestions();
    questions.method = "enroll";
    questions.texts = ["Student Ada", "invalid code"];

    await expect(
      createAuthenticationPrompt(questions, createTranslator("es")).authenticate(
        "missing",
        NO_PROVIDERS,
      ),
    ).rejects.toThrow();
  });

  it("adapts Inquirer with required text and masked validated secrets", async () => {
    vendor.select.mockResolvedValue("login");
    vendor.input.mockResolvedValue("student");
    vendor.password.mockResolvedValue("password");
    const questions = createInquirerAuthenticationQuestions(createTranslator("en"));
    const choices = [{ name: "Sign in", value: "login" }];

    await expect(questions.choose("Method", choices)).resolves.toBe("login");
    await expect(questions.text("Username")).resolves.toBe("student");
    await expect(questions.secret("Password")).resolves.toBe("password");
    expect(vendor.select.mock.calls[0]?.[0]).toEqual({ choices, message: "Method" });
    expect(vendor.input.mock.calls[0]?.[0]).toStrictEqual({ message: "Username", required: true });
    for (const prompt of [vendor.select, vendor.input, vendor.password]) {
      expect(prompt.mock.calls[0]?.[1]?.input).toBeDefined();
    }
    const passwordOptions = vendor.password.mock.calls[0]?.[0];
    if (passwordOptions === undefined) throw new Error("Password options were not captured.");
    expect(passwordOptions).toMatchObject({ mask: "*", message: "Password" });
    expect(passwordOptions.validate("")).toBe("This field is required.");
    expect(passwordOptions.validate("secret")).toBe(true);
  });

  it("passes a text validator to Inquirer", async () => {
    vendor.input.mockResolvedValue("ABCD-EFGH-JKMN");
    const validate = (value: string) => value.length > 3 || "short";
    const questions = createInquirerAuthenticationQuestions(createTranslator("en"));
    await expect(questions.text("Code", validate)).resolves.toBe("ABCD-EFGH-JKMN");
    expect(vendor.input.mock.calls[0]?.[0]).toEqual({ message: "Code", required: true, validate });
  });
});
