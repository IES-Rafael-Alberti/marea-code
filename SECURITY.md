# Security policy

## Supported versions

Only the current development line (`main`) is supported until a release
policy is published. Older snapshots may not receive security fixes.

The `preview` channel is for supervised classroom pilots. Update the server first;
managed student installations follow the server's exact preview version. A preview
is not a stable-release or production-readiness claim.

## Dependency updates

Preview 39 updates every first-party Zod pin and all resolved copies to `4.6.7`
for [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
The patched parser checks existing collection upper bounds before validating
elements. The protocol regression rejects oversized, malformed skill assignments
with one size error in both compiled and interpreted parsing, while preserving
valid assignments. Existing HTTP, WebSocket and response byte limits still apply;
this update does not impose a new global limit on unconstrained collections.

The pinned Bun patch `patches/zod@4.6.7.patch` preserves protocol 0.1 string
length semantics: minimum, maximum and exact text lengths count UTF-16 code units.
Upstream changed those checks to Unicode code points, which could reject existing
passwords and allow event content unreadable by older clients. The compatibility
patch covers interpreted and compiled checks in both ESM and CommonJS, plus their
TypeScript sources. It does not change the upstream collection-size security fix.
`bun run release:audit` verifies both behaviors and fails if this patch is absent.
Remove it only with an explicit protocol and credential migration, or an upstream
compatibility setting that preserves the existing contract.

Both server Hono dependencies resolve to `4.13.11` for
[GHSA-5r4p-p66f-jhc7](https://github.com/advisories/GHSA-5r4p-p66f-jhc7).
Marea serves dashboard assets through its own exact asset lookup rather than
Hono's affected `serveStatic` middleware. Encoded asset paths remain rejected,
and the existing GET, HEAD, cache and request-policy tests cover normal behavior.

These upgrades do not add advisory exclusions. `bun run release:audit` continues
to block other high or critical dependency advisories.

## Temporary dependency mitigation

`braces@3.0.3` remains listed under
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), with no
upstream patched version as of 2026-10-05. The committed Bun patch bounds parser
stack depth before the recursive AST walkers are reached. It covers string inputs
through parse, compile, expand and stringify, including parentheses; it is not a
general guarantee for caller-constructed AST objects. Marea does not pass externally
provided AST objects to these APIs.

`bun run release:audit` first verifies the installed patch and regression cases,
then excludes only that advisory from the high-severity audit. An unpatched install
fails before the exclusion is used. All other high/critical advisories remain
blocking. Plain `bun audit` intentionally continues to report the upstream advisory.
Remove the patch and exclusion together once upstream provides a reviewed fix.
The separate `brace-expansion` advisories are addressed by upgrading to 5.0.12.

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability. Use GitHub's
private vulnerability reporting or a private security advisory for this
repository when that feature is enabled. If it is unavailable, contact the
repository maintainers through a private channel listed in the repository
profile and ask them to enable private reporting.

Include the affected commit or version, impact, reproduction steps, and any
safe mitigation. Do not include credentials, real student information,
private school configuration, or other sensitive data in a report.

Maintainers will acknowledge the report privately, verify the impact, and
coordinate remediation and disclosure timing with the reporter. Do not publish
details until that coordination is complete.

## Security baseline

Changes must preserve Marea's trust boundaries: server credentials, real model
identifiers, student data, and private teaching or evaluation instructions must
not leak to clients, logs, fixtures, or pull-request output.
GitHub Actions run dependency review for high-or-higher introduced advisories,
`bun audit` at the high threshold, and CodeQL for JavaScript/TypeScript.
Repository administrators must enable the dependency graph, Dependabot alerts,
secret scanning, and private vulnerability reporting in repository settings
where available.

Bearer sessions have a 30-minute idle timeout and an absolute lifetime of 8 hours
from sign-in. Authenticated teacher dashboard activity, including live connection
checks, slides teacher sessions. Authenticated presence heartbeats and successful
lease renewals for a student's own active run count as activity using the server
clock. Lease renewal slides the session that renewed; a presence heartbeat, which
carries the run lease, slides the run owner's newest live sign-in session for that
class, so a student who keeps working is not signed out. Older sessions of the same
student, for example on another computer, are left to lapse. Closing the terminal stops
heartbeats and renewal, so the session lapses after 30 minutes. Teacher revocation,
account deactivation, closed runs, and expired sessions are never extended or revived.

## Ending student sessions

A student's tutor conversation is a run, and the server closes a run that nobody is
connected to so its automatic evaluation can start. A background step, run once at
startup and every evaluation tick, closes an active run with reason `session-expired`
when it has had no presence, lease renewal or event for 4 hours and holds no
unexpired lease, or when it is older than the 8-hour sign-in cap and its student has no
live sign-in session or lease. Conditions are rechecked inside the closing transaction,
so a student who reconnects is never closed.

A run belongs to the last computer its student opened it with. The client names its computer
with a random identifier kept in the project's local state (`device.json`), which holds no
personal data, and the server stores the identifier with the run until retention removes it.
A computer takes a run over only when the student starts Marea there. From then on the server
refuses the other computer's deliveries, renewals and closures with `run.unavailable` and the
optional header `x-marea-run-continued-elsewhere`, and the run stays open. Clients that do not
send the identifier keep the earlier behaviour. To rebuild the session, a student can read the
recorded activity of their own runs, except teaching skill contents and technical diagnostics.

Teachers of a class can end one session (`teacher-ended`) or the listed sessions of a
class (`class-ended`) from the dashboard. Both endpoints use the teacher cookie, require
an allowed Origin, check the teacher's active class membership, are idempotent, and
record the closing teacher in `marea_runs.closed_by` (schema 15). Only the runs named in
a class request are closed. Closing never bypasses a class's `automaticEvaluation`
setting: an evaluation is queued only when the class enabled it, exactly as after a
student exit. A refused run answers `run.unavailable` with the optional header
`x-marea-run-closed-reason`, which older clients ignore; the student application then
explains that the session ended and starts a new run the next time `marea` runs.

## Problem reports

A problem report (`marea report`) is meant to contain everything needed to debug a failure:
the full conversation and state files, local logs, environment, user and host details and a
server probe. The client removes Marea's own tokens and key-looking values (`sk-…`,
`Bearer …`, variables named `*KEY`, `*TOKEN`, `*SECRET` or `*PASSWORD`) before it saves or
sends the report; the server does not inspect or redact it again. Treat a report as being as
sensitive as the student's conversation plus their computer's environment.

The teacher server accepts reports without a valid session so that a student who cannot
sign in can still send one. Such reports are marked unidentified and cost less: at most
4 MiB compressed and 16 MiB decompressed, three uploads at a time and one per remote
address, 30 uploads per remote address and hour, and 16 MiB and 200 reports in total, which
a signed-in student's report may reclaim. An unidentified body is refused unread when an
estimate from its declared length (or a minimal report, when none is declared) shows it
could not be stored; this is an estimate, and a body may still be refused once read.
Signed-in students have their own two upload slots, one each, 16 MiB / 32 MiB per report,
60 uploads a day and 20 MiB and 40 stored reports each. Every upload that passes the
sender's count is charged at once, whatever its outcome, retries and uploads refused unread
included. These counts are kept in
memory, for at most 10,000 senders of each kind, and a restart resets them. An upload that
sends nothing for 15 seconds is abandoned, as is one still arriving after 5 minutes
(1 minute without a session, enough for 4 MiB at about 0.55 Mbit/s). All reports together are limited to 64 MiB and 1000 reports,
and no report is accepted once the database's pages in use would pass 192 MiB, so backups
stay below their 256 MiB limit.

Reports received since the start of the previous server-local day are never deleted to make
room for the same sender: a student's new report replaces only that student's older reports,
and an unidentified report only older unidentified ones. A signed-in student's report may
still replace any unidentified report. This leaves one residual lock-out: anonymous senders
can fill the unidentified share with reports that stay protected, and session-less students
are then refused until those reports leave the protection window, which takes up to about
48 hours (the rest of the current local day and all of the next). Signed-in students are not
affected. A second residual risk is slow senders: an upload that sends a byte at least every
15 seconds holds an unidentified slot for up to a minute, so a few addresses trickling bodies
can keep all three unidentified slots busy. Each address may start only 30 uploads an hour,
so it can hold a slot for at most half of each hour, and signed-in students keep their own
slots. Refusals are logged to standard error, at most one line per reason and kind of
sender and minute, and every upload that deleted reports logs their ids; no line
carries report content.

The recorded address comes from the listener, never from a header, so a client cannot
choose it. Behind the documented reverse proxy, or a school NAT, every sender shares one
address and therefore one hourly count and one unidentified upload at a time; the anonymous
byte and report share, not the address, is the protection that holds there.

Reports are stored compressed in the application database, so they follow its file
protection, backups and restores. They are deleted 30 days after reception. Session
retention deletes, with each deleted session, the reports sent during it and the reports its
student sent without an active session after it opened and before the student's next
remaining session opened; the deletion preview counts exactly those reports. Deleting a
student account deletes every report attached to it. Unidentified reports stay until their
30 days end or another report needs their room.

### The teacher's daily bundle

`marea-teacher report` and the dashboard's **Health → Problem reports** build a zip for
Marea's developers. It is only ever saved locally (mode `0600`, never overwriting a file) or
downloaded by the browser; nothing uploads it. It holds the day's server log, student
reports, diagnostics and the conversations of sessions with an incident, so it is as
sensitive as those conversations. Every member of the zip, the teacher's message and the
README included, goes through the same redaction, which removes:

- credentials of the configuration's `connections`, `identityConnections`, `observability`
  and `telemetry` sections (every text value inside them);
- the value of any JSON field whose name says it holds a secret, judged by its last word:
  `key`, `token`, `secret`, `password`, `passwd`, `pwd`, `credential(s)`, `auth`,
  `authorization`, `cookie`, `session` or `apiKey` (so `OPENAI_KEY`, `MAREA_TOKEN`,
  `db_password`, `idempotencyKey` and `sessionCookie` are removed, while `MONKEY`,
  `inputTokens`, `tokenCount` and `sessionId` are kept). Texts and numbers become
  `[REDACTED]`; booleans and `null`, which only say whether something is set, are kept;
- in every text, `Authorization:` and `Cookie:` header values, any credential word of 8
  characters or more after `Bearer` or `Basic` (so "bearer of" or "basic idea" stay), `sk-…`
  keys, and the value assigned to such a name in any of the forms `NAME=value`,
  `NAME="value"`, `name: value`, `"name":"value"` or `\"name\":\"value\"`, also after `--`,
  `-`, `.` or `?.` (`--password=x`, `user?.password: x`) and with any amount of spaces or tabs
  around `=` or `:` or after `Bearer`. A quoted value goes up to its closing quote or the end of
  the line; a bare one, brackets included (`password=(secret)`, `password=<abc>`), up to
  whitespace, a quote, `,`, `;` or `&`, leaving out a closing `)`, `]` or `}` it never opened
  and the spaces before it (`{ token: abc }` becomes `{ token: [REDACTED] }`). A header value that is exactly a scheme and an
  already removed credential keeps its scheme (`Authorization: Bearer [REDACTED]`); any other
  value of a secret-named field is removed whole.

Every expression of this redaction runs in linear time, so a hostile multi-megabyte line cannot
stall the server or the bundle. JSON files of the installation are serialized once from their
values, already redacted, so they stay valid JSON.

Student reports are parsed and redacted field by field, so they stay valid JSON; one that is
not JSON gets the text redaction. The server log files apply the same redaction as they are
written, and the bundle applies it again to what an older server wrote. Credential files
(`credential.json`, provider keys) and run tokens are never read. The dashboard's request
bodies are capped at 99,328 bytes, enough for the longest teacher message (16,384 characters)
however JSON escapes it. The list of reports shows only the first 280 characters of each
student's message (the full message is in the report's own download), which bounds the largest
list response at about 8.6 MiB. Because one bundle covers every class, the dashboard offers it, and
the list of reports, only to server administrators; other teachers get `403`.

## Private state file protection

Student state, credentials and input history are stored outside the project
workspace in a per-account private directory (`~/.marea` by default, or the
managed installation's student state folder).

On macOS and Linux the student client creates that directory with mode `0700`
and its files with `0600`, and checks the owner and mode before reading.

On Windows the student client **does not write ACLs** on its state. It relies on
the protection of the Windows user profile, like any other application: files
and folders under `%USERPROFILE%` inherit the profile's default permissions
(the user, `SYSTEM` and `Administrators`). A folder Windows refuses to
re-protect (`Set-Acl` failures, antivirus locks) therefore never locks a student
out, and `marea logout` always deletes the stored credential. At startup the
client only **checks**, read-only, whether broad principals (`Everyone`,
`Users`, `Authenticated Users` or another non-administrator account) may read
its state folder. If they may, or if the check itself fails, it appends a
`state-permissions` record to the private local failure log
(`turn-failures.jsonl`) with the principal categories or the numeric Windows
HRESULT, never a path or an account name, and continues. Permissions never
block startup, logout or any command. A school that needs stronger isolation
than the profile gives should protect the profile itself (or set
`MAREA_STATE_HOME` to a folder it protects).

The teacher server and the installers keep the strict PowerShell ACL boundary
(`packages/private-filesystem`, `securePrivatePath`/`inspectPrivatePath`) on
every operating system: on Windows it rejects network and other unsupported
volumes, reparse points, foreign owners and foreign access-control entries,
then grants access only to the current user, `SYSTEM` and `Administrators`.
Its failures surface as a typed `PrivateFilesystemError` whose `diagnosticCode`
is `private-fs.<reason>` from a fixed allowlist (for example
`private-fs.timeout`, `private-fs.reparse-point`, `private-fs.set-acl-failed`).
Diagnostic codes never carry paths, tokens or user content. Only transient
failures (spawn failure, timeout, or an antivirus sharing violation during
`Set-Acl`) are retried once; owner, ACE, volume and reparse-point failures are
rejected immediately.

## Problem report contents

`marea report` collects everything Marea keeps on the student's computer so that a problem can
be debugged without screenshots: the session and conversation files, the outbox, every log in
the student state folder (`turn-failures.jsonl`, `client-log.jsonl`, `server-problems.jsonl`),
the installation's settings, activation, manifests and launchers, the environment, the user
and host names, and the server's capabilities answer. Log files over 4 MiB keep their newest
part: the last 4 MiB, plus up to 64 KiB read before it so that the first lines are redacted in
context, from the first whole line of that lead-in (or from the 4 MiB boundary when it holds no
line break). File content stops at 24 MiB as written in JSON: the state root's own files first,
then the current project's state folder, then other projects. Earlier reports are never
included. Redaction works on the raw text and only replaces values, so every file keeps its
structure.

Precision comes first, and the report separates what it guarantees from what it tries:

- **Guaranteed:** Marea's own tokens and the values of environment variables with credential
  names, when they are at least 16 characters long, are removed everywhere they appear, file
  names and keys included (keys that become the same are numbered, `[redacted] (2)`), as
  written, escaped inside a JSON string or decoded from one. Shorter values cannot be told apart
  from ordinary text, so they are not guaranteed to go (Marea's tokens are far longer). A
  credential variable named for a place (its last part is `FILE`, `PATH`, `DIR`, `DIRECTORY`,
  `HOME` or `CREDENTIALS`, as in `GOOGLE_APPLICATION_CREDENTIALS` or `PASSWORD_STORE_DIR`) that
  holds an absolute path without spaces (`/…`, `C:\…`, `\\server\…`) to something that exists
  on this computer says where a credential is rather than holding one (on Windows, a network
  path, `\\server…` or `//server…`, is taken as one without asking the network, which could
  stall the report): its value is still hidden in the environment section, but it is not removed
  elsewhere, where it would blank every path under it. Any other value is learned, even one
  that starts with `/`, as base64 may. Known secrets are learned only from the environment and
  from JSON string fields with credential names, every string of an array included and of any
  length (every saved `credential.json`, which is only listed with its size, and every token
  field in the student's state, also one cut off where its file ends: `"token":"…`,
  `"token": ["…", "…` or `\"token\":\"…`), from every byte of every collected file while it is
  read, including the parts a truncated file leaves out; a file that grew in the meantime is
  read whole as it is now. Files up to 20 MiB are searched whole. Larger ones are read in 4 MiB
  parts that each repeat the last 64 KiB of the one before, and then their last line again
  whole, with up to 64 KiB before it; such a file cannot be vouched for when its last line is
  over 1 MiB, or when a credential field (its name, or its value) starts in one part and runs on
  past the start of what is read next, so that no single read holds it whole. A value too large to keep counts as past
  the limit below. When a file cannot be read whole (an error, a file that shrinks or ends
  early while it is read) or cannot be vouched for, the report keeps only the names and sizes
  of the files in that project folder and of the top-level logs; an installation file loses
  only its own content.
  Marea's tokens have no shape of their own, so a state file that could not be vouched for may
  hold one that is known nowhere else: the free text then becomes `[redacted]` as well (the
  message, every environment value, the current folder and the server's answer or error, but
  not Marea's own words such as `invalid server URL`), while the versions, the system and the
  server's origin stay. A missing file needs none of this. Finding secrets that share long
  beginnings costs a text at most a few comparisons per character; past that, the rest of that
  text becomes `[redacted]`.
  Up to 10,000 secrets, 2 MiB in all, are kept; past that, nothing free-form is trusted: no file
  keeps its content, and the message, every file name, environment name and value, and every
  key and text in the client and server sections become `[redacted]` (numbered where keys would
  repeat). The report itself is always created.
- **Best effort, for other credentials, removed only where they stand:** a JSON string under a
  credential name (also inside an array, or escaped inside another JSON string; never `null`,
  numbers, booleans or objects); an `UPPER_CASE` variable assignment, whose bare value stops at
  whitespace, quotes, a backslash or `, ; & | ) } ] < >` and a backtick, so `TOKEN=abc;echo x`
  keeps `;echo x`; a quoted value of up to 1,024 characters assigned in code (`name = "…"`,
  `name: '…'`, `name := "…"`, `'name' => '…'`, `["name"] = "…"`, also single-quoted inside a
  JSON string, as in `"export DB_PASSWORD='…'\npsql"`), where a quoted value is never
  one that starts with `, : + . ) ] }` (the quote then closes a string, as in
  `'TOKEN=' + token`) and always ends where a value can end (a space, a separator or a closing
  bracket); the scheme and credential of
  an `Authorization`, `Proxy-Authorization` or `X-Api-Key` header line (at the start of a line
  or of a quoted string); `Bearer`, `Basic` and `Token` followed by 16 or more credential
  characters including a digit; `sk-…`, GitHub (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`,
  `github_pat_`), Google (`AIza…`), Hugging Face (`hf_…`) and Slack (`xoxa-`, `xoxb-`, `xoxp-`,
  `xoxr-`) tokens and JWTs; URL credentials in `scheme://user:pass@`, `scheme://:pass@` and
  `scheme://<token>@` with a token of 16 or more characters; and PEM private key blocks. A
  credential name contains `token` (not `tokens`), `secret`, `password`, `passwd`, `pwd` as a
  separate part (`DB_PWD`, `PWD_FILE`), `apikey`, `authorization`, `credential`, `private_key` or
  `access_key`, or is an upper-case `*_KEY` variable. Marea's own ids and counts (`key`,
  `eventKeys`, `idempotencyKey`, `tokenBasis`, `authorizationUrl`, token counts) and the working
  directory (`PWD`, `OLDPWD`) are not. Credentials written in other shapes, such as a lower-case
  unquoted `api_key=…`, may stay.

Everything else stays, including the conversation and paths, because the report exists to
reproduce the problem. The saved file is private (`0600` in a `0700` folder on macOS and
Linux), and only the newest 10 reports are kept. When the state folder cannot be written the
report goes to the current folder instead, and Marea warns not to commit or share it, because
it contains the conversation. It is uploaded only to the student's own teacher server, under the
same rules as every other request (HTTP or HTTPS origin, no credentials in the URL, no
redirects), and only when that server announces `marea.reports`; with a valid session token
the server attaches it to the student. Every upload fits the limits of a student without a
session (4 MiB compressed, 16 MiB decompressed), leaving out the content of the least useful
files, so an expired token never makes it too large and a saved report is always sent as the
same bytes. Answers are read up to a small limit, and a receipt counts only when it names the
report that was sent. When the server says this student's recent reports already fill their
share, Marea says so and asks to keep the file and try another day.

## Preview baseline CodeQL review

The CodeQL report for commit `622226e` was reviewed on 2026-10-05. Its three
results do not establish an exploitable vulnerability in that revision:

- `js/polynomial-redos`, `packages/i18n/src/locale.ts`: the suffix expression
  consumes disjoint delimiter and payload character sets and has no trailing
  constraint that would force backtracking through successful repetitions.
  Failed starting positions are constant work. Adversarial checks with repeated
  hyphens and alternating delimiters up to one million repetitions showed linear
  scaling. Reassess this finding if the expression gains overlapping alternatives
  or a trailing constraint.
- `js/bad-code-sanitization`, `apps/teacher-server/src/platform/operations/host/host.test.ts`:
  this test encodes generated temporary paths as JavaScript string literals with
  `JSON.stringify`, then passes the source directly to Bun as an argument, without
  shell interpolation. It does not concatenate raw path text into executable code.
- `js/shell-command-injection-from-environment`,
  `apps/teacher-server/smoke/compiled-host-process.ts`: the shell program is a fixed
  literal. Executable paths and arguments travel through quoted positional
  parameters (`"$@"`), never through interpolated shell source. This is a local
  acceptance harness, not a server request handler.

These are revision-specific assessments, not suppressed queries. CI retains the
SARIF report as a review artifact, including while the repository is private;
public repositories also upload the results to GitHub code scanning. Review new
results and changed call paths independently.
