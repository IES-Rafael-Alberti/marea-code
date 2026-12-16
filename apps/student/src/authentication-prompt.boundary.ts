import input from "@inquirer/input";
import password from "@inquirer/password";
import select from "@inquirer/select";
import { formatDate, type Translator } from "@marea/i18n";
import { InvitationCodeSchema } from "@marea/protocol";

import { withAuthenticationInput } from "./authentication-input.boundary.js";

import { terminalIsInteractive } from "./version-gate.boundary.js";

import type { AuthenticationPrompt } from "./conversation-interface.js";
import type {
  AuthenticationInput,
  AuthenticationOptions,
  AuthenticationReason,
  OpenSession,
  SelectableClass,
  SessionChoice,
} from "./contracts.js";

export interface AuthenticationMethodChoice {
  readonly name: string;
  readonly value: string;
}

export interface AuthenticationQuestions {
  choose(message: string, choices: readonly AuthenticationMethodChoice[]): Promise<string>;
  secret(message: string): Promise<string>;
  /** `validate` answers true or the message that asks for the value again. */
  text(message: string, validate?: (value: string) => true | string): Promise<string>;
}

export function createInquirerAuthenticationQuestions(
  translator: Translator,
): AuthenticationQuestions {
  return Object.freeze({
    choose: (message: string, choices: readonly AuthenticationMethodChoice[]) =>
      withAuthenticationInput((context) => select({ choices, message }, context)),
    secret: (message: string) =>
      withAuthenticationInput((context) =>
        password(
          {
            mask: "*",
            message,
            validate: (value) => value.length > 0 || translator.t("student.auth.required"),
          },
          context,
        ),
      ),
    text: (message: string, validate?: (value: string) => true | string) =>
      withAuthenticationInput((context) =>
        input(
          { message, required: true, ...(validate === undefined ? {} : { validate }) },
          context,
        ),
      ),
  });
}

const EXTERNAL = "external:";

function daysAgo(opened: Date, now: Date): number {
  const midnight = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return (midnight(now) - midnight(opened)) / 86_400_000;
}

/** "You have a session open from today at 10:15 in …", in the student's language and time zone. */
function describeOpenSession(session: OpenSession, translator: Translator, now: Date): string {
  const opened = new Date(session.openedAt);
  const days = daysAgo(opened, now);
  const time = formatDate(translator.locale, opened, { timeStyle: "short" });
  const project = session.projectDisplayName;
  if (days === 0) return translator.t("student.resume.today", { project, time });
  if (days === 1) return translator.t("student.resume.yesterday", { project, time });
  const date = formatDate(translator.locale, opened, { day: "numeric", month: "long" });
  return translator.t("student.resume.earlier", { project, time, date });
}

export function createAuthenticationPrompt(
  questions: AuthenticationQuestions,
  translator: Translator,
  isInteractive = terminalIsInteractive,
): AuthenticationPrompt {
  const text = (key: Parameters<Translator["t"]>[0]) => translator.t(key);
  return Object.freeze({
    async authenticate(
      reason: AuthenticationReason,
      options: AuthenticationOptions,
    ): Promise<AuthenticationInput> {
      const method = await questions.choose(
        text(reason === "rejected" ? "student.auth.method-rejected" : "student.auth.method"),
        [
          { name: text("student.auth.login"), value: "login" },
          { name: text("student.auth.enroll"), value: "enroll" },
          ...options.providers.map((provider) => ({
            name: translator.t("student.auth.external", {
              provider: provider.displayName[translator.locale],
            }),
            value: `${EXTERNAL}${provider.providerId}`,
          })),
        ],
      );
      const provider = options.providers.find(
        (candidate) => `${EXTERNAL}${candidate.providerId}` === method,
      );
      if (provider !== undefined) return { kind: "external", providerId: provider.providerId };
      if (method === "login") {
        return {
          kind: "login",
          login: await questions.text(text("student.auth.login-label")),
          password: await questions.secret(text("student.auth.password-label")),
        };
      }
      return {
        displayName: await questions.text(text("student.auth.display-name-label")),
        // Spaces around a pasted code are harmless; the server compares class codes in capitals.
        invitationCode: InvitationCodeSchema.parse(
          (
            await questions.text(
              text("student.auth.invitation-label"),
              (value) =>
                InvitationCodeSchema.safeParse(value.trim()).success ||
                text("student.auth.invitation-invalid"),
            )
          ).trim(),
        ),
        kind: "enroll",
        login: await questions.text(text("student.auth.login-label")),
        password: await questions.secret(text("student.auth.password-label")),
      };
    },
    chooseClass: (classes: readonly SelectableClass[]) =>
      questions.choose(
        text("student.auth.class"),
        classes.map((entry) => ({ name: entry.displayName, value: entry.classId })),
      ),
    async chooseSession(session: OpenSession): Promise<SessionChoice> {
      if (!isInteractive()) return "continue";
      const answer = await questions.choose(
        describeOpenSession(session, translator, new Date()),
        // The first choice is the one Enter takes.
        [
          { name: text("student.resume.continue"), value: "continue" },
          { name: text("student.resume.new"), value: "new" },
        ],
      );
      return answer === "new" ? "new" : "continue";
    },
  });
}
