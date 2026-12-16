import type { CompleteCatalog } from "../keys.js";

const englishCatalog = {
  "dashboard.validation.name":
    "Use 1–120 letters, numbers, spaces, periods, apostrophes or hyphens; start with a letter or number.",
  "dashboard.validation.login":
    "Use 3–64 lowercase letters, numbers, periods, underscores or hyphens; start with a letter or number.",
  "dashboard.validation.id":
    "Use 1–128 letters, numbers, periods, underscores, colons or hyphens; start with a letter or number.",
  "bootstrap.checking-connection": "Checking the connection to the teacher server…",
  "bootstrap.connection-failed":
    "Could not connect to the teacher server. Check your connection and try again.",
  "bootstrap.connection-failed-at":
    "Could not connect to the teacher server at {{origin}}. Check the address, your connection, and that the server is running.",
  "bootstrap.login-required": "Sign in to connect Marea to your teacher server.",
  "bootstrap.ready": "Marea is ready.",
  "bootstrap.resuming-session": "Resuming your session…",
  "bootstrap.starting-session": "Starting your session…",
  "errors.auth.invalid": "Authentication failed. Sign in again.",
  "errors.protocol.incompatible": "This client is not compatible with the teacher server.",
  "errors.request.invalid": "The request could not be understood.",
  "errors.run.unavailable": "The session is no longer available.",
  "errors.server.error": "The teacher server could not complete the request.",
  "student.auth.class": "Which class are you working in?",
  "student.auth.display-name-label": "Name shown to your teacher",
  "student.auth.external": "Sign in with {{provider}}",
  "student.auth.external-complete": "You can close this window and return to Marea.",
  "student.auth.external-failed":
    "Sign-in could not be completed. Close this window and try again from Marea.",
  "student.auth.external-open": "Open this address in your browser to continue: {{url}}",
  "student.auth.enroll": "Create my account with an invitation",
  "student.auth.invitation-label": "Invitation code",
  "student.auth.login": "Sign in",
  "student.auth.login-label": "Username",
  "student.auth.method": "How would you like to continue?",
  "student.auth.method-rejected":
    "Your saved session is no longer valid. How would you like to continue?",
  "student.auth.password-label": "Password",
  "student.auth.required": "This field is required.",
  "student.auth.invitation-invalid":
    "Invalid code. Type it exactly as your teacher gave it to you, for example ABCD-EFGH-JKMN.",
  "student.cli.help":
    'Usage: marea [--server <URL>] [--lang <locale>] [--no-mouse]\n       marea feedback\n       marea feedback --ack <notice-id>\n       marea logout\n       marea report ["what happened"]\n\nOpen Marea in the current project, read pending teacher feedback, mark one notice as read, sign out to choose again how to sign in, or prepare a problem report with all the logs. Use --lang automatic, es, en, or eu for this run.',
  "student.cli.logout-done":
    "Signed out. The next time you run marea you can choose how to sign in.",
  "student.cli.invalid-language":
    "Invalid language option {{option}}. Use automatic, es, en, or eu.",
  "student.cli.language-save-failed":
    "The interface language could not be saved. It is active for this session only.",
  "student.cli.connecting": "Connecting to {{server}}…",
  "student.cli.server-url-missing": "Marea does not have a teacher server address yet.",
  "student.cli.class-configuration-required":
    "Your teacher must save this class configuration in Settings → This class before you can start. Then run marea again; you do not need to reinstall or delete your session.",
  "student.cli.run-unavailable":
    "The server cannot open this session. Ask your teacher to check your access and that the class configuration has been saved, then run marea again.",
  "student.cli.enroll-code-invalid":
    "Invalid code. Check the invitation code with your teacher and run marea again.",
  "student.cli.enroll-code-exhausted":
    "This code does not accept more sign-ups. Ask your teacher to allow more or to give you a new code, then run marea again.",
  "student.cli.enroll-login-taken":
    "That username already exists, choose another one. Run marea again and create your account with a different username.",
  "student.cli.connection-timeout":
    "The server did not respond in time. Check that it is running and that you are on the classroom network, then run marea again.",
  "student.cli.response-invalid":
    "The server sent a response this client cannot read. Check the server address and share this code with your teacher.",
  "student.cli.terminal-required": "Run marea directly in an interactive terminal.",
  "student.cli.renderer-failed":
    "The terminal interface could not open. Try another terminal and share this code if it fails again.",
  "student.cli.local-state-invalid":
    "Marea cannot read this project’s saved data. Keep the data and share this code with your teacher so it can be recovered.",
  "student.cli.local-state-newer":
    "This project’s saved data was created by a newer version of Marea. Update Marea to continue; nothing has been deleted.",
  "student.cli.local-state-recovered":
    "Marea could not read some saved data on this computer, so it set that data aside without deleting anything. If you had a session open, it will be recovered from the server. You may need to sign in again.",
  "student.cli.failure-code": "Diagnostic code: {{code}}. Include it when reporting the problem.",
  "student.cli.unexpected-error": "Marea could not start. Try again.",
  "student.cli.report-hint":
    'If you do not know how to fix it, prepare a report with: marea report "what happened"',
  "student.report.usage":
    "Usage: marea report [\"what happened\"]\n       marea report --no-message\n       marea report --send <file>\n\nPrepare a problem report with all of Marea's logs, save it on this computer and send it to the teacher's server. --send sends a saved report again.",
  "student.report.message-hint":
    'You can explain what happened with: marea report "I could not start"',
  "student.report.message-question": "Do you want to write a message for the report now?",
  "student.report.message-write": "Yes, write a message",
  "student.report.message-skip": "No, send it without a message",
  "student.report.message-confirm":
    "Send the report without a message? Explaining what happened helps a lot to find the problem.",
  "student.report.message-confirm-yes": "Yes, send it without a message",
  "student.report.message-confirm-no": "No, write a message",
  "student.report.message-label": "What happened?",
  "student.report.message-required":
    'Write what happened in quotes: marea report "I could not start". To prepare the report without a message, use: marea report --no-message',
  "student.report.collecting": "Preparing the report with Marea's logs…",
  "student.report.saved": "Report saved in {{path}}",
  "student.report.saved-here-warning":
    "The report could not be saved in Marea's folder, so it is in the current folder. It contains your conversation: do not commit it to Git or share it publicly.",
  "student.report.failed": "The report could not be prepared. Try again or tell your teacher.",
  "student.report.sending": "Sending the report to the teacher's server…",
  "student.report.sent": "Report sent to your teacher with your session ({{reportId}}).",
  "student.report.sent-unidentified":
    "Report sent to your teacher without identifying you, because no session is signed in for this project ({{reportId}}).",
  "student.report.sent-trimmed":
    "To make it fit, the report sent leaves out the content of some files. The saved file is complete.",
  "student.report.not-sent-no-server": "The report was not sent because no server is configured.",
  "student.report.not-sent-unreachable":
    "The report was not sent because the teacher's server could not be reached.",
  "student.report.not-sent-unsupported":
    "The report was not sent because the teacher's server runs a version that does not accept reports yet.",
  "student.report.not-sent-rejected":
    "The report was not sent because the server rejected it (code {{status}}).",
  "student.report.not-sent-too-large":
    "The report is too large to send. Give your teacher the file {{path}}",
  "student.report.not-sent-rate-limited":
    "The teacher's server received too many reports in a row and did not accept this one. It may already have arrived; wait a few minutes before sending it again.",
  "student.report.not-sent-share-full":
    "The teacher's server already has many recent reports from you and does not accept more for now. Keep the file and try another day, or give it to your teacher.",
  "student.report.not-sent-too-slow":
    "The report was not sent because the connection was too slow.",
  "student.report.not-sent-busy":
    "The report was not sent because the teacher's server is busy or full right now.",
  "student.report.not-sent-conflict":
    "The server already has a different report with the same identifier, so it did not accept this one. Give the file to your teacher.",
  "student.report.resend-hint":
    "You can send it again later with: {{command}}. You can also give that file to your teacher.",
  "student.report.send-invalid": "{{path}} is not a Marea report that can be sent.",
  "student.feedback.ack-hint": "After reading it, mark it as read with: {{command}}",
  "student.feedback.acknowledged": "Feedback marked as read.",
  "student.feedback.empty": "No pending teacher feedback.",
  "student.feedback.failed":
    "Feedback could not be confirmed. Retry the same command; it is safe to repeat.",
  "student.feedback.heading": "Pending teacher feedback (up to 32 notices)",
  "student.feedback.login-required":
    "No saved student login for this server and project. Sign in with marea first.",
  "student.git.cancel": "Cancel",
  "student.git.cancelled": "Create the repository when you are ready, then start Marea again.",
  "student.git.confirm":
    "Marea needs a Git repository to record your changes and show them to your teacher. Create one in this folder?",
  "student.git.create": "Yes, create repository",
  "student.git.dubious-ownership":
    'Git does not trust the owner of this folder (common with USB drives, network shares or another account), so Marea leaves it alone and does not create a new repository. If you trust it, run git config --global --add safe.directory "{{path}}" and start Marea again.',
  "student.git.missing": "Marea needs Git to record your work. Install Git and start Marea again.",
  "student.git.not-root":
    "Marea must run from your project's root folder. You are in {{current}}, but the Git repository starts at {{root}}.",
  "student.git.not-root-home":
    "That repository covers your home folder; it was probably created by mistake.",
  "student.git.not-root-instruction": 'Run cd "{{root}}" and start marea again.',
  "student.git.not-root-exit": "Exit",
  "student.git.not-root-create": "Create a new repository in {{current}}",
  "student.approval.summary.write": "Write a project file",
  "student.approval.summary.edit_file": "Change a project file",
  "student.approval.summary.execute": "Run a command in the project",
  "student.approval.summary.delete": "Delete a project file",
  "student.version.mismatch":
    "The Marea version on this computer ({{client}}) is not the same as the teacher server version ({{server}}).",
  "student.version.recommendation":
    "The best fix is for the teacher to update the server, or for you to run marea update on this computer, so both versions match.",
  "student.version.question":
    "If you continue with different versions, something may fail or behave differently. Do you accept that risk?",
  "student.version.continue": "Yes, I accept the risk and continue",
  "student.version.exit": "No, exit",
  "student.resume.continue": "Continue",
  "student.resume.earlier": "You have a session open from {{date}} at {{time}} in “{{project}}”.",
  "student.resume.new": "Start a new one",
  "student.resume.today": "You have a session open from today at {{time}} in “{{project}}”.",
  "student.resume.yesterday":
    "You have a session open from yesterday at {{time}} in “{{project}}”.",
  "student.version.declined": "You did not accept the risk, so Marea has not started.",
  "student.version.terminal-required":
    "To accept the risk, open marea directly in an interactive terminal.",
  "student.conversation.approve": "Y approve",
  "student.conversation.input-placeholder": "Write a message",
  "student.conversation.marea-label": "Marea",
  "student.conversation.reject": "N reject",
  "student.conversation.retry": "Type /retry to retry",
  "student.conversation.status-cancelled": "Turn cancelled",
  "student.conversation.status-failed": "Turn failed",
  "student.conversation.student-label": "You",
  "student.conversation.title": "Marea · classroom",
  "student.tui.approval.approve": "Authorize",
  "student.tui.approval.approve-all": "Authorize all",
  "student.tui.approval.approved-all": "Authorized with the rest of this batch",
  "student.tui.approval.position": "Action {{position}} of {{total}}",
  "student.tui.approval.remaining": "Next:",
  "student.tui.approval.approved": "Authorized",
  "student.tui.approval.cancelled": "Cancelled",
  "student.tui.approval.collapse": "v collapse",
  "student.tui.approval.edit-after": "+ after",
  "student.tui.approval.edit-before": "- before",
  "student.tui.approval.edit-all": "every occurrence",
  "student.tui.approval.edit-one": "one occurrence",
  "student.tui.approval.background-note":
    "It will keep running in the background until it finishes, the tutor stops it or you leave Marea.",
  "student.tui.approval.execute-warning":
    "The command runs with your system permissions and may modify files outside the project.",
  "student.tui.approval.expand": "> show everything",
  "student.tui.approval.lines": "{{count}} line(s)",
  "student.tui.approval.lines.one": "{{count}} line",
  "student.tui.approval.lines.other": "{{count}} lines",
  "student.tui.approval.reason-placeholder": "Optional reason; Enter to confirm",
  "student.tui.approval.reject": "Reject",
  "student.tui.approval.rejected": "Rejected",
  "student.tui.approval.rejected-with-reason": "Rejected: {{reason}}",
  "student.tui.approval.title": "Authorize · {{name}}",
  "student.tui.banner.branch": "branch",
  "student.tui.banner.directory": "directory",
  "student.tui.banner.footer": "/help for the commands · /exit to finish",
  "student.tui.banner.model": "model",
  "student.tui.banner.repository": "repository",
  "student.tui.command.details-description": "switch between compact and detailed outputs",
  "student.tui.command.exit-description": "leave Marea",
  "student.tui.command.help-description": "show the commands and shortcuts",
  "student.tui.command.language-description": "change the interface language",
  "student.tui.command.retry-description": "resume the last interrupted turn",
  "student.tui.command.usage-description": "show or hide the tokens used in this session",
  "student.tui.composer.placeholder": "Write to Marea…",
  "student.tui.failure.recovery-pending": "A saved turn is waiting for explicit resumption.",
  "student.tui.failure.startup-failed": "The tutor could not prepare its introduction.",
  "student.tui.failure.startup-next":
    "Write your question to start with it, or use /retry to try again.",
  "student.tui.failure.startup-read-only":
    "During its introduction the tutor can only read the project, but it tried to change it.",
  "student.tui.failure.deadline-exceeded":
    "The configured time limit for this request was reached.",
  "student.tui.failure.budget-exhausted":
    "The session has insufficient budget for another request.",
  "student.tui.failure.concurrency-limited":
    "Another request is in progress. Wait for it to finish.",
  "student.tui.failure.provider-interrupted": "The provider interrupted the answer.",
  "student.tui.failure.resume-detail": "You can resume the turn from the last saved point.",
  "student.tui.failure.action-not-prepared":
    "Marea could not prepare that action. Ask for it again step by step.",
  "student.tui.failure.invalid-response":
    "The AI model's response could not be read. Type /retry to try again.",
  "student.tui.failure.model-failed": "The AI model's response failed.",
  "student.tui.failure.credit-exhausted":
    "The school's AI service has run out of credit; tell your teacher.",
  "student.tui.failure.request-rejected":
    "The AI service rejected this request. If it happens again, tell your teacher.",
  "student.tui.failure.model-unavailable":
    "The AI model chosen for the class is not available; tell your teacher.",
  "student.tui.failure.empty-response": "The model returned no answer. Type /retry to try again.",
  "student.tui.failure.context-exceeded":
    "The conversation does not fit in the model's context, even summarized. Try a shorter message; if it happens again, tell your teacher.",
  "student.tui.failure.materials-exceed-context":
    "The tutor cannot answer: the class materials do not fit in the chosen model's context. Tell your teacher so they can reduce them or choose a model with a larger context.",
  "student.tui.failure.log-location": "Failure log on this computer: {{path}}",
  "student.tui.failure.session-continued-elsewhere":
    "You have continued this session on another computer. To go on here, run marea again and choose to continue.",
  "student.tui.failure.session-ended-by-teacher":
    "Your teacher has ended this session. Run marea again to start a new one.",
  "student.tui.failure.session-expired":
    "This session expired after being inactive or reaching its time limit. Run marea again to start a new one.",
  "student.tui.help": `## Commands

- \`/help\` — shows this help.
- \`/retry\` — resumes the last interrupted turn without repeating your message.
- \`/details\` — switches between compact and full outputs.
- \`/usage\` (or \`/uso\`) — shows or hides the token line: ↑ input and ↓ output so far in this session, and how much of the model's context the latest call used.
- \`/language\` — cycles the interface language and saves the preference.
- \`/exit\` — ends the session.

## Keyboard

- **Enter** sends the message; **Shift+Enter** or **Ctrl+J** add a line.
- You can draft your next message while Marea answers; it is not sent until the turn ends.
- **Tab** and **Shift+Tab** move through the actions; **Enter** or **Space** activate them.
- **PageUp** and **PageDown** scroll the conversation.
- **Ctrl+O** expands or collapses the last output.
- With an empty prompt, **Ctrl+E** expands or collapses every output of the turn.
- **Escape** interrupts the current turn.
- The wheel or the trackpad scroll the conversation.
- Select text with the mouse to copy it automatically on release.
- Start Marea with \`--no-mouse\` if you need the terminal's own selection.
- **Ctrl+D** closes Marea.
- In an authorization, **y** authorizes and **n** lets you reject with a reason.
`,
  "student.tui.hint.approval": "Y authorize · N reject · Shift+Tab review",
  "student.tui.hint.questions": "Tab move · Enter continue",
  "student.tui.hint.ready": "Ctrl+O last output · PgUp/PgDn conversation · /help",
  "student.tui.hint.turn": "Esc interrupt",
  "student.tui.notice.clipboard": "Text copied to the clipboard",
  "student.tui.notice.quit-hint": "Press Ctrl+D to quit.",
  "student.tui.notice.draft-kept": "You can send it when Marea finishes responding.",
  "student.tui.notice.no-outputs": "There are no outputs yet",
  "student.tui.notice.no-retry": "There is no interrupted turn to retry",
  "student.tui.notice.no-turn-outputs": "This turn has no outputs yet",
  "student.tui.notice.language-changed": "Interface language: {{language}}",
  "student.tui.notice.language-save-failed":
    "The new interface language is active, but could not be saved.",
  "student.tui.notice.outputs-compact": "Compact outputs",
  "student.tui.notice.outputs-detailed": "Detailed outputs",
  "student.tui.notice.retrying": "↻ Retrying the interrupted turn…",
  "student.tui.notice.regenerated": "The answer was cut off; Marea generated it again.",
  "student.tui.question.cancelled": "Cancelled",
  "student.tui.question.next": "Next",
  "student.tui.question.placeholder": "Option number or answer",
  "student.tui.question.previous": "Previous",
  "student.tui.question.progress": "Question {{index}} of {{total}}",
  "student.tui.question.required": "This question is required.",
  "student.tui.question.send": "Send answers",
  "student.tui.question.sent": "Answers sent",
  "student.tui.question.title": "The agent needs you to decide",
  "student.tui.status.detail": "{{seconds}}s",
  "student.tui.status.background": "{{count}} in the background",
  "student.tui.status.finishing": "finishing",
  "student.tui.status.preparing": "Preparing the session…",
  "student.tui.status.ready": "ready",
  "student.tui.status.responding": "answering",
  "student.tui.status.retrying": "retrying",
  "student.tui.status.reviewing": "reviewing the project",
  "student.tui.status.starting": "preparing",
  "student.tui.status.loadingSkills": "loading teaching instructions",
  "student.tui.status.thinking": "thinking",
  "student.tui.status.unrecoverable": "unrecoverable error",
  "student.tui.status.waiting-answer": "waiting for your answer",
  "student.tui.status.waiting-approval": "waiting for authorization",
  "student.tui.tool.empty-output": "(no output)",
  "student.tui.tool.lines-read": "{{count}} lines read",
  "student.tui.tool.lines-read.one": "{{count}} line read",
  "student.tui.tool.lines-read.other": "{{count}} lines read",
  "student.tui.tool.omitted-many": "… {{count}} earlier lines",
  "student.tui.tool.omitted-many.one": "… {{count}} earlier line",
  "student.tui.tool.omitted-many.other": "… {{count}} earlier lines",
  "student.tui.tool.omitted-one": "… 1 earlier line",
  "student.tui.tool.output": "output",
  "student.tui.tool.question": "question",
  "student.tui.tool.see-content": "Ctrl+O to see the contents",
  "student.tui.tool.see-output": "Ctrl+O to see the whole output",
  "student.tui.tool.subagent": "subagent",
  "student.tui.turn.driver-failed": "The interface could not finish the turn.",
  "student.tui.turn.interrupted": "Turn interrupted.",
  "student.tui.turn.retry": "Retry / continue",
  "student.tui.turn.retry-started": "Retry started",
  "skills.allowed-tools.forbidden":
    "Remove `allowed-tools`; educational skill metadata cannot grant tool permissions.",
  "skills.criteria.duplicate": "Give each criterion a unique `codigo` within the skill.",
  "skills.criteria.forbidden":
    "Remove `criterios`; evaluation skills define evaluation method, not learning criteria.",
  "skills.frontmatter.invalid": "Invalid frontmatter in {{location}}. {{action}}",
  "skills.frontmatter.missing": "Add YAML frontmatter delimited by `---` at the start of SKILL.md.",
  "skills.module.forbidden": "Remove `module`; Marea educational skills cannot execute code.",
  "skills.name.invalid":
    "Use a 1-64 character portable name containing only ASCII lowercase letters, numbers, and single hyphens.",
  "skills.name.mismatch": "Rename the directory to '{{name}}' or set name to '{{directory}}'.",
} as const satisfies CompleteCatalog;

export const ENGLISH_CATALOG = Object.freeze(englishCatalog);
