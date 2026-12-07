# Session exports and observability

Marea stores canonical session events and model usage in its local SQLite database.
External observability is optional, disabled by default, and configured only by a
server administrator. Students do not need exporter credentials or a direct
connection to the collector.

## Download sessions

In **Sessions**, expand **Export sessions**. Select a class, optionally a student,
and UTC opening-date bounds. The end date is exclusive. You can also download the
selected session from its detail view. Active sessions are a consistent snapshot
at download time.

The ZIP contains:

- `conversations/session-N.md`: readable messages, tools and other recorded events.
- `events.jsonl`: session headers followed by canonical events, with full stored content.
- `usage.jsonl`: model attempts, states, timestamps, token counts and policy cost units, plus
  who answered: `servedBy`, `servedModel` and `finishReason`.
- `sessions.csv`: duration, event and attempt counts, known token/cost totals, errors
  and whether model diagnostics were captured.
- `README.txt`: format and interpretation notes.

Teacher access is checked against current class membership for every download.
Selection is bounded to 100 sessions, 20,000 events, 20,000 usage attempts and
32 MiB of stored event content. Reduce the filters when the selection is too large.
The student selector refuses more than 2,000 student/class pairs rather than
silently omitting entries.

Choose **Names** or **Pseudonyms**. Pseudonyms replace session header identities,
class and project labels consistently within the download. They do not scrub free
text, code, paths or event contents. Such exports are not anonymous datasets.
CSV cells are escaped against spreadsheet formula interpretation; Markdown event
content is indented rather than interpreted as document structure.

Missing usage is blank/null, never invented as zero. Totals can be partial; costs
are estimates in the session policy's units, not invoices. Capture truncation is
preserved. Older clients may have recorded less diagnostic detail. No export can
reconstruct content that was never captured.

## Who answered each model call

A router such as OpenRouter can send each call to a different provider, and a `latest` alias can
resolve to a different model version. For every call the server stores the provider
(`servedBy`), the exact model (`servedModel`) and why the answer ended (`finishReason`: `stop`,
`tool-call`, or `length` when the output limit cut it short).

Teachers see them in **Sessions**, under **Session diagnostics → Show model calls** (the 200
newest calls of the session). Session exports and the configured exporter, for example Langfuse,
carry the same three fields.

Values are `null` (`unknown` in traces) when the provider does not name who answered, when the
call failed before answering, and for calls made before database schema 17. This note is stored
after the answer; failing to store it never affects the student's turn.

## Matching a call to the provider's logs

Every attempt the server sends to a provider, including each automatic retry, keeps one record
beside its usage (database schema 20, `provider_call_json` on the usage attempt): the provider
plugin and model route, the outcome (`completed`, `failed` or `cancelled`), the failure code and
message Marea saw, and the provider's own identifiers of the call. With Marea's run id, the model
request id (the `requestId` that `model-diagnostic` and `turn-diagnostic` events carry) and the
attempt number, a failed turn can be found in the provider's logs or quoted to its support. An
attempt refused before it left the server (Marea's budget, or the plugin's own context check) has
no record: the provider never saw it. Plugins say a request is leaving with the request's
`onDispatch` callback; a plugin that never calls it is taken as dispatched by its first event.

OpenRouter identifies each call by its generation id (`gen-…`), sent in the `X-Generation-Id`
response header and as the `id` of every stream chunk; a mid-stream error chunk carries the id
that reported it. Marea records each distinct one, at most eight per attempt, as soon as it
arrives, so an attempt the server never finished still keeps it (with no outcome). A refusal
before streaming is named by the header when OpenRouter sends it. Identifiers are kept only when
they look like one (letters, digits and `._:-`, at most 128 characters); they are never shown to
students. Inference plugins report them with the `provider-reference` event or the `reference`
of an `InferenceProviderError` (plugin API 1.0, additive).

The record is part of the attempt, so it is deleted with its session by retention exactly like
the attempt's usage. Calls made before schema 20 have none. Traces carry the identifiers of each
attempt as `providerReferences` (`provider:id`, space separated) when there are any. The teacher
server reads attempts by a `[from, to)` UTC interval of their start or by run and model request
for the daily problem report; that read needs schema 20 and fails on an older database.

## Configure an external destination

1. Update the server. On its first start the server backs up and migrates SQLite to the current schema.
   Manual installations must use the offline installation upgrade procedure.
2. As an administrator, open **Settings → Server → Observability**.
3. Select an installed exporter and complete its fields.
4. Use **Test connection**. This sends a small synthetic trace without student data
   and does not activate session delivery.
5. Select **Enable delivery with content** and save.

Langfuse requires its base URL, project public key and project secret key. A
self-hosted URL is supported; Marea appends `/api/public/otel/v1/traces` to that base.
Generic OTLP accepts an HTTP collector endpoint and optional Authorization value.
The supplied exporters use OTLP HTTP JSON, not gRPC.

Only new completed/failed turns are queued after activation; existing history is
not backfilled. There is no content-level selector: enabling this feature sends
recorded conversation, model diagnostics, tool inputs/results, questions and
approvals. Known configured secrets and common credential patterns are masked,
but arbitrary personal information inside the content is retained.

Configuration uses the installation's private, owner-only server settings file.
Secret values are never returned to the dashboard; leaving a saved secret blank
preserves it. Settings use optimistic revision checks to reject concurrent edits.
Only an administrator can read, change, test or retry observability delivery.

## Trace meaning

A trace represents one tutoring turn. It groups model requests and their recorded
attempts, tools, approval waits, questions and failures. Stable hashed identifiers
link the trace to its session, student and class without transmitting display names
as identifiers. Content can still identify students.

The server derives traces from committed canonical events. Model usage is attached
to attempts once, rather than duplicated on the model request group. Unknown values
remain absent. Retry inputs/outputs and timing are limited to what the usage ledger
and client diagnostics actually recorded. Missing child completion times remain
absent, and detected clock skew is marked. This is not an exact reconstruction of
unrecorded provider internals or a new student-side tracing dependency.

Langfuse receives native observation types, input/output, model, usage, session and
parent links. Marea uses direct OTLP with the v4 ingestion header, without a Langfuse
SDK. Delivery and modern observation API read-back were verified against self-hosted
Langfuse 4.68.0 on 2026-10-23; see the acceptance details below. Generic OTLP receives
the same structure through standard spans and `gen_ai`/Marea attributes.

Policy cost units remain metadata (`costUnits`, `costUnit`), not native Langfuse USD
costs: policy units are not necessarily currency. Langfuse may calculate costs when
it recognizes the model and its pricing. A missing cost is not a free model call.
For observations without a recorded completion time, Langfuse v4 uses the start time
as the end time. Check `timingComplete` before interpreting a zero duration.

## Delivery, failures and deletion

The server owns a SQLite queue of references to session events, not a second copy
of their content. A background worker sends sequential batches of at most eight
turns, with a ten-second deadline per request. The queue survives restarts and
retries with stable trace/span IDs. Delivery is at least once. Langfuse v4 does not
reliably deduplicate repeated observations: if it stores a request but its response
is lost, a retry can duplicate observations and inflate collector metrics. Stable
IDs preserve correlation, not an exactly-once guarantee. Retrying an export never
repeats a model call or adds usage to Marea's local ledger.

There is no SDK buffer to flush. Each exporter call awaits one bounded HTTP request.
Stopping the host cancels in-flight delivery and keeps pending queue references for
the next startup; it does not wait indefinitely to drain the queue.

The queue holds at most 1,000 turns. Excess turns increment the displayed dropped
counter. Failed attempts back off, up to five minutes; after eight failures they
remain available for **Retry failed deliveries**. Oversized traces fail without
repeated automatic attempts. A turn is bounded to 1,000 events, 128 KiB of stored
content and 1,000 attempts before rendering; exporter requests are capped at
256 KiB. These failures affect delivery status, not student session requests.

Use **Refresh status** to see pending, failed, sent and dropped counts and the last
successful delivery. Disabling delivery or changing its destination discards pending
references and starts a new capture boundary. Rotating only secret keys preserves
the queue. Disabling does not delete previously delivered data.

Removing the exporter from a build pauses delivery while preserving private
configuration. Its missing entry can still be disabled in the dashboard. As with
other plugins, source deletion requires regenerating the catalog and rebuilding;
it cannot remove code embedded in an already compiled release.

The normal offline session-retention operation removes queue/progress rows with
the session. It cannot retract content already delivered to a collector. Configure
and apply retention/deletion separately in Langfuse or the OTLP destination.

## Server error log

Every unexpected failure behind a generic HTTP 500 (`server.error`) writes one JSON
line to the `marea-teacher` stderr with `component`, `method`, the route template
(never parameter values), `requestId`, and the exception name, message and stack. No
request body, headers or other request content are logged, and the response does not
change. The dashboard shows the same `requestId` when ending a session fails on the
server, so the line can be found. This log is operator-private and separate from the
external exporters above. When a new server starts on an older database, one
`schema-migration` line records the detected schema, the final schema and the backup
path, or why startup was refused.

## Failed turn diagnostics

When a student turn fails, `turn-failed` names the student-facing kind and the origin,
for example `unexpected/adapter.upstream-execution-failed/ZodError` or
`request-failed/provider.invalid-response`. Attempts Marea retries on its own are recorded
the same way, so a turn that recovered still shows its failed attempts.

Servers announcing `marea.runs.turn-diagnostics` also receive one `turn-diagnostic` event per
failed attempt, stored and retained with the session like its conversation: exception, cause
chain, stack, client version and platform, the model request id and what the model returned
in that call. For those requests the server also returns how the provider's tool calls were
repaired (causes and the raw name and arguments as sent), and the client records it in the
`model-diagnostic` response. The session view shows each diagnostic collapsed, with a button
that copies the technical detail for an issue report; session exports include it.
`marea-teacher` writes one JSON line to stderr per failed turn with the run, message,
category and model request id. Older servers receive only `turn-failed`.

The student never sees this technical text in the conversation; `/details` shows it, with the
path of a private local copy kept beside `session.json` (`turn-failures.jsonl`, at most
256 KiB, oldest records dropped first), which also covers failures that never reached the
teacher server.
On Windows the same file also receives a `state-permissions` record when the startup check
finds that other accounts may read the student's state folder (principal categories only) or
cannot run (the numeric HRESULT); the client keeps working either way.

The student terminal's background presence heartbeat and run lease renewal never ask the
student to sign in; if the sign-in session can no longer be used, Marea asks when the
student next sends a message and then continues the same session. A failed check is
recorded instead of hidden: a `connection-failed` line in `turn-failures.jsonl` with the
category (`presence/<origin>` or `lease-renewal/<origin>`, for example
`lease-renewal/http.auth.invalid`), the HTTP status and the time, and, on servers announcing
`marea.runs.turn-diagnostics`, a `turn-diagnostic` event for message `marea:connection`
delivered with the next events of the session. The same failure is recorded at most once
every ten minutes until a check succeeds again, so a long outage stays a few lines.

## Problem reports

Servers on database schema 19 announce `marea.reports` and accept one complete problem
report per `POST /v1/reports`: the client's report as gzip-compressed JSON
(`application/gzip`). Only the envelope (`format`, `formatVersion`, `reportId`, `createdAt`,
`message`) is checked; the rest is stored exactly as sent. `client.version` and
`client.platform`, when they are texts of at most 128 characters, are indexed beside it.

A valid student `Authorization: Bearer` session attaches the report to that student, the
selected class and the student's most recently active session. A missing, invalid, expired
or teacher credential never rejects the report: it is stored as unidentified and the receipt
says `identified: false`. So is a report whose student account was deleted while it was
being sent; if that report is larger than an unidentified upload may be, it is refused with
a non-retryable `413`. Each report records the server's UTC reception time and the address
the listener saw. Behind a reverse proxy or a school NAT that is the proxy's or router's
address, shared by everyone behind it; the server never trusts a forwarded-address header.

Before reading a body the server checks, in this order, and answers without reading it:

1. Upload slots (`503 server.error`, retryable): 2 for students, one per student; 3 without a
   session, one per remote address.
2. Uploads started by the sender (`429 request.invalid`, retryable): 60 per student and rolling
   day; 30 per remote address and rolling hour without a session. An upload that passes this
   check is counted at once, whatever happens next.
3. A declared `Content-Length` over the sender's upload limit (`413 request.invalid`, not
   retryable).
4. Without a session only: whether the report could be stored (`503 server.error`,
   retryable). The estimate is the declared `Content-Length` plus 1 KiB, or 1 KiB when no
   length is declared, checked against the unidentified share, all reports and the database
   pages, leaving out what an unidentified report may delete. A smaller body can still be
   refused once read.

Every upload that passes the second check counts against its sender, whatever its outcome:
stored, repeated, invalid, timed out, conflicting or refused for lack of room, read or not. The counts live in
memory, so a restart forgets them; at most 10,000 senders of each kind are tracked, and
while that many are active a new sender is refused with `429`.

The server then reads the body as it arrives and stops at the first limit it passes:

| Upload                                          | Signed-in student | Without a session |
| ----------------------------------------------- | ----------------- | ----------------- |
| Compressed body (`413`)                         | 16 MiB            | 4 MiB             |
| Decompressed report (`413`)                     | 32 MiB            | 16 MiB            |
| No bytes received for (`408`, retryable)        | 15 s              | 15 s              |
| Whole body still arriving after (`408`, retry.) | 5 min             | 1 min             |

A `Content-Length` that is not plain digits, or that differs from the body, answers `400`,
as does anything that is not gzip, UTF-8 JSON or a valid report envelope; a wrong content
type answers `415`. Sending the same `reportId` again returns the original receipt; a
different report under an existing `reportId` answers `409`.

A client may name the report in the optional `x-marea-report-id` header. When the server
already stores that report, an unidentified retry skips the fourth check, so a retry whose
receipt was lost is still answered with the original receipt (or `409` if the body
differs). It still counts as an upload, and its body's `reportId` must equal the header
(`400` otherwise).

Stored reports have these limits, checked in the same transaction as the write. A report
counts its compressed body, its message in UTF-8 bytes and 1 KiB for the other columns.

| Limit                                                  | Value                   |
| ------------------------------------------------------ | ----------------------- |
| One student's reports                                  | 20 MiB and 40 reports   |
| Unidentified reports, all together                     | 16 MiB and 200 reports  |
| All reports together                                   | 64 MiB and 1000 reports |
| Database pages in use, so a backup stays below 256 MiB | 192 MiB                 |

Reports received since the start of the previous server-local day are protected from a
sender's own share, so `marea-teacher report --day` still finds yesterday's reports:

- A signed-in student's report first deletes that student's oldest unprotected reports until
  the student's reports, the new one included, fit in 20 MiB and 40 reports. 20 MiB leaves
  room for the largest upload with its message, and the share keeps one student from
  filling the store and evicting everyone else. If the store or the database is then still
  too full, the oldest unidentified reports, protected or not, are deleted until it fits.
- An unidentified report deletes the oldest unprotected unidentified reports until it fits
  the unidentified share, the store and the database. It never deletes a student's report.
  Old anonymous reports therefore block session-less students only while they are
  protected: from when the share fills, up to about 48 hours.

If a report cannot fit even then, every deletion is undone and the report is refused. A
student whose protected reports fill their share gets a non-retryable `429 request.invalid`:
retrying soon cannot help, so the client keeps its local copy and the student can try again
on a later day. Every other lack of room is a retryable `503 server.error`.

Refusals write a JSON line to the server's standard error, without report content:
`{"component":"problem-reports","event":"report-refused","reason":…,"identified":…,"suppressed":…}`.
`reason` is `sender-limit`, `sender-capacity`, `unidentified-share`, `student-share`,
`stored` or `database`. At most one line per reason and value of `identified` is written per
minute; `suppressed`
says how many were left out since the previous one. Each upload that deleted reports writes
one line, never throttled, since admission already bounds uploads:
`{"component":"problem-reports","event":"report-evicted","reportIds":[…],"reasons":[…]}`.

Reports are kept 30 days after reception. Older ones are deleted when a report arrives and
when the server starts. The teacher's daily bundle reads them by reception interval; nothing
is sent anywhere else.

## Student problem reports

The student client appends a `start` record (version, server, command and folder) and a
`startup-failed` record (stage and the full error with its causes) to `client-log.jsonl` in
the student state root, at most 1 MiB with the oldest records dropped first. A failed start
also suggests `marea report "qué ha pasado"`, which bundles that log with the rest of the
student's state and sends it to servers announcing `marea.reports` (see
[STUDENTS.md](STUDENTS.md) and [SECURITY.md](SECURITY.md)).

## Server log files

Besides writing to its standard error, `marea-teacher` keeps every line it writes there in
private files under the data installation: `logs/server-YYYY-MM-DD.jsonl` (folder `0700`,
files `0600`), one per server-local day. Each line is
`{"at":"<UTC time>","record":{…}}` for a JSON log line and `{"at":…,"text":"…"}` for any
other text, such as a startup message. A failure the host does not handle is written as one
record, `{"event":"uncaught-error"|"unhandled-rejection"|"startup-failed","name","message","stack"}`,
after any unfinished line: an uncaught exception or rejection before the process exits with
status 1, and a failure of the host's start or stop (`startup-failed`) before the log stops
listening and the failure is reported as before. Values that look like secrets are replaced by
`[REDACTED]` before writing (see [Security](SECURITY.md#the-teachers-daily-bundle)), and a
line is cut at 65,536 characters. A last line without its newline is kept when the server stops.

| Limit                  | Value                                          |
| ---------------------- | ---------------------------------------------- |
| One day's file         | 8 MiB, then moved to `server-DAY.1.jsonl` once |
| Retention              | 30 days                                        |
| All log files together | 256 MiB, oldest files deleted first            |

A day that passes 8 MiB twice keeps only its last 16 MiB. Old files are removed once per day,
before the day's first line. Writing never stops the server: a full disk or a missing folder
only loses those lines, and the next line checks the folder and the file again.

## Teacher's daily problem bundle

`marea-teacher report [--day YYYY-MM-DD] ["message"]` saves one zip with what Marea's
developers need to investigate one server-local day (today by default). It never starts or
contacts the server, takes no installation lock and opens the database only to read it, so it
also works when the server cannot start or is running. It saves the zip in the current folder
or, when that is not writable, in `reports/` of the managed installation, and prints the path.
Administrators of the server can download the same bundle from **Health → Problem reports**
in the dashboard (one at a time; a second request answers a retryable `409`), and see and
download each student report received that day.

The day is the server's local day: `README.txt` names the time zone and the UTC interval
`[from, to)` used for every part. In the dashboard the panel starts on the day the server
answers as its today, not the browser's. Turn diagnostics are chosen by the time the student's
computer recorded them, as the server keeps no time of reception; `README.txt` says so. The
bundle contains:

| Path                       | Content                                                                  |
| -------------------------- | ------------------------------------------------------------------------ |
| `README.txt`               | Counts, what is missing and why, files left out and the layout           |
| `server/installation.json` | Status, schema, configuration files found, interrupted update, log files |
| `server/config/*.json`     | Server configuration, without credentials or secret-named fields         |
| `teacher-incidents.json`   | The teacher's message and the day's server errors from the log           |
| `correlation.json`         | Each incident with its run, request, attempt and provider references     |
| `turn-diagnostics.jsonl`   | The day's `turn-diagnostic` events                                       |
| `provider-attempts.jsonl`  | The day's provider calls and those of diagnosed requests (schema 20)     |
| `logs/server.jsonl`        | The day's server log lines (newest 16 MiB)                               |
| `student-reports/`         | `index.json` and each report received that day, as sent                  |
| `conversations/`           | Markdown and JSON of sessions with an incident only (at most 50)         |

Incidents are turn diagnostics, student reports (linked to the student's active session) and
failed provider calls. `correlation.json` lists, for each, the provider references to look up
in the provider's own logs, such as `openrouter:gen-…`. Every failed provider call in
`provider-attempts.jsonl`, of student sessions and of class reports alike, is one
`provider-failure` incident, so their number is the failed count of `README.txt`. A turn
diagnostic also brings the calls of its request that started on another day, such as just
before midnight (at most 20 calls for each of 1,000 requests). Conversations exist only for
sessions. Server errors in `teacher-incidents.json` are the log lines with an error-like event
or text, a failed `outcome` (such as a schema migration's `backup-failed`, `migration-failed` or
`newer-schema`), a rejected dashboard release (`kind: "dashboard-release"`), the inference
failures (`code` and `settlement`) and the evaluation failures; the newest are kept, one per
line, within 4 MiB.

Every part is bounded before it is read:

| Part                         | Limit                                                  |
| ---------------------------- | ------------------------------------------------------ |
| `teacher-incidents.json`     | 4 MiB, newest server errors first                      |
| Turn diagnostics             | 5,000 and 16 MiB of stored events                      |
| Provider attempts of the day | 10,000                                                 |
| Calls of diagnosed requests  | 1,000 requests, 20 calls each                          |
| Conversations                | 50 sessions; each at most 8 MiB and 5,000 events/calls |
| Whole bundle, uncompressed   | 96 MiB, added in the order above                       |

A student report or a conversation is read only once its stored size still fits, so an
oversized one is never loaded; a session is measured with the same count the session export
checks before reading. Everything left out, and why, is named in `README.txt`: too large, no
room, unreadable, deleted while the bundle was being made, or a session whose student or class
no longer exists. It also counts the older server errors left out of `teacher-incidents.json`,
the stored turn diagnostics that are not JSON (skipped one by one), the diagnosed requests past
the first 1,000 and those with more than 20 calls.

A running server builds the bundle without holding up its students: files are read
asynchronously and the work is split into bounded steps (a log line, a stored row, a request, a
session, a member, 64 KiB of text) that let the event loop run every 10 ms. Parsing one student
report (at most 32 MiB) and serializing one conversation (at most 8 MiB) stay single steps.

The database is opened read-only, like the schema inspection: no pragmas, no lock, no wait on
the server and no `-wal` or `-shm` file created, and every part comes from one snapshot. It is
opened as an ordinary read-only file first, which reads a running server's write-ahead log. A
database a writer holds locked (`SQLITE_BUSY` or an extended code such as
`SQLITE_BUSY_RECOVERY`) is tried once more, waiting up to 2 seconds. Only
when the file cannot be opened at all (`SQLITE_CANTOPEN` on macOS, `SQLITE_READONLY_DIRECTORY`
or `SQLITE_READONLY_CANTINIT` on Linux, as for a WAL database closed cleanly) and no write-ahead
log with changes exists is it read as an immutable file: through a `file:` URI, or, where SQLite
cannot open that either, from a copy of the main file in a private temporary folder that is
removed once read. `README.txt` then says "read as immutable: uncheckpointed changes would not be included". Any
other failure leaves the database part out and says why (`smoke:readonly-database` in `packages/sqlite-storage` checks these
cases with the real `bun:sqlite`). When a part is missing `README.txt`
says why: the database is not configured, not found, unreadable (with the error), or too old
for that part (no reports below schema 19, no provider calls below 20).

## Developer acceptance

The trace extension belongs to `@marea/plugin-api`. Installed telemetry exporters
provide descriptors and a pure `create(values)` function. The host owns authorization,
private settings, deadlines, retries and queue state; it does not hard-code a vendor's
form or credentials. Existing operational metrics keep their restricted payload path.

Run the synthetic Langfuse acceptance explicitly with an ignored environment file:

```sh
bun --env-file=docs/.env apps/teacher-server/smoke/observability-langfuse.mjs
```

The file supplies `LANGFUSE_BASE_URL` (or `LANGFUSE_HOST`), `LANGFUSE_PUBLIC_KEY` and
`LANGFUSE_SECRET_KEY`. The smoke uses an isolated database and synthetic messages,
and writes a private receipt to `/tmp/marea-langfuse-acceptance.json` by default
(`MAREA_ACCEPTANCE_RECEIPT` overrides it). It never reads the school's installation.

Before sending, load the same private environment for the Langfuse CLI, set
`LANGFUSE_HOST` to the configured base URL, and confirm the effective project:

```sh
npx --yes langfuse-cli@1.2.4 api projects list --json
npx --yes langfuse-cli@1.2.4 api health get --json
```

After ingestion, use `observations list` (the modern `/api/public/v2/observations`
endpoint), scoped to the synthetic receipt's trace ID. Keep credentials out of
command arguments and logs. Run from the repository root:

```sh
umask 077
mareaTraceId="$(node -p "require('/tmp/marea-langfuse-acceptance.json').traceId")"
npx --yes langfuse-cli@1.2.4 api observations list \
  --trace-id "$mareaTraceId" --limit 100 \
  --fields core,basic,time,io,metadata,model,usage,trace_context --json \
  > /tmp/marea-langfuse-observations.json
node apps/teacher-server/smoke/observability-langfuse-verify.mjs \
  /tmp/marea-langfuse-acceptance.json /tmp/marea-langfuse-observations.json \
  YOUR_CONFIRMED_PROJECT_ID
```

If ingestion is still pending, repeat only the read. Do not resend the same spans to
poll for completion. The verifier checks all six stored observations, their IDs and
parents, types, names, pseudonymous user/session/class, release, timestamps, content,
metadata, model and token counts. The synthetic model has no USD pricing; its policy
cost is checked as metadata. Neither this smoke nor its verification calls an LLM.

### Langfuse v4 acceptance, 2026-10-23

The existing exporter's direct OTLP contract passed against Langfuse 4.68.0 in the
confirmed test project, configured for `events_only` and direct OTel ingestion:

- Six stored observations: tutoring root, model request group, generation attempt,
  question event, approval and tool. User/session/release/class propagated to each.
- Synthetic content and hierarchy matched the receipt. Only the generation attempt
  carried usage: 12 input tokens, 8 output tokens, 20 total. Policy cost was 20
  `synthetic-unit`; native USD costs remained absent.
- Observation metadata retained string, number and boolean values as top-level keys.
  Filtering `metadata.terminalEvent = turn-ended` returned exactly the root. Although
  the current migration guide recommends per-key metadata attributes, this server
  also handles Marea's existing JSON object correctly; no exporter rewrite was needed.
- The plugin's 89 tests and the host's 34 observability tests passed, covering custom
  URL prefixes, authentication, v4 headers, cancellation, shutdown, response limits,
  partial rejection, bounded batches, persistent retries and queue recovery.
- No legacy Langfuse API reader was found in the application. Validation uses the
  modern observations API, not a successful POST alone.

This verifies the source exporter and host queue using an isolated synthetic database.
The exporter source is unchanged from preview.34; it does not prove which version
an existing school installation is running. Check `marea-teacher --version` there.
The validation harness is not bundled into the application. No SDK, UI, personal-data
capture, collector infrastructure or historical project was changed.

Contract references: [OTel v4 migration](https://langfuse.com/integrations/native/opentelemetry/migration-to-v4),
[OTel mapping](https://langfuse.com/integrations/native/opentelemetry), and
[observation updates and duplicates](https://langfuse.com/faq/all/tracing-data-updates).

For the dashboard journey, build `apps/dashboard` and compile
`apps/teacher-server/smoke/dashboard-host.ts`. Run
`node apps/dashboard/browser/observability.mjs` with `MAREA_PROFILE_HOST` pointing
to that executable, `PLAYWRIGHT_PACKAGE` to an installed Playwright `package.json`,
and `CHROMIUM_EXECUTABLE` to its Chromium binary. The test starts a synthetic host
on port 5196 and a local OTLP collector, configures and reloads private settings,
checks delivery of a synthetic connection test, and downloads a class-scoped ZIP
with pseudonyms. It records screenshots and the ZIP in a temporary artifact folder.
