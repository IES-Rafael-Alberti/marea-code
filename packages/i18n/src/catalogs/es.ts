import type { CompleteCatalog } from "../keys.js";

const spanishCatalog = {
  "dashboard.validation.name":
    "Usa entre 1 y 120 letras, números, espacios, puntos, apóstrofos o guiones; empieza por una letra o número.",
  "dashboard.validation.login":
    "Usa entre 3 y 64 letras minúsculas, números, puntos, guiones bajos o guiones; empieza por una letra o número.",
  "dashboard.validation.id":
    "Usa entre 1 y 128 letras, números, puntos, guiones bajos, dos puntos o guiones; empieza por una letra o número.",
  "bootstrap.checking-connection": "Comprobando la conexión con el servidor del profesor…",
  "bootstrap.connection-failed":
    "No se ha podido conectar con el servidor del profesor. Comprueba la conexión e inténtalo de nuevo.",
  "bootstrap.connection-failed-at":
    "No se ha podido conectar con el servidor del profesor en {{origin}}. Comprueba la dirección, la conexión y que el servidor está en funcionamiento.",
  "bootstrap.login-required": "Inicia sesión para conectar Marea con tu servidor del profesor.",
  "bootstrap.ready": "Marea está lista.",
  "bootstrap.resuming-session": "Reanudando tu sesión…",
  "bootstrap.starting-session": "Iniciando tu sesión…",
  "errors.auth.invalid": "La autenticación ha fallado. Inicia sesión de nuevo.",
  "errors.protocol.incompatible": "Este cliente no es compatible con el servidor del profesor.",
  "errors.request.invalid": "No se ha podido entender la solicitud.",
  "errors.run.unavailable": "La sesión ya no está disponible.",
  "errors.server.error": "El servidor del profesor no ha podido completar la solicitud.",
  "student.auth.class": "¿En qué clase vas a trabajar?",
  "student.auth.display-name-label": "Nombre que verá tu profesor",
  "student.auth.external": "Entrar con {{provider}}",
  "student.auth.external-complete": "Ya puedes cerrar esta ventana y volver a Marea.",
  "student.auth.external-failed":
    "No se ha podido completar el acceso. Cierra esta ventana e inténtalo de nuevo desde Marea.",
  "student.auth.external-open": "Abre esta dirección en tu navegador para continuar: {{url}}",
  "student.auth.enroll": "Crear mi cuenta con una invitación",
  "student.auth.invitation-label": "Código de invitación",
  "student.auth.login": "Iniciar sesión",
  "student.auth.login-label": "Usuario",
  "student.auth.method": "¿Cómo quieres acceder?",
  "student.auth.method-rejected":
    "Tu sesión guardada ya no es válida. ¿Cómo quieres acceder de nuevo?",
  "student.auth.password-label": "Contraseña",
  "student.auth.required": "Este campo es obligatorio.",
  "student.auth.invitation-invalid":
    "Código no válido. Escríbelo tal como te lo ha dado tu profesor, por ejemplo ABCD-EFGH-JKMN.",
  "student.cli.help":
    'Uso: marea [--server <URL>] [--lang <locale>] [--no-mouse]\n     marea feedback\n     marea feedback --ack <id-aviso>\n     marea logout\n     marea report ["qué ha pasado"]\n\nAbre Marea en el proyecto actual, consulta el feedback docente pendiente, marca un aviso como leído, cierra la sesión guardada para elegir de nuevo cómo iniciarla o prepara un informe del problema con todos los registros. Usa --lang automatic, es, en o eu para esta ejecución.',
  "student.cli.logout-done":
    "Sesión cerrada. La próxima vez que ejecutes marea podrás elegir cómo iniciar sesión.",
  "student.cli.invalid-language":
    "La opción de idioma {{option}} no es válida. Usa automatic, es, en o eu.",
  "student.cli.language-save-failed":
    "No se ha podido guardar el idioma de la interfaz. Solo estará activo durante esta sesión.",
  "student.cli.connecting": "Conectando a {{server}}…",
  "student.cli.server-url-missing":
    "Marea todavía no tiene configurada la dirección del servidor del profesor.",
  "student.cli.class-configuration-required":
    "El profesor debe guardar la configuración de esta clase en Ajustes → Esta clase antes de que puedas empezar. Después, vuelve a ejecutar marea; no necesitas reinstalar ni borrar tu sesión.",
  "student.cli.run-unavailable":
    "El servidor no puede abrir esta sesión. Pide al profesor que compruebe tu acceso y que la configuración de la clase esté guardada; después vuelve a ejecutar marea.",
  "student.cli.enroll-code-invalid":
    "Código no válido. Comprueba con tu profesor el código de invitación y vuelve a ejecutar marea.",
  "student.cli.enroll-code-exhausted":
    "Este código ya no admite más altas. Pide a tu profesor que amplíe las altas o que te dé un código nuevo; después vuelve a ejecutar marea.",
  "student.cli.enroll-login-taken":
    "Ese usuario ya existe, elige otro. Vuelve a ejecutar marea y crea tu cuenta con un usuario distinto.",
  "student.cli.connection-timeout":
    "El servidor no ha respondido a tiempo. Comprueba que sigue encendido y que estás en la red del aula; vuelve a ejecutar marea.",
  "student.cli.response-invalid":
    "El servidor ha enviado una respuesta que este cliente no puede leer. Comprueba la dirección del servidor y comunica este código al profesor.",
  "student.cli.terminal-required": "Abre marea directamente en una terminal interactiva.",
  "student.cli.renderer-failed":
    "No se ha podido abrir la interfaz de terminal. Prueba en otra terminal y comunica este código si vuelve a fallar.",
  "student.cli.local-state-invalid":
    "Marea no puede leer los datos guardados de este proyecto. Conserva esos datos y comunica este código al profesor para poder recuperarlos.",
  "student.cli.local-state-newer":
    "Los datos guardados de este proyecto los creó una versión más reciente de Marea. Actualiza Marea para continuar; no se ha borrado nada.",
  "student.cli.local-state-recovered":
    "Marea no ha podido leer algunos datos guardados en este equipo, así que los ha apartado sin borrar nada. Si tenías una sesión abierta, se recuperará del servidor. Puede que tengas que volver a identificarte.",
  "student.cli.failure-code":
    "Código de diagnóstico: {{code}}. Inclúyelo al comunicar el problema.",
  "student.cli.unexpected-error": "Marea no ha podido iniciarse. Inténtalo de nuevo.",
  "student.cli.report-hint":
    'Si no sabes cómo solucionarlo, prepara un informe con: marea report "qué ha pasado"',
  "student.report.usage":
    'Uso: marea report ["qué ha pasado"]\n     marea report --no-message\n     marea report --send <archivo>\n\nPrepara un informe del problema con todos los registros de Marea, lo guarda en este ordenador y lo envía al servidor del profesor. --send reenvía un informe guardado.',
  "student.report.message-hint":
    'Puedes explicar qué ha pasado con: marea report "no he podido iniciar"',
  "student.report.message-question": "¿Quieres escribir ahora un mensaje para el informe?",
  "student.report.message-write": "Sí, escribir un mensaje",
  "student.report.message-skip": "No, enviarlo sin mensaje",
  "student.report.message-confirm":
    "¿Enviar el informe sin mensaje? Explicar qué ha pasado ayuda mucho a encontrar el problema.",
  "student.report.message-confirm-yes": "Sí, enviarlo sin mensaje",
  "student.report.message-confirm-no": "No, escribir un mensaje",
  "student.report.message-label": "¿Qué ha pasado?",
  "student.report.message-required":
    'Escribe qué ha pasado entre comillas: marea report "no he podido iniciar". Para preparar el informe sin mensaje, usa: marea report --no-message',
  "student.report.collecting": "Preparando el informe con los registros de Marea…",
  "student.report.saved": "Informe guardado en {{path}}",
  "student.report.saved-here-warning":
    "No se ha podido guardar en la carpeta de Marea, así que el informe está en la carpeta actual. Contiene tu conversación: no lo subas a Git ni lo compartas públicamente.",
  "student.report.failed":
    "No se ha podido preparar el informe. Vuelve a intentarlo o avisa al profesor.",
  "student.report.sending": "Enviando el informe al servidor del profesor…",
  "student.report.sent": "Informe enviado al profesor junto con tu sesión ({{reportId}}).",
  "student.report.sent-unidentified":
    "Informe enviado al profesor sin identificarte, porque no hay una sesión iniciada en este proyecto ({{reportId}}).",
  "student.report.sent-trimmed":
    "Para que cupiera, el informe enviado no incluye el contenido de algunos archivos. El archivo guardado sí está completo.",
  "student.report.not-sent-no-server":
    "El informe no se ha enviado porque no hay ningún servidor configurado.",
  "student.report.not-sent-unreachable":
    "El informe no se ha enviado porque no se ha podido contactar con el servidor del profesor.",
  "student.report.not-sent-unsupported":
    "El informe no se ha enviado porque el servidor del profesor es de una versión que todavía no recibe informes.",
  "student.report.not-sent-rejected":
    "El informe no se ha enviado porque el servidor lo ha rechazado (código {{status}}).",
  "student.report.not-sent-too-large":
    "El informe es demasiado grande para enviarlo. Entrega a tu profesor el archivo {{path}}",
  "student.report.not-sent-rate-limited":
    "El servidor del profesor ha recibido demasiados informes seguidos y no ha aceptado este. Puede que ya le haya llegado; espera unos minutos antes de reenviarlo.",
  "student.report.not-sent-share-full":
    "El servidor del profesor ya tiene muchos informes tuyos recientes y no acepta más por ahora. Conserva el archivo e inténtalo otro día, o entrégaselo a tu profesor.",
  "student.report.not-sent-too-slow":
    "El informe no se ha enviado porque la conexión ha sido demasiado lenta.",
  "student.report.not-sent-busy":
    "El informe no se ha enviado porque el servidor del profesor está ocupado o lleno en este momento.",
  "student.report.not-sent-conflict":
    "El servidor ya tiene un informe distinto con el mismo identificador, así que no ha aceptado este. Entrega el archivo a tu profesor.",
  "student.report.resend-hint":
    "Puedes reenviarlo más tarde con: {{command}}. También puedes entregar ese archivo a tu profesor.",
  "student.report.send-invalid": "{{path}} no es un informe de Marea que se pueda enviar.",
  "student.feedback.ack-hint": "Cuando lo hayas leído, márcalo como leído con: {{command}}",
  "student.feedback.acknowledged": "Feedback marcado como leído.",
  "student.feedback.empty": "No hay feedback docente pendiente.",
  "student.feedback.failed":
    "No se ha podido confirmar el feedback. Repite el mismo comando; es seguro reintentarlo.",
  "student.feedback.heading": "Feedback docente pendiente (hasta 32 avisos)",
  "student.feedback.login-required":
    "No hay un acceso de alumno guardado para este servidor y proyecto. Inicia sesión con marea primero.",
  "student.git.cancel": "Cancelar",
  "student.git.cancelled": "Crea el repositorio cuando quieras y vuelve a iniciar Marea.",
  "student.git.confirm":
    "Marea necesita un repositorio Git para registrar tus cambios y mostrarlos al profesor. ¿Crearlo en esta carpeta?",
  "student.git.create": "Sí, crear repositorio",
  "student.git.dubious-ownership":
    'Git no se fía del propietario de esta carpeta (ocurre con memorias USB, carpetas de red u otra cuenta), así que Marea no la toca ni crea un repositorio nuevo. Si confías en ella, ejecuta git config --global --add safe.directory "{{path}}" y vuelve a iniciar Marea.',
  "student.git.missing":
    "Marea necesita Git para registrar tu trabajo. Instala Git y vuelve a iniciar Marea.",
  "student.git.not-root":
    "Marea debe ejecutarse desde la carpeta raíz de tu proyecto. Estás en {{current}}, pero el repositorio Git empieza en {{root}}.",
  "student.git.not-root-home":
    "Ese repositorio ocupa tu carpeta personal; probablemente se creó por error.",
  "student.git.not-root-instruction": 'Ejecuta cd "{{root}}" y vuelve a lanzar marea.',
  "student.git.not-root-exit": "Salir",
  "student.git.not-root-create": "Crear un repositorio nuevo en {{current}}",
  "student.approval.summary.write": "Escribir un fichero del proyecto",
  "student.approval.summary.edit_file": "Modificar un fichero del proyecto",
  "student.approval.summary.execute": "Ejecutar un comando en el proyecto",
  "student.approval.summary.delete": "Borrar un fichero del proyecto",
  "student.version.mismatch":
    "La versión de Marea de este equipo ({{client}}) no es la misma que la del servidor del profesorado ({{server}}).",
  "student.version.recommendation":
    "Lo recomendable es que el profesorado actualice el servidor o que ejecutes marea update en este equipo, para que las dos versiones coincidan.",
  "student.version.question":
    "Si continúas con versiones distintas, algo podría fallar o comportarse de otra forma. ¿Aceptas ese riesgo?",
  "student.version.continue": "Sí, acepto el riesgo y continúo",
  "student.version.exit": "No, salir",
  "student.resume.continue": "Continuar",
  "student.resume.earlier":
    "Tienes una sesión abierta del {{date}} a las {{time}} en «{{project}}».",
  "student.resume.new": "Empezar una nueva",
  "student.resume.today": "Tienes una sesión abierta de hoy a las {{time}} en «{{project}}».",
  "student.resume.yesterday": "Tienes una sesión abierta de ayer a las {{time}} en «{{project}}».",
  "student.version.declined": "No has aceptado el riesgo, así que Marea no se ha iniciado.",
  "student.version.terminal-required":
    "Para aceptar el riesgo necesito que abras marea directamente en una terminal interactiva.",
  "student.conversation.approve": "Y aprobar",
  "student.conversation.input-placeholder": "Escribe un mensaje",
  "student.conversation.marea-label": "Marea",
  "student.conversation.reject": "N rechazar",
  "student.conversation.retry": "Escribe /retry para reintentar",
  "student.conversation.status-cancelled": "Turno cancelado",
  "student.conversation.status-failed": "El turno ha fallado",
  "student.conversation.student-label": "Tú",
  "student.conversation.title": "Marea · aula",
  "student.tui.approval.approve": "Autorizar",
  "student.tui.approval.approve-all": "Autorizar todas",
  "student.tui.approval.approved-all": "Autorizada junto con las restantes de este lote",
  "student.tui.approval.position": "Acción {{position}} de {{total}}",
  "student.tui.approval.remaining": "Después:",
  "student.tui.approval.approved": "Autorizado",
  "student.tui.approval.cancelled": "Cancelado",
  "student.tui.approval.collapse": "v contraer",
  "student.tui.approval.edit-after": "+ después",
  "student.tui.approval.edit-before": "- antes",
  "student.tui.approval.edit-all": "todas las apariciones",
  "student.tui.approval.edit-one": "una aparición",
  "student.tui.approval.background-note":
    "Seguirá funcionando en segundo plano hasta que termine, el tutor lo pare o salgas de Marea.",
  "student.tui.approval.execute-warning":
    "El comando se ejecutará con tus permisos del sistema; puede modificar archivos fuera del proyecto.",
  "student.tui.approval.expand": "> mostrar todo",
  "student.tui.approval.lines": "{{count}} línea(s)",
  "student.tui.approval.lines.one": "{{count}} línea",
  "student.tui.approval.lines.other": "{{count}} líneas",
  "student.tui.approval.reason-placeholder": "Motivo opcional; Enter para confirmar",
  "student.tui.approval.reject": "Rechazar",
  "student.tui.approval.rejected": "Rechazado",
  "student.tui.approval.rejected-with-reason": "Rechazado: {{reason}}",
  "student.tui.approval.title": "Autorizar · {{name}}",
  "student.tui.banner.branch": "rama",
  "student.tui.banner.directory": "directorio",
  "student.tui.banner.footer": "/help para los comandos · /exit para terminar",
  "student.tui.banner.model": "modelo",
  "student.tui.banner.repository": "repositorio",
  "student.tui.command.details-description": "alternar outputs compactos o detallados",
  "student.tui.command.exit-description": "salir de Marea",
  "student.tui.command.help-description": "mostrar los comandos y atajos",
  "student.tui.command.language-description": "cambiar el idioma de la interfaz",
  "student.tui.command.retry-description": "reanudar el último turno interrumpido",
  "student.tui.command.usage-description": "mostrar u ocultar los tokens usados en la sesión",
  "student.tui.composer.placeholder": "Escribe a Marea…",
  "student.tui.failure.recovery-pending": "Hay un turno guardado pendiente de reanudación.",
  "student.tui.failure.startup-failed": "El tutor no ha podido preparar su presentación inicial.",
  "student.tui.failure.startup-next":
    "Escribe tu pregunta para empezar con ella o usa /retry para intentarlo de nuevo.",
  "student.tui.failure.startup-read-only":
    "Durante la presentación inicial el tutor solo puede leer el proyecto, pero ha intentado modificarlo.",
  "student.tui.failure.deadline-exceeded": "Se ha alcanzado el tiempo máximo de esta petición.",
  "student.tui.failure.budget-exhausted":
    "La sesión no dispone de presupuesto suficiente para otra petición.",
  "student.tui.failure.concurrency-limited": "Hay otra petición en curso. Espera a que termine.",
  "student.tui.failure.provider-interrupted": "El proveedor ha interrumpido la respuesta.",
  "student.tui.failure.resume-detail": "Puedes reanudar el turno desde el último punto guardado.",
  "student.tui.failure.action-not-prepared":
    "Marea no pudo preparar esa acción. Vuelve a pedirla paso a paso.",
  "student.tui.failure.invalid-response":
    "No se ha podido leer la respuesta del modelo de IA. Escribe /retry para intentarlo de nuevo.",
  "student.tui.failure.model-failed": "Ha fallado la respuesta del modelo de IA.",
  "student.tui.failure.credit-exhausted":
    "El servicio de IA del centro se ha quedado sin crédito; avisa al profesorado.",
  "student.tui.failure.request-rejected":
    "El servicio de IA ha rechazado esta petición. Si vuelve a pasar, avisa al profesorado.",
  "student.tui.failure.model-unavailable":
    "El modelo de IA elegido para la clase no está disponible; avisa al profesorado.",
  "student.tui.failure.empty-response":
    "El modelo no ha devuelto ninguna respuesta. Escribe /retry para intentarlo de nuevo.",
  "student.tui.failure.context-exceeded":
    "La conversación no cabe en el contexto del modelo, ni siquiera resumiéndola. Prueba con un mensaje más corto; si vuelve a pasar, avisa a tu profesor.",
  "student.tui.failure.materials-exceed-context":
    "El tutor no puede responder: los materiales de la clase no caben en el contexto del modelo elegido. Avisa a tu profesor para que los reduzca o elija un modelo con más contexto.",
  "student.tui.failure.log-location": "Registro de fallos en este equipo: {{path}}",
  "student.tui.failure.session-continued-elsewhere":
    "Has continuado esta sesión en otro equipo. Para seguir aquí, ejecuta marea de nuevo y elige continuar.",
  "student.tui.failure.session-ended-by-teacher":
    "Tu docente ha finalizado esta sesión. Ejecuta marea de nuevo para empezar una nueva.",
  "student.tui.failure.session-expired":
    "Esta sesión ha caducado por inactividad o por alcanzar su límite de tiempo. Ejecuta marea de nuevo para empezar una nueva.",
  "student.tui.help": `## Comandos

- \`/help\` — muestra esta ayuda.
- \`/retry\` — reanuda el último turno interrumpido sin repetir tu mensaje.
- \`/details\` — alterna entre outputs compactos y completos.
- \`/usage\` (o \`/uso\`) — muestra u oculta la línea de tokens: ↑ entrada y ↓ salida acumuladas en la sesión, y qué parte del contexto del modelo usó la última llamada.
- \`/language\` — cambia el idioma de la interfaz y guarda la preferencia.
- \`/exit\` — termina la sesión.

## Teclado

- **Enter** envía el mensaje; **Shift+Enter** o **Ctrl+J** añaden una línea.
- Mientras Marea responde puedes preparar el siguiente mensaje; no se enviará hasta que termine.
- **Tab** y **Shift+Tab** recorren acciones; **Enter** o **Espacio** las activan.
- **PageUp** y **PageDown** recorren la conversación.
- **Ctrl+O** despliega o contrae el último output.
- Con el prompt vacío, **Ctrl+E** despliega o contrae todos los outputs del turno.
- **Escape** interrumpe el turno actual.
- La rueda o el trackpad recorren la conversación.
- Selecciona texto con el ratón para copiarlo automáticamente al soltar.
- Inicia Marea con \`--no-mouse\` si necesitas la selección nativa del terminal.
- **Ctrl+D** cierra Marea.
- En una autorización, **y** autoriza y **n** permite rechazar con un motivo.
`,
  "student.tui.hint.approval": "Y autorizar · N rechazar · Shift+Tab revisar",
  "student.tui.hint.questions": "Tab navegar · Enter continuar",
  "student.tui.hint.ready": "Ctrl+O último output · PgUp/PgDn conversación · /help",
  "student.tui.hint.turn": "Esc interrumpir",
  "student.tui.notice.clipboard": "Texto copiado al portapapeles",
  "student.tui.notice.quit-hint": "Pulsa Ctrl+D para salir.",
  "student.tui.notice.draft-kept": "Podrás enviarlo cuando Marea termine de responder.",
  "student.tui.notice.no-outputs": "Todavía no hay outputs",
  "student.tui.notice.no-retry": "No hay ningún turno interrumpido para reintentar",
  "student.tui.notice.no-turn-outputs": "Este turno todavía no tiene outputs",
  "student.tui.notice.language-changed": "Idioma de la interfaz: {{language}}",
  "student.tui.notice.language-save-failed":
    "El nuevo idioma de la interfaz está activo, pero no se ha podido guardar.",
  "student.tui.notice.outputs-compact": "Outputs compactos",
  "student.tui.notice.outputs-detailed": "Outputs detallados",
  "student.tui.notice.retrying": "↻ Reintentando el turno interrumpido…",
  "student.tui.notice.regenerated": "La respuesta se cortó; Marea la ha vuelto a generar.",
  "student.tui.question.cancelled": "Cancelado",
  "student.tui.question.next": "Siguiente",
  "student.tui.question.placeholder": "Número de opción o respuesta",
  "student.tui.question.previous": "Anterior",
  "student.tui.question.progress": "Pregunta {{index}} de {{total}}",
  "student.tui.question.required": "Esta pregunta es obligatoria.",
  "student.tui.question.send": "Enviar respuestas",
  "student.tui.question.sent": "Respuestas enviadas",
  "student.tui.question.title": "El agente necesita que decidas",
  "student.tui.status.detail": "{{seconds}}s",
  "student.tui.status.background": "{{count}} en segundo plano",
  "student.tui.status.finishing": "finalizando",
  "student.tui.status.preparing": "Preparando la sesión…",
  "student.tui.status.ready": "listo",
  "student.tui.status.responding": "respondiendo",
  "student.tui.status.retrying": "reintentando",
  "student.tui.status.reviewing": "revisando proyecto",
  "student.tui.status.starting": "preparando",
  "student.tui.status.loadingSkills": "cargando instrucciones",
  "student.tui.status.thinking": "pensando",
  "student.tui.status.unrecoverable": "error no recuperable",
  "student.tui.status.waiting-answer": "esperando respuesta",
  "student.tui.status.waiting-approval": "esperando autorización",
  "student.tui.tool.empty-output": "(sin output)",
  "student.tui.tool.lines-read": "{{count}} líneas leídas",
  "student.tui.tool.lines-read.one": "{{count}} línea leída",
  "student.tui.tool.lines-read.other": "{{count}} líneas leídas",
  "student.tui.tool.omitted-many": "… {{count}} líneas anteriores",
  "student.tui.tool.omitted-many.one": "… {{count}} línea anterior",
  "student.tui.tool.omitted-many.other": "… {{count}} líneas anteriores",
  "student.tui.tool.omitted-one": "… 1 línea anterior",
  "student.tui.tool.output": "output",
  "student.tui.tool.question": "pregunta",
  "student.tui.tool.see-content": "Ctrl+O para ver el contenido",
  "student.tui.tool.see-output": "Ctrl+O para ver el output completo",
  "student.tui.tool.subagent": "subagente",
  "student.tui.turn.driver-failed": "La interfaz no pudo completar el turno.",
  "student.tui.turn.interrupted": "Turno interrumpido.",
  "student.tui.turn.retry": "Reintentar / continuar",
  "student.tui.turn.retry-started": "Reintento iniciado",
  "skills.allowed-tools.forbidden":
    "Quita `allowed-tools`; los metadatos de una skill educativa no pueden conceder permisos de herramientas.",
  "skills.criteria.duplicate": "Da a cada criterio un `codigo` único dentro de la skill.",
  "skills.criteria.forbidden":
    "Quita `criterios`; las skills de evaluación definen el método de evaluación, no los criterios de aprendizaje.",
  "skills.frontmatter.invalid": "El frontmatter de {{location}} no es válido. {{action}}",
  "skills.frontmatter.missing":
    "Añade frontmatter YAML delimitado por `---` al principio de SKILL.md.",
  "skills.module.forbidden":
    "Quita `module`; las skills educativas de Marea no pueden ejecutar código.",
  "skills.name.invalid":
    "Usa un nombre portable de 1 a 64 caracteres con solo letras ASCII minúsculas, números y guiones simples.",
  "skills.name.mismatch":
    "Cambia el nombre de la carpeta a '{{name}}' o establece name como '{{directory}}'.",
} as const satisfies CompleteCatalog;

export const SPANISH_CATALOG = Object.freeze(spanishCatalog);
