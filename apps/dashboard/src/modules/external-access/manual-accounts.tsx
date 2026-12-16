import { translate } from "@marea/i18n";

import type { DashboardLocale } from "../../messages.js";
import { workspaceMessages } from "../../profiles/workspace-navigation.js";
import { governanceMessages } from "../governance/governance-messages.js";
import { manualAccountMessages } from "./messages.js";

/**
 * How a class gets students without school Google accounts: the center creates each account
 * and sets its password. Only center administrators reach the accounts, so others are told whom
 * to ask instead of being sent to a section they cannot open.
 */
export function ManualAccounts({
  locale,
  administrator,
}: {
  readonly locale: DashboardLocale;
  readonly administrator: boolean;
}) {
  const m = manualAccountMessages(locale);
  const w = workspaceMessages(locale);
  const g = governanceMessages(locale);
  return (
    <section className="dashboard-module manual-accounts">
      <h2>{m.title}</h2>
      <p>{m.intro}</p>
      <ol>
        {m
          .steps({
            accounts: `${w.settings} → ${w.administration} → ${g.accounts}`,
            setPassword: g.setPassword,
            login: g.login,
            signIn: translate("student.auth.login", locale),
          })
          .map((step) => (
            <li key={step}>{step}</li>
          ))}
      </ol>
      {administrator ? (
        <a href="?view=settings&settings=administration">{m.open}</a>
      ) : (
        <p>{m.ask}</p>
      )}
    </section>
  );
}
