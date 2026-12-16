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

const invitationMessages = {
  es: {
    title: "Código de invitación de la clase",
    intro: (enroll: string) =>
      `Con un único código, cada alumno crea su propia cuenta: ejecuta marea, elige «${enroll}» y escribe su nombre, este código, el usuario que quiera y una contraseña.`,
    unavailable:
      "Para usar un código, esta clase debe estar dada de alta en la administración del centro.",
    none: "Esta clase todavía no tiene código.",
    capacity: "Altas permitidas",
    create: "Crear código",
    usage: (used: number, capacity: number) => `${String(used)} de ${String(capacity)} altas`,
    full: "El código ya no admite más altas. Amplía las altas si faltan alumnos.",
    raise: "Ampliar altas",
    rotate: "Cambiar código",
    rotateConfirm:
      "El código actual dejará de funcionar al momento y el nuevo empezará sin altas. Las cuentas ya creadas no cambian. ¿Continuar?",
    disable: "Desactivar",
    disableConfirm:
      "El código dejará de funcionar al momento. Las cuentas ya creadas no cambian. ¿Continuar?",
    invalidCapacity: "Indica un número de altas entre 1 y 1000.",
    belowUsed: (used: number) =>
      `Las altas permitidas no pueden ser menos que las ya hechas (${String(used)}).`,
    loading: "Cargando el código…",
    saved: "Cambios guardados.",
    error: "No se pudo cargar o guardar el código. Vuelve a intentarlo.",
    conflict:
      "No se pudo aplicar el cambio: el código ha cambiado mientras tanto. Vuelve a cargarlo.",
    reload: "Volver a cargar",
  },
  en: {
    title: "Class invitation code",
    intro: (enroll: string) =>
      `With one code, each student creates their own account: they run marea, choose “${enroll}” and enter their name, this code, the username they want and a password.`,
    unavailable: "To use a code, this class must be registered in school administration.",
    none: "This class has no code yet.",
    capacity: "Sign-ups allowed",
    create: "Create code",
    usage: (used: number, capacity: number) => `${String(used)} of ${String(capacity)} sign-ups`,
    full: "The code accepts no more sign-ups. Allow more if students are missing.",
    raise: "Allow more sign-ups",
    rotate: "Change code",
    rotateConfirm:
      "The current code stops working at once and the new one starts with no sign-ups. Accounts already created do not change. Continue?",
    disable: "Disable",
    disableConfirm:
      "The code stops working at once. Accounts already created do not change. Continue?",
    invalidCapacity: "Enter a number of sign-ups between 1 and 1000.",
    belowUsed: (used: number) =>
      `Sign-ups allowed cannot be fewer than those already made (${String(used)}).`,
    loading: "Loading the code…",
    saved: "Changes saved.",
    error: "The code could not be loaded or saved. Try again.",
    conflict: "The change could not be applied: the code changed in the meantime. Reload it.",
    reload: "Reload",
  },
  eu: {
    title: "Ikasgelako gonbidapen-kodea",
    intro: (enroll: string) =>
      `Kode bakar batekin, ikasle bakoitzak bere kontua sortzen du: marea exekutatzen du, «${enroll}» aukeratzen du eta bere izena, kode hau, nahi duen erabiltzailea eta pasahitz bat idazten ditu.`,
    unavailable:
      "Kode bat erabiltzeko, ikasgela hau ikastetxearen administrazioan erregistratuta egon behar du.",
    none: "Ikasgela honek ez du koderik oraindik.",
    capacity: "Onartutako altak",
    create: "Sortu kodea",
    usage: (used: number, capacity: number) =>
      `${String(used)} alta, ${String(capacity)} onartutatik`,
    full: "Kodeak ez du alta gehiago onartzen. Baimendu alta gehiago ikasleak falta badira.",
    raise: "Baimendu alta gehiago",
    rotate: "Aldatu kodea",
    rotateConfirm:
      "Uneko kodeak berehala utziko dio funtzionatzeari eta berria altarik gabe hasiko da. Dagoeneko sortutako kontuak ez dira aldatzen. Jarraitu?",
    disable: "Desaktibatu",
    disableConfirm:
      "Kodeak berehala utziko dio funtzionatzeari. Dagoeneko sortutako kontuak ez dira aldatzen. Jarraitu?",
    invalidCapacity: "Idatzi 1 eta 1000 arteko alta kopurua.",
    belowUsed: (used: number) =>
      `Onartutako altak ezin dira dagoeneko egindakoak baino gutxiago izan (${String(used)}).`,
    loading: "Kodea kargatzen…",
    saved: "Aldaketak gorde dira.",
    error: "Ezin izan da kodea kargatu edo gorde. Saiatu berriro.",
    conflict: "Ezin izan da aldaketa aplikatu: kodea aldatu da bitartean. Kargatu berriro.",
    reload: "Kargatu berriro",
  },
} as const;

export function classInvitationMessages(locale: DashboardLocale) {
  return invitationMessages[locale];
}
