import type { CompleteCatalog } from "../keys.js";
const basqueCatalog = {
  "dashboard.validation.name":
    "Erabili 1–120 letra, zenbaki, zuriune, puntu, apostrofo edo marratxo; hasi letra edo zenbaki batekin.",
  "dashboard.validation.login":
    "Erabili 3–64 letra xehe, zenbaki, puntu, azpimarra edo marratxo; hasi letra edo zenbaki batekin.",
  "dashboard.validation.id":
    "Erabili 1–128 letra, zenbaki, puntu, azpimarra, bi puntu edo marratxo; hasi letra edo zenbaki batekin.",
  "bootstrap.checking-connection": "Irakaslearen zerbitzariarekiko konexioa egiaztatzen…",
  "bootstrap.connection-failed":
    "Ezin izan da irakaslearen zerbitzariarekin konektatu. Egiaztatu konexioa eta saiatu berriro.",
  "bootstrap.connection-failed-at":
    "Ezin izan da konektatu {{origin}} helbideko irakaslearen zerbitzariarekin. Egiaztatu helbidea eta konexioa, eta zerbitzaria martxan dagoela.",
  "bootstrap.login-required": "Hasi saioa Marea irakaslearen zerbitzariarekin konektatzeko.",
  "bootstrap.ready": "Marea prest dago.",
  "bootstrap.resuming-session": "Zure saioarekin jarraitzen…",
  "bootstrap.starting-session": "Zure saioa hasten…",
  "errors.auth.invalid": "Autentifikazioak huts egin du. Hasi saioa berriro.",
  "errors.protocol.incompatible": "Bezero hau ez da bateragarria irakaslearen zerbitzariarekin.",
  "errors.request.invalid": "Ezin izan da eskaera ulertu.",
  "errors.run.unavailable": "Saioa ez dago erabilgarri.",
  "errors.server.error": "Irakaslearen zerbitzariak ezin izan du eskaera osatu.",
  "student.auth.class": "Zein ikasgelatan ari zara lanean?",
  "student.auth.display-name-label": "Irakasleak ikusiko duen izena",
  "student.auth.external": "Hasi saioa {{provider}} bidez",
  "student.auth.external-complete": "Leiho hau itxi eta Marea-ra itzul zaitezke.",
  "student.auth.external-failed":
    "Ezin izan da saioa hasi. Itxi leiho hau eta saiatu berriro Marea-tik.",
  "student.auth.external-open": "Ireki helbide hau nabigatzailean jarraitzeko: {{url}}",
  "student.auth.enroll": "Sortu nire kontua gonbidapen batekin",
  "student.auth.invitation-label": "Gonbidapen-kodea",
  "student.auth.login": "Hasi saioa",
  "student.auth.login-label": "Erabiltzailea",
  "student.auth.method": "Nola jarraitu nahi duzu?",
  "student.auth.method-rejected": "Gordetako saioa ez da baliozkoa. Nola jarraitu nahi duzu?",
  "student.auth.password-label": "Pasahitza",
  "student.auth.required": "Eremu hau beharrezkoa da.",
  "student.auth.invitation-invalid":
    "Kode baliogabea. Idatzi irakasleak eman dizun bezala, adibidez ABCD-EFGH-JKMN.",
  "student.cli.help":
    'Erabilera: marea [--server <URL>] [--lang <locale>] [--no-mouse]\n       marea feedback\n       marea feedback --ack <notice-id>\n       marea logout\n       marea report ["zer gertatu den"]\n\nIreki Marea uneko proiektuan, irakurri irakaslearen irakurri gabeko feedbacka, markatu ohar bat irakurritzat, itxi saioa nola hasi berriro aukeratzeko edo prestatu arazoaren txosten bat erregistro guztiekin. Erabili --lang automatic, es, en edo eu exekuzio honetarako.',
  "student.cli.logout-done":
    "Saioa itxita. Marea exekutatzen duzun hurrengoan saioa nola hasi aukeratu ahal izango duzu.",
  "student.cli.invalid-language":
    "{{option}} hizkuntza-aukera ez da baliozkoa. Erabili automatic, es, en edo eu.",
  "student.cli.language-save-failed":
    "Ezin izan da interfazearen hizkuntza gorde. Saio honetan bakarrik egongo da aktibo.",
  "student.cli.connecting": "{{server}} zerbitzarira konektatzen…",
  "student.cli.server-url-missing": "Mareak oraindik ez du irakaslearen zerbitzariaren helbiderik.",
  "student.cli.class-configuration-required":
    "Irakasleak klase honen konfigurazioa Ezarpenak → Klase hau atalean gorde behar du hasi ahal izateko. Ondoren, exekutatu marea berriro; ez duzu berriro instalatu edo saioa ezabatu behar.",
  "student.cli.run-unavailable":
    "Zerbitzariak ezin du saio hau ireki. Eskatu irakasleari zure sarbidea eta klasearen konfigurazioa gordeta dagoela egiaztatzeko; ondoren, exekutatu marea berriro.",
  "student.cli.enroll-code-invalid":
    "Kode baliogabea. Egiaztatu gonbidapen-kodea irakaslearekin eta exekutatu marea berriro.",
  "student.cli.enroll-code-exhausted":
    "Kode honek ez du alta gehiago onartzen. Eskatu irakasleari alta gehiago baimentzeko edo kode berri bat emateko; ondoren, exekutatu marea berriro.",
  "student.cli.enroll-login-taken":
    "Erabiltzaile hori badago jada, aukeratu beste bat. Exekutatu marea berriro eta sortu kontua beste erabiltzaile batekin.",
  "student.cli.connection-timeout":
    "Zerbitzariak ez du garaiz erantzun. Egiaztatu martxan dagoela eta ikasgelako sarean zaudela; exekutatu marea berriro.",
  "student.cli.response-invalid":
    "Zerbitzariak bezero honek irakurri ezin duen erantzuna bidali du. Egiaztatu zerbitzariaren helbidea eta eman kode hau irakasleari.",
  "student.cli.terminal-required": "Exekutatu marea zuzenean terminal interaktibo batean.",
  "student.cli.renderer-failed":
    "Ezin izan da terminaleko interfazea ireki. Probatu beste terminal batean eta eman kode hau berriro huts egiten badu.",
  "student.cli.local-state-invalid":
    "Mareak ezin ditu proiektu honen gordetako datuak irakurri. Gorde datuak eta eman kode hau irakasleari, berreskuratu ahal izateko.",
  "student.cli.local-state-newer":
    "Proiektu honen gordetako datuak Mareren bertsio berriago batek sortu ditu. Eguneratu Marea jarraitzeko; ez da ezer ezabatu.",
  "student.cli.local-state-recovered":
    "Mareak ezin izan ditu ordenagailu honetako datu gordetu batzuk irakurri; beraz, alde batera utzi ditu, ezer ezabatu gabe. Saio bat irekita bazenuen, zerbitzaritik berreskuratuko da. Agian berriro identifikatu beharko duzu.",
  "student.cli.failure-code": "Diagnostiko-kodea: {{code}}. Sartu arazoaren berri ematean.",
  "student.cli.unexpected-error": "Marea ezin izan da hasi. Saiatu berriro.",
  "student.cli.report-hint":
    'Nola konpondu ez badakizu, prestatu txosten bat honekin: marea report "zer gertatu den"',
  "student.report.usage":
    'Erabilera: marea report ["zer gertatu den"]\n       marea report --no-message\n       marea report --send <fitxategia>\n\nPrestatu arazoaren txosten bat Mareako erregistro guztiekin, gorde ordenagailu honetan eta bidali irakaslearen zerbitzarira. --send aukerak gordetako txosten bat berriro bidaltzen du.',
  "student.report.message-hint":
    'Zer gertatu den azal dezakezu honekin: marea report "ezin izan dut hasi"',
  "student.report.message-question": "Txostenerako mezu bat idatzi nahi duzu orain?",
  "student.report.message-write": "Bai, mezu bat idatzi",
  "student.report.message-skip": "Ez, bidali mezurik gabe",
  "student.report.message-confirm":
    "Txostena mezurik gabe bidali? Zer gertatu den azaltzeak asko laguntzen du arazoa aurkitzen.",
  "student.report.message-confirm-yes": "Bai, bidali mezurik gabe",
  "student.report.message-confirm-no": "Ez, mezu bat idatzi",
  "student.report.message-label": "Zer gertatu da?",
  "student.report.message-required":
    'Idatzi zer gertatu den komatxo artean: marea report "ezin izan dut hasi". Txostena mezurik gabe prestatzeko, erabili: marea report --no-message',
  "student.report.collecting": "Txostena prestatzen Mareako erregistroekin…",
  "student.report.saved": "Txostena hemen gorde da: {{path}}",
  "student.report.saved-here-warning":
    "Ezin izan da Mareako karpetan gorde, beraz txostena uneko karpetan dago. Zure elkarrizketa dauka: ez igo Gitera eta ez partekatu publikoki.",
  "student.report.failed": "Ezin izan da txostena prestatu. Saiatu berriro edo esan irakasleari.",
  "student.report.sending": "Txostena irakaslearen zerbitzarira bidaltzen…",
  "student.report.sent": "Txostena irakasleari bidali zaio zure saioarekin batera ({{reportId}}).",
  "student.report.sent-unidentified":
    "Txostena irakasleari bidali zaio zu identifikatu gabe, proiektu honetan ez dagoelako saiorik hasita ({{reportId}}).",
  "student.report.sent-trimmed":
    "Sartu zedin, bidalitako txostenak ez du fitxategi batzuen edukia. Gordetako fitxategia osorik dago.",
  "student.report.not-sent-no-server":
    "Txostena ez da bidali, ez dagoelako zerbitzaririk konfiguratuta.",
  "student.report.not-sent-unreachable":
    "Txostena ez da bidali, ezin izan delako irakaslearen zerbitzariarekin konektatu.",
  "student.report.not-sent-unsupported":
    "Txostena ez da bidali, irakaslearen zerbitzariaren bertsioak oraindik ez dituelako txostenak onartzen.",
  "student.report.not-sent-rejected":
    "Txostena ez da bidali, zerbitzariak baztertu duelako ({{status}} kodea).",
  "student.report.not-sent-too-large":
    "Txostena handiegia da bidaltzeko. Eman irakasleari fitxategi hau: {{path}}",
  "student.report.not-sent-rate-limited":
    "Irakaslearen zerbitzariak txosten gehiegi jaso ditu jarraian eta ez du hau onartu. Agian iritsi zaio jada; itxaron minutu batzuk berriro bidali aurretik.",
  "student.report.not-sent-share-full":
    "Irakaslearen zerbitzariak zure txosten berri asko ditu jada eta oraingoz ez du gehiago onartzen. Gorde fitxategia eta saiatu beste egun batean, edo eman irakasleari.",
  "student.report.not-sent-too-slow": "Txostena ez da bidali, konexioa motelegia izan delako.",
  "student.report.not-sent-busy":
    "Txostena ez da bidali, irakaslearen zerbitzaria lanpetuta edo beteta dagoelako une honetan.",
  "student.report.not-sent-conflict":
    "Zerbitzariak identifikatzaile bera duen beste txosten bat dauka jada, beraz ez du hau onartu. Eman fitxategia irakasleari.",
  "student.report.resend-hint":
    "Geroago berriro bidal dezakezu honekin: {{command}}. Fitxategi hori irakasleari ere eman diezaiokezu.",
  "student.report.send-invalid": "{{path}} ez da bidal daitekeen Marea txosten bat.",
  "student.feedback.ack-hint":
    "Irakurri ondoren, markatu irakurritzat komando honekin: {{command}}",
  "student.feedback.acknowledged": "Feedbacka irakurritzat markatu da.",
  "student.feedback.empty": "Ez dago irakaslearen feedbackik irakurtzeko zain.",
  "student.feedback.failed":
    "Ezin izan da feedbacka berretsi. Errepikatu komando bera; segurua da berriro saiatzea.",
  "student.feedback.heading": "Irakaslearen feedbacka irakurtzeko zain (gehienez 32 ohar)",
  "student.feedback.login-required":
    "Ez dago gordetako ikasle-saiorik zerbitzari eta proiektu honetarako. Hasi saioa lehenik marea aplikazioarekin.",
  "student.git.cancel": "Utzi",
  "student.git.cancelled": "Sortu biltegia prest zaudenean, eta hasi Marea berriro.",
  "student.git.confirm":
    "Mareak Git biltegi bat behar du zure aldaketak erregistratzeko eta irakasleari erakusteko. Sortu karpeta honetan?",
  "student.git.create": "Bai, sortu biltegia",
  "student.git.dubious-ownership":
    'Gitek ez dio konfiantzarik karpeta honen jabeari (USB memoriekin, sareko karpetekin edo beste kontu batekin gertatzen da), beraz Mareak ez du ukitzen eta ez du biltegi berririk sortzen. Fidagarria bada, exekutatu git config --global --add safe.directory "{{path}}" eta abiarazi Marea berriro.',
  "student.git.missing":
    "Mareak Git behar du zure lana erregistratzeko. Instalatu Git eta hasi Marea berriro.",
  "student.git.not-root":
    "Marea zure proiektuaren erro-karpetatik exekutatu behar da. {{current}} karpetan zaude, baina Git biltegia {{root}} karpetan hasten da.",
  "student.git.not-root-home":
    "Biltegi horrek zure karpeta pertsonala hartzen du; ziur asko nahi gabe sortu zen.",
  "student.git.not-root-instruction": 'Exekutatu cd "{{root}}" eta abiarazi marea berriro.',
  "student.git.not-root-exit": "Irten",
  "student.git.not-root-create": "Sortu biltegi berri bat {{current}} karpetan",
  "student.approval.summary.write": "Proiektuko fitxategi bat idatzi",
  "student.approval.summary.edit_file": "Proiektuko fitxategi bat aldatu",
  "student.approval.summary.execute": "Komando bat exekutatu proiektuan",
  "student.approval.summary.delete": "Proiektuko fitxategi bat ezabatu",
  "student.version.mismatch":
    "Ekipo honetako Marearen bertsioa ({{client}}) ez da irakasleen zerbitzariarena ({{server}}) bera.",
  "student.version.recommendation":
    "Onena da irakasleak zerbitzaria eguneratzea edo zuk ekipo honetan marea update exekutatzea, bi bertsioak berdinak izan daitezen.",
  "student.version.question":
    "Bertsio desberdinekin jarraitzen baduzu, zerbaitek huts egin dezake edo bestela jokatu dezake. Onartzen duzu arrisku hori?",
  "student.version.continue": "Bai, arriskua onartzen dut eta jarraitzen dut",
  "student.version.exit": "Ez, irten",
  "student.resume.continue": "Jarraitu",
  "student.resume.earlier": "Saio bat irekita duzu «{{project}}» proiektuan ({{date}}, {{time}}).",
  "student.resume.new": "Hasi berri bat",
  "student.resume.today": "Gaur {{time}} orduko saio bat irekita duzu «{{project}}» proiektuan.",
  "student.resume.yesterday":
    "Atzo {{time}} orduko saio bat irekita duzu «{{project}}» proiektuan.",
  "student.version.declined": "Ez duzu arriskua onartu, beraz Marea ez da abiarazi.",
  "student.version.terminal-required":
    "Arriskua onartzeko, ireki marea zuzenean terminal interaktibo batean.",
  "student.conversation.approve": "Y baimendu",
  "student.conversation.input-placeholder": "Idatzi mezu bat",
  "student.conversation.marea-label": "Marea",
  "student.conversation.reject": "N baztertu",
  "student.conversation.retry": "Idatzi /retry berriro saiatzeko",
  "student.conversation.status-cancelled": "Txanda bertan behera utzita",
  "student.conversation.status-failed": "Txandak huts egin du",
  "student.conversation.student-label": "Zu",
  "student.conversation.title": "Marea · ikasgela",
  "student.tui.approval.approve": "Baimendu",
  "student.tui.approval.approve-all": "Baimendu guztiak",
  "student.tui.approval.approved-all": "Sorta honetako gainerakoekin batera baimenduta",
  "student.tui.approval.position": "{{position}}. ekintza, guztira {{total}}",
  "student.tui.approval.remaining": "Ondoren:",
  "student.tui.approval.approved": "Baimenduta",
  "student.tui.approval.cancelled": "Bertan behera utzita",
  "student.tui.approval.collapse": "v tolestu",
  "student.tui.approval.edit-after": "+ ondoren",
  "student.tui.approval.edit-before": "- aurretik",
  "student.tui.approval.edit-all": "agerraldi guztiak",
  "student.tui.approval.edit-one": "agerraldi bat",
  "student.tui.approval.background-note":
    "Atzeko planoan jarraituko du amaitu arte, tutoreak gelditu arte edo Mareatik irten arte.",
  "student.tui.approval.execute-warning":
    "Komandoa zure sistemako baimenekin exekutatuko da eta proiektutik kanpoko fitxategiak alda ditzake.",
  "student.tui.approval.expand": "> erakutsi dena",
  "student.tui.approval.lines": "{{count}} lerro",
  "student.tui.approval.lines.one": "{{count}} lerro",
  "student.tui.approval.lines.other": "{{count}} lerro",
  "student.tui.approval.reason-placeholder": "Aukerako arrazoia; Enter berresteko",
  "student.tui.approval.reject": "Baztertu",
  "student.tui.approval.rejected": "Baztertuta",
  "student.tui.approval.rejected-with-reason": "Baztertuta: {{reason}}",
  "student.tui.approval.title": "Baimendu · {{name}}",
  "student.tui.banner.branch": "adarra",
  "student.tui.banner.directory": "direktorioa",
  "student.tui.banner.footer": "/help komandoetarako · /exit amaitzeko",
  "student.tui.banner.model": "modeloa",
  "student.tui.banner.repository": "biltegia",
  "student.tui.command.details-description": "irteera trinkoen eta zehatzen artean aldatu",
  "student.tui.command.exit-description": "irten Mareatik",
  "student.tui.command.help-description": "erakutsi komandoak eta lasterbideak",
  "student.tui.command.language-description": "aldatu interfazearen hizkuntza",
  "student.tui.command.retry-description": "berrekin azken txanda etenari",
  "student.tui.command.usage-description": "erakutsi edo ezkutatu saio honetan erabilitako tokenak",
  "student.tui.composer.placeholder": "Idatzi Mareari…",
  "student.tui.failure.recovery-pending":
    "Gordetako txanda bat dago. Berariaz aukeratu behar duzu harekin jarraitzea.",
  "student.tui.failure.startup-failed": "Tutoreak ezin izan du bere hasierako aurkezpena prestatu.",
  "student.tui.failure.startup-next":
    "Idatzi zure galdera harekin hasteko, edo erabili /retry berriro saiatzeko.",
  "student.tui.failure.startup-read-only":
    "Hasierako aurkezpenean tutoreak proiektua irakurri besterik ezin du egin, baina aldatzen saiatu da.",
  "student.tui.failure.deadline-exceeded":
    "Eskaera honetarako ezarritako denbora-muga gainditu da.",
  "student.tui.failure.budget-exhausted": "Saioak ez du nahikoa aurrekontu beste eskaera baterako.",
  "student.tui.failure.concurrency-limited": "Beste eskaera bat martxan dago. Itxaron amaitu arte.",
  "student.tui.failure.provider-interrupted": "Hornitzaileak erantzuna eten du.",
  "student.tui.failure.resume-detail": "Txandari gordetako azken puntutik berrekin diezaiokezu.",
  "student.tui.failure.action-not-prepared":
    "Mareak ezin izan du ekintza hori prestatu. Eskatu berriro urratsez urrats.",
  "student.tui.failure.invalid-response":
    "Ezin izan da IA ereduaren erantzuna irakurri. Idatzi /retry berriro saiatzeko.",
  "student.tui.failure.model-failed": "IA ereduaren erantzunak huts egin du.",
  "student.tui.failure.credit-exhausted":
    "Ikastetxeko IA zerbitzuak kreditua agortu du; jakinarazi irakasleei.",
  "student.tui.failure.request-rejected":
    "IA zerbitzuak eskaera hau baztertu du. Berriro gertatzen bada, jakinarazi irakasleei.",
  "student.tui.failure.model-unavailable":
    "Klaserako aukeratutako IA eredua ez dago erabilgarri; jakinarazi irakasleei.",
  "student.tui.failure.empty-response":
    "Ereduak ez du erantzunik eman. Idatzi /retry berriro saiatzeko.",
  "student.tui.failure.context-exceeded":
    "Elkarrizketa ez da sartzen ereduaren testuinguruan, laburtuta ere. Saiatu mezu laburrago batekin; berriro gertatzen bada, esan irakasleari.",
  "student.tui.failure.materials-exceed-context":
    "Tutoreak ezin du erantzun: ikasgelako materialak ez dira sartzen aukeratutako ereduaren testuinguruan. Esan irakasleari, materialak murriztu edo testuinguru handiagoko eredu bat aukera dezan.",
  "student.tui.failure.log-location": "Ordenagailu honetako hutsegiteen erregistroa: {{path}}",
  "student.tui.failure.session-continued-elsewhere":
    "Saio honekin beste ordenagailu batean jarraitu duzu. Hemen jarraitzeko, exekutatu marea berriro eta aukeratu saioarekin jarraitzea.",
  "student.tui.failure.session-ended-by-teacher":
    "Zure irakasleak saio hau amaitu du. Exekutatu marea berriro saio berri bat hasteko.",
  "student.tui.failure.session-expired":
    "Saio hau iraungi da, inaktibo egon delako edo denbora-muga gainditu duelako. Exekutatu marea berriro saio berri bat hasteko.",
  "student.tui.help": `## Komandoak

- \`/help\` — erakutsi laguntza hau.
- \`/retry\` — berrekin azken txanda etenari zure mezua errepikatu gabe.
- \`/details\` — aldatu irteera trinkoen eta osoen artean.
- \`/usage\` (edo \`/uso\`) — erakutsi edo ezkutatu token-lerroa: saioan orain arteko ↑ sarrera eta ↓ irteera, eta azken deiak ereduaren testuinguruaren zenbat erabili duen.
- \`/language\` — aldatu interfazearen hizkuntza eta gorde hobespena.
- \`/exit\` — amaitu saioa.

## Teklatua

- **Enter** teklak mezua bidaltzen du; **Shift+Enter** edo **Ctrl+J** teklek lerro bat gehitzen dute.
- Marea erantzuten ari den bitartean hurrengo mezua zirriborratu dezakezu; txanda amaitu arte ez da bidaliko.
- **Tab** eta **Shift+Tab** teklekin ekintzen artean mugi zaitezke; **Enter** edo **Space** teklekin aktiba ditzakezu.
- **PageUp** eta **PageDown** teklekin elkarrizketan gora eta behera mugi zaitezke.
- **Ctrl+O** teklak azken irteera zabaltzen edo tolesten du.
- Sarrera-eremua hutsik dagoenean, **Ctrl+E** teklak txandako irteera guztiak zabaltzen edo tolesten ditu.
- **Escape** teklak uneko txanda eteten du.
- Gurpilarekin edo trackpadarekin elkarrizketan gora eta behera mugi zaitezke.
- Hautatu testua saguarekin; sagua askatzean automatikoki kopiatuko da.
- Hasi Marea \`--no-mouse\` aukerarekin terminalaren hautaketa erabili behar baduzu.
- **Ctrl+D** teklak Marea ixten du.
- Baimen-eskaeran, **y** teklak baimentzen du eta **n** teklak arrazoi batekin baztertzeko aukera ematen du.
`,
  "student.tui.hint.approval": "Y baimentzeko · N baztertzeko · Shift+Tab berrikusteko",
  "student.tui.hint.questions": "Tab mugitzeko · Enter jarraitzeko",
  "student.tui.hint.ready": "Ctrl+O azken irteera · PgUp/PgDn elkarrizketa · /help",
  "student.tui.hint.turn": "Esc eteteko",
  "student.tui.notice.clipboard": "Testua arbelean kopiatu da",
  "student.tui.notice.quit-hint": "Sakatu Ctrl+D irteteko.",
  "student.tui.notice.draft-kept": "Marea erantzuten amaitzean bidali ahal izango duzu.",
  "student.tui.notice.no-outputs": "Oraindik ez dago irteerarik",
  "student.tui.notice.no-retry": "Ez dago berriro saiatzeko txanda etenik",
  "student.tui.notice.no-turn-outputs": "Txanda honek oraindik ez du irteerarik",
  "student.tui.notice.language-changed": "Interfazearen hizkuntza: {{language}}",
  "student.tui.notice.language-save-failed":
    "Interfazearen hizkuntza berria aktibo dago, baina ezin izan da gorde.",
  "student.tui.notice.outputs-compact": "Irteera trinkoak",
  "student.tui.notice.outputs-detailed": "Irteera zehatzak",
  "student.tui.notice.retrying": "↻ Eten den txandarekin berriro saiatzen…",
  "student.tui.notice.regenerated": "Erantzuna eten egin da; Mareak berriro sortu du.",
  "student.tui.question.cancelled": "Bertan behera utzita",
  "student.tui.question.next": "Hurrengoa",
  "student.tui.question.placeholder": "Aukera-zenbakia edo erantzuna",
  "student.tui.question.previous": "Aurrekoa",
  "student.tui.question.progress": "{{total}} galderatik {{index}}.a",
  "student.tui.question.required": "Galdera hau beharrezkoa da.",
  "student.tui.question.send": "Bidali erantzunak",
  "student.tui.question.sent": "Erantzunak bidalita",
  "student.tui.question.title": "Agenteak zuk erabakitzea behar du",
  "student.tui.status.detail": "{{seconds}} s",
  "student.tui.status.background": "{{count}} atzeko planoan",
  "student.tui.status.finishing": "amaitzen",
  "student.tui.status.preparing": "Saioa prestatzen…",
  "student.tui.status.ready": "prest",
  "student.tui.status.responding": "erantzuten",
  "student.tui.status.retrying": "berriro saiatzen",
  "student.tui.status.reviewing": "proiektua berrikusten",
  "student.tui.status.starting": "prestatzen",
  "student.tui.status.loadingSkills": "irakaskuntza-jarraibideak kargatzen",
  "student.tui.status.thinking": "pentsatzen",
  "student.tui.status.unrecoverable": "berreskuraezina den errorea",
  "student.tui.status.waiting-answer": "zure erantzunaren zain",
  "student.tui.status.waiting-approval": "baimenaren zain",
  "student.tui.tool.empty-output": "(irteerarik ez)",
  "student.tui.tool.lines-read": "{{count}} lerro irakurrita",
  "student.tui.tool.lines-read.one": "{{count}} lerro irakurrita",
  "student.tui.tool.lines-read.other": "{{count}} lerro irakurrita",
  "student.tui.tool.omitted-many": "… aurreko {{count}} lerro",
  "student.tui.tool.omitted-many.one": "… aurreko {{count}} lerro",
  "student.tui.tool.omitted-many.other": "… aurreko {{count}} lerro",
  "student.tui.tool.omitted-one": "… aurreko lerro 1",
  "student.tui.tool.output": "irteera",
  "student.tui.tool.question": "galdera",
  "student.tui.tool.see-content": "Ctrl+O edukia ikusteko",
  "student.tui.tool.see-output": "Ctrl+O irteera osoa ikusteko",
  "student.tui.tool.subagent": "azpiagentea",
  "student.tui.turn.driver-failed": "Interfazeak ezin izan du txanda osatu.",
  "student.tui.turn.interrupted": "Txanda etenda.",
  "student.tui.turn.retry": "Berriro saiatu / jarraitu",
  "student.tui.turn.retry-started": "Berriro saiatzen hasi da",
  "skills.allowed-tools.forbidden":
    "Kendu `allowed-tools`; hezkuntza-skill baten metadatuek ezin dute tresnen baimenik eman.",
  "skills.criteria.duplicate": "Eman `codigo` bakarra irizpide bakoitzari skillaren barruan.",
  "skills.criteria.forbidden":
    "Kendu `criterios`; ebaluazio-skillek ebaluazio-metodoa definitzen dute, ez ikaskuntza-irizpideak.",
  "skills.frontmatter.invalid": "{{location}}-ko frontmatter-a ez da baliozkoa. {{action}}",
  "skills.frontmatter.missing":
    "Gehitu `---` bidez mugatutako YAML frontmatter-a SKILL.md-ren hasieran.",
  "skills.module.forbidden":
    "Kendu `module`; Marearen hezkuntza-skill-ek ezin dute koderik exekutatu.",
  "skills.name.invalid":
    "Erabili 1 eta 64 karaktere arteko izen eramangarria, ASCII letra xeheak, zenbakiak eta marratxo bakunak soilik erabiliz.",
  "skills.name.mismatch":
    "Aldatu direktorioaren izena '{{name}}' izatera edo ezarri name '{{directory}}' gisa.",
} as const satisfies CompleteCatalog;
export const BASQUE_CATALOG = Object.freeze(basqueCatalog);
