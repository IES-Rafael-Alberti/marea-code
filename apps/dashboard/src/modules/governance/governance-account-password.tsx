import { CredentialPasswordSchema } from "@marea/protocol";
import type { ReactElement } from "react";

import { SecretInput } from "../../forms/secret-input.js";
import { showFieldValidity } from "../../forms/validation.js";
import type { DashboardLocale } from "../../messages.js";
import type { GovernanceMessages } from "./governance-messages.js";
import { formText } from "./governance-view-parts.js";

const FIELDS = [
  ["password", "newPassword"],
  ["confirmation", "repeatPassword"],
] as const;

/** Uses the server bounds and reveals an error on the edited field or a touched one. */
export function checkAccountPasswords(
  form: HTMLFormElement,
  target: EventTarget,
  m: GovernanceMessages,
): void {
  const password = form.elements.namedItem("password");
  const confirmation = form.elements.namedItem("confirmation");
  if (!(password instanceof HTMLInputElement) || !(confirmation instanceof HTMLInputElement))
    return;
  password.setCustomValidity(
    CredentialPasswordSchema.safeParse(password.value).success ? "" : m.passwordHelp,
  );
  confirmation.setCustomValidity(confirmation.value === password.value ? "" : m.mismatch);
  for (const input of [password, confirmation])
    if (input === target || input.dataset.touched !== undefined) showFieldValidity(input);
}

/** Double entry like the setup wizard; the typed password lives only in these fields. */
export function AccountPasswordForm({
  m,
  locale,
  label,
  disabled,
  save,
}: {
  readonly m: GovernanceMessages;
  readonly locale: DashboardLocale;
  readonly label: string;
  readonly disabled: boolean;
  readonly save: (password: string) => void;
}): ReactElement {
  return (
    <details className="governance-password">
      <summary>{label}</summary>
      <form
        onInput={(event) => {
          checkAccountPasswords(event.currentTarget, event.target, m);
        }}
        onSubmit={(event) => {
          const password = formText(event, "password");
          if (
            password === formText(event, "confirmation") &&
            CredentialPasswordSchema.safeParse(password).success
          )
            save(password);
        }}
      >
        {FIELDS.map(([name, text]) => (
          <label key={name}>
            {m[text]}
            <SecretInput
              label={m[text]}
              locale={locale}
              name={name}
              required
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
            />
            <span className="field-error" aria-live="polite" />
          </label>
        ))}
        <button type="submit" disabled={disabled}>
          {label}
        </button>
      </form>
    </details>
  );
}
