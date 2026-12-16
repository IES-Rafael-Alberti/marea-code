import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ClassInvitationView } from "./class-invitation.js";
import { ManualAccounts } from "./manual-accounts.js";
import { StudentAccessView } from "./student-access.js";
import { ExternalAccessView } from "./view.js";

const markup = (locale: "es" | "en" | "eu", administrator: boolean) =>
  renderToStaticMarkup(<ManualAccounts locale={locale} administrator={administrator} />);

it("walks an administrator through creating an account and setting its password", () => {
  expect(markup("es", true)).toBe(
    '<section class="dashboard-module manual-accounts"><h2>Cuentas con usuario y contraseña</h2>' +
      "<p>Sin cuentas Google, el centro puede crear la cuenta de cada alumno y ponerle una contraseña.</p><ol>" +
      "<li>Crea la cuenta del alumno en Ajustes → Centro → Cuentas.</li>" +
      "<li>Abre la cuenta y pulsa «Establecer contraseña».</li>" +
      "<li>Comunica al alumno su «Usuario de acceso» y la contraseña.</li>" +
      "<li>El alumno ejecuta marea, elige «Iniciar sesión» y escribe esos datos.</li></ol>" +
      '<a href="?view=settings&amp;settings=administration">Ir a las cuentas del centro</a></section>',
  );
});

it("tells other teachers to ask the center administrator instead of linking to accounts", () => {
  const shown = markup("es", false);
  expect(shown).not.toContain("<a");
  expect(shown).toContain(
    "<p>Solo la administración del centro puede crear cuentas y contraseñas: pídeselo al administrador del centro.</p></section>",
  );
});

it("names the same controls the dashboard and the student client show in every locale", () => {
  expect(markup("en", true)).toContain(
    "<li>Create the student&#x27;s account in Settings → School → Accounts.</li>" +
      "<li>Open the account and press “Set password”.</li>" +
      "<li>Give the student their “Login” and the password.</li>" +
      "<li>The student runs marea, chooses “Sign in” and enters them.</li>",
  );
  expect(markup("eu", false)).toContain(
    "<li>Sortu ikaslearen kontua hemen: Ezarpenak → Ikastetxea → Kontuak.</li>" +
      "<li>Ireki kontua eta sakatu «Ezarri pasahitza».</li>" +
      "<li>Eman ikasleari bere «Saioa hasteko izena» eta pasahitza.</li>" +
      "<li>Ikasleak marea exekutatzen du, «Hasi saioa» aukeratzen du eta datu horiek idazten ditu.</li>",
  );
});

it("shows school Google accounts, then the class code, then manually created accounts", () => {
  const fetchRequest = vi.fn();
  const view = StudentAccessView({
    fetchRequest,
    locale: "eu",
    classId: "class:a",
    administrator: true,
  }) as ReactElement<{ className: string; children: ReactElement[] }>;
  expect(view.props.className).toBe("student-access");
  const [google, code, manual] = view.props.children;
  expect(isValidElement(google) && google.type).toBe(ExternalAccessView);
  expect(google?.props).toEqual({ fetchRequest, locale: "eu", classId: "class:a" });
  expect(isValidElement(code) && code.type).toBe(ClassInvitationView);
  expect(code?.props).toEqual({ fetchRequest, locale: "eu", classId: "class:a" });
  expect(isValidElement(manual) && manual.type).toBe(ManualAccounts);
  expect(manual?.props).toEqual({ locale: "eu", administrator: true });
});
