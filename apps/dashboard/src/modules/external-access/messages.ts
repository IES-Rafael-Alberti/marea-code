import type { DashboardLocale } from "../../messages.js";

const messages = {
  es: {
    needsSetup: "Falta configurar este tipo de acceso en el servidor.",
    configure: "Configurar cuentas del centro",
    title: "Cuentas Google del centro",
    unconfigured:
      "Las cuentas Google del centro todavía no están configuradas en este servidor. Cuando lo estén, aquí eliges qué correos y grupos pueden entrar en esta clase.",
    restart:
      "Las cuentas Google del centro ya están configuradas, pero aún no están activas. Reinicia marea-teacher para activarlo.",
    intro:
      "El alumnado que coincida con alguna de estas entradas puede entrar en esta clase con su cuenta del proveedor. La primera vez Marea le crea la cuenta; si quitas la entrada, pierde el acceso en su siguiente inicio de sesión.",
    values: "Entradas nuevas (una por línea)",
    add: "Añadir",
    remove: "Quitar",
    empty: "Todavía no hay entradas.",
    loading: "Cargando el acceso…",
    saved: "Cambios guardados.",
    rejected: "No se han añadido porque no son válidas:",
    tooMany: "Añade como máximo 200 entradas cada vez.",
    error: "No se pudo cargar o guardar el acceso. Vuelve a intentarlo.",
    conflict:
      "No se pudo aplicar el cambio: la clase admite como máximo 500 entradas y debe estar dada de alta en la administración del centro.",
    retry: "Volver a intentar",
  },
  en: {
    needsSetup: "This sign-in method needs server setup.",
    configure: "Configure school accounts",
    title: "School Google accounts",
    unconfigured:
      "School Google accounts are not configured on this server yet. Once they are, choose here which addresses and groups may join this class.",
    restart:
      "School Google accounts are configured but not active yet. Restart marea-teacher to activate them.",
    intro:
      "Students who match any of these entries can join this class with their provider account. Marea creates their account the first time; removing the entry ends their access at their next sign-in.",
    values: "New entries (one per line)",
    add: "Add",
    remove: "Remove",
    empty: "There are no entries yet.",
    loading: "Loading access…",
    saved: "Changes saved.",
    rejected: "These were not added because they are not valid:",
    tooMany: "Add at most 200 entries at a time.",
    error: "Access could not be loaded or saved. Try again.",
    conflict:
      "The change could not be applied: a class accepts at most 500 entries and must be registered in center administration.",
    retry: "Try again",
  },
  eu: {
    needsSetup: "Sarbide mota hau zerbitzarian konfiguratu behar da.",
    configure: "Konfiguratu ikastetxeko kontuak",
    title: "Ikastetxeko Google kontuak",
    unconfigured:
      "Ikastetxeko Google kontuak ez daude oraindik zerbitzari honetan konfiguratuta. Konfiguratzen direnean, hemen aukeratuko duzu zein helbide eta talde sar daitezkeen ikasgela honetan.",
    restart:
      "Ikastetxeko Google kontuak konfiguratuta daude, baina oraindik ez daude aktibo. Berrabiarazi marea-teacher aktibatzeko.",
    intro:
      "Sarrera hauetako batekin bat datozen ikasleak hornitzailearen kontuarekin sar daitezke ikasgela honetan. Lehen aldian Mareak kontua sortzen die; sarrera kentzen baduzu, hurrengo saio-hasieran galduko dute sarbidea.",
    values: "Sarrera berriak (bat lerro bakoitzeko)",
    add: "Gehitu",
    remove: "Kendu",
    empty: "Oraindik ez dago sarrerarik.",
    loading: "Sarbidea kargatzen…",
    saved: "Aldaketak gorde dira.",
    rejected: "Hauek ez dira gehitu, ez baitira baliozkoak:",
    tooMany: "Gehitu gehienez 200 sarrera aldi bakoitzean.",
    error: "Ezin izan da sarbidea kargatu edo gorde. Saiatu berriro.",
    conflict:
      "Ezin izan da aldaketa aplikatu: ikasgela batek gehienez 500 sarrera onartzen ditu eta ikastetxearen administrazioan erregistratuta egon behar du.",
    retry: "Saiatu berriro",
  },
} as const;

export function externalAccessMessages(locale: DashboardLocale) {
  return messages[locale];
}

/** Names of the dashboard and student client controls the how-to refers to, localized by their owners. */
interface ManualAccountLabels {
  readonly accounts: string;
  readonly setPassword: string;
  readonly login: string;
  readonly signIn: string;
}

const manualMessages = {
  es: {
    title: "Cuentas con usuario y contraseña",
    intro:
      "Sin cuentas Google, el centro puede crear la cuenta de cada alumno y ponerle una contraseña.",
    steps: (l: ManualAccountLabels) => [
      `Crea la cuenta del alumno en ${l.accounts}.`,
      `Abre la cuenta y pulsa «${l.setPassword}».`,
      `Comunica al alumno su «${l.login}» y la contraseña.`,
      `El alumno ejecuta marea, elige «${l.signIn}» y escribe esos datos.`,
    ],
    open: "Ir a las cuentas del centro",
    ask: "Solo la administración del centro puede crear cuentas y contraseñas: pídeselo al administrador del centro.",
  },
  en: {
    title: "Accounts with a login and password",
    intro:
      "Without Google accounts, the school can create each student's account and give it a password.",
    steps: (l: ManualAccountLabels) => [
      `Create the student's account in ${l.accounts}.`,
      `Open the account and press “${l.setPassword}”.`,
      `Give the student their “${l.login}” and the password.`,
      `The student runs marea, chooses “${l.signIn}” and enters them.`,
    ],
    open: "Go to school accounts",
    ask: "Only school administrators can create accounts and passwords: ask your school administrator.",
  },
  eu: {
    title: "Erabiltzaile eta pasahitza duten kontuak",
    intro:
      "Google konturik gabe, ikastetxeak ikasle bakoitzaren kontua sor dezake eta pasahitz bat jarri.",
    steps: (l: ManualAccountLabels) => [
      `Sortu ikaslearen kontua hemen: ${l.accounts}.`,
      `Ireki kontua eta sakatu «${l.setPassword}».`,
      `Eman ikasleari bere «${l.login}» eta pasahitza.`,
      `Ikasleak marea exekutatzen du, «${l.signIn}» aukeratzen du eta datu horiek idazten ditu.`,
    ],
    open: "Joan ikastetxeko kontuetara",
    ask: "Ikastetxeko administratzaileek bakarrik sor ditzakete kontuak eta pasahitzak: eskatu ikastetxeko administratzaileari.",
  },
} as const;

export function manualAccountMessages(locale: DashboardLocale) {
  return manualMessages[locale];
}
