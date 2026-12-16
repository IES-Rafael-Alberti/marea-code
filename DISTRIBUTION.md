# Preview installation and updates

This guide covers installing, updating, recovering, uninstalling and publishing Marea. What changed
in each version is in its [GitHub release](https://github.com/IES-Rafael-Alberti/marea-code/releases).

The commands below use the installer of the recommended preview, `0.1.0-preview.55`. Update the
teacher server before the student computers. Published installers and tags remain immutable.

## Teacher server

macOS Apple Silicon or Linux x64:

```sh
curl -fsSL https://github.com/IES-Rafael-Alberti/marea-code/releases/download/v0.1.0-preview.55/install.sh | sh -s -- server
```

Windows x64, in PowerShell:

```powershell
& ([scriptblock]::Create((Invoke-RestMethod 'https://github.com/IES-Rafael-Alberti/marea-code/releases/download/v0.1.0-preview.55/install.ps1'))) -Component server
```

The installer puts programs and launchers under `~/.marea-preview/server`.
It does not ask for school data in the terminal. On Windows, reopen the terminal
after installation to pick up the per-user PATH entry, then run:

```sh
marea-teacher
```

On the first launch, a browser opens a five-step wizard:

1. School, first class and teacher account, with password validation beside the fields.
2. Provider key and model, with connection verification and model suggestions.
3. Local-only, classroom LAN HTTP or a configured HTTPS origin; optional school accounts.
4. Optional attention map, reports, automatic evaluation and example testing skill.
5. Review and creation. Progress is visible while the installation is prepared.

The first class is saved in tutoring mode with student approval required for
project changes. Usage defaults to unlimited. Automatic evaluation is disabled
unless selected; enabling it also selects the bundled session-review method.
Optional map and report models initially use the verified main connection.
Prices, usage limits and separate feature models can be adjusted later in settings.
The local dashboard opens already signed in. HTTPS installations use their normal
login page. Further launches start the existing school without showing the wizard.
The LAN choice is remembered by the managed launcher.

If the browser cannot open, use the private setup link printed in the terminal
on the same computer. Setup listens only on loopback and requires the random
capability in that link, an exact Host and a same-origin POST. Passwords and API
keys remain in memory or private installation files; they are never put in the URL.
`~/marea-prueba` and other existing installations are not adopted or modified.

For HTTPS, choose an origin accessible from student computers and configure your
reverse proxy to forward to `127.0.0.1:18787` (or the chosen port), preserving the
public Host and Origin. Certificates, DNS and proxy setup are not provisioned by
the installer.

For a classroom LAN without a proxy or certificates, start with:

```sh
marea-teacher --allow-http
```

The server listens on all IPv4 interfaces and prints the addresses students can
use. Open `http://TEACHER_IP:18787/dashboard/` for the panel. Allow the selected
port through the teacher computer's firewall. HTTP carries passwords, sessions
and classroom traffic without encryption; use it only on a trusted network.
An explicit flag applies to that invocation. When LAN access was selected in the
first-run wizard, the managed launcher supplies the flag on subsequent launches.
Exact Host and Origin checks remain enabled for the computer's local IPs.
Download verification and release signatures are unchanged.

The student installation panel uses the running server's admitted addresses.
Opening the dashboard on `localhost` no longer puts localhost in student commands.
A single available address is selected automatically; when several networks are
available, choose the classroom address. A dashboard opened through a remote
HTTP or HTTPS address retains that address. With no reachable address, the panel
explains how to enable access instead of offering a loopback command.

After setup, change the model under Settings → Server and the teaching choices
under Settings → This class. New installations use the common connection and
model in every class. Installations with imported class-specific routes also
show the option to replace those routes. Additional classes still need their
teaching configuration saved before admitting students. API keys stay in the
private installation; do not include them in student installation commands.

Entering an OpenRouter key checks it and loads the account's available models.
The model field offers suggestions and also accepts a manually entered ID.
Selecting a catalog model fills its input/output prices, shown in USD per million
tokens; they remain editable. Unknown or manually entered models require a price
review. These estimates omit provider caching and discounts.

New model budgets have usage limits disabled; recorded usage and costs remain
available. Existing saved limits are preserved on update. To remove an old limit,
select **Unlimited usage** for the relevant purpose and save. Open sessions retain
the configuration they captured when they started.

Fresh installs and updates add `testing` only when the installation has no skill
with that name; an edited local copy is preserved. Manage selections and authoring in
**Skills → This class / By student / Library**. Personal selections replace the class
selection until **Use the class selection** is chosen. Updates to a selected personal
skill apply to new sessions; existing conversations retain their frozen content. See
[Skills workspace](SETUP-UX.md#skills-workspace).

The optional Google fields accept a desktop OAuth client ID, client secret and
school domain. Domain administration, OAuth consent and trusting the application
for minors still happen in Google Workspace. Group membership additionally needs
service-account configuration, explained in its own optional section. Administrators
can change these connections under Settings → Server → School accounts; saved
identity changes require a server restart. Class admission addresses and groups
remain under Settings → This class → Student access. These controls only
appear when the identity plugin is bundled. Model connections likewise come from
installed inference plugins; neither the wizard nor the dashboard requires OpenRouter.
If a model provider is removed, the server can still start so its administrator can
select a replacement. Saved credentials are retained, but never read for absent plugins.

Students get into a class in one of three ways, all shown under Settings → This class →
Student access:

1. **School Google accounts**, above: the class lists the addresses and groups it admits, and
   Marea creates each student's account at their first sign-in.
2. **The class invitation code.** A teacher of a class registered in center administration
   creates one code for the class and chooses how many sign-ups it allows. Each student runs
   `marea`, chooses «Crear mi cuenta con una invitación» and enters their name, the code, the
   username they want and a password; the account is active in the class at once. The teacher
   always sees the code and how many sign-ups it has given, can allow more (never fewer than
   those made), replace it with a new code that starts with no sign-ups, or disable it; a
   replaced or disabled code stops working at once and is never handed out again. Codes are
   three groups of four capitals and digits without look-alike characters (such as
   `K7QM-3XPA-WN4C`); students may type them in lower case. They do not expire.
3. **Accounts created by hand.** A center administrator creates each student's account in
   Settings → School → Accounts and sets its password there, then gives the student the login
   and password to use with «Iniciar sesión».

Single-use invitation codes from an installation seed keep working. Enrolment first looks the
code up among them, exactly as typed, and otherwise among class codes in capitals; a new class
code never equals a stored single-use code. A refused enrolment tells the student whether the
code is not valid (unknown, replaced or disabled), has no sign-ups left, or whether the username
already exists; the username is only checked once the code is known to be usable.

Under Settings → This class, **Tutor writing gate** offers **Off**, **Block the first
attempt**, and **Block up to three attempts**. It pauses exercise-code writes/edits
without a prior structured question in the current student turn. The attempt limit
prevents an endless retry loop. Student approval is still required afterward. Setup
files, shell commands and free mode are excluded. New classes start with the first-attempt
mode; existing classes keep their previous behavior. Changes affect new sessions only.
Clients predating this feature must run `marea update` before joining a class that
enables it. Restarting the client does not reset the policy or retry history of a turn.

## Session exports and optional observability

Teachers can download conversations, events and usage from **Sessions**, filtered
by class, student and UTC dates, using names or pseudonyms. Administrators can
configure **Settings → Server → External traces**, test a synthetic connection, and
explicitly enable delivery with content. Langfuse supports self-hosted base URLs;
OTLP accepts an HTTP collector. No student-side credentials are needed.

An updated server backs up and migrates the database when needed as it first starts. Export authorization,
content limits, retries and local/external retention are documented in
[Observability](OBSERVABILITY.md). Existing clients remain compatible; their traces
contain only the diagnostic detail they actually recorded.

## Student computers

Student computers need Git installed and available on `PATH` for project snapshots
and change tracking. The application runtime is included in the package.

Installation selects the recommended client without querying the school server.
Replace the example origin with the address supplied by the teacher, including
`http://` when the server was started with `--allow-http`. After installation,
a different server can be selected:

```sh
marea --server http://192.168.1.20:18787
```

`--server` takes precedence over the last server selected that way, which is remembered
after a successful sign-in, and over the installation address (`MAREA_SERVER_URL`).
Compatibility discovery uses the same selected server. An HTTPS connection is never
silently downgraded.

macOS Apple Silicon or Linux x64/ARM64:

```sh
curl -fsSL https://github.com/IES-Rafael-Alberti/marea-code/releases/download/v0.1.0-preview.55/install.sh | sh -s -- student --server https://marea.example.edu
```

Windows x64/ARM64:

```powershell
& ([scriptblock]::Create((Invoke-RestMethod 'https://github.com/IES-Rafael-Alberti/marea-code/releases/download/v0.1.0-preview.55/install.ps1'))) -Component student -Server https://marea.example.edu
```

Use **PowerShell**, identified by a prompt such as `PS C:\Users\david>`, for the
installation command. From Command Prompt (`cmd.exe`), first run
`powershell -NoProfile`. Reopen the terminal after installation to load the new
per-user PATH entry. Normal installation and startup use an ordinary, non-elevated
terminal.

Preview 34 queries the native Windows architecture through CIM, including from an
emulated shell, and waits for the installer in the same console. A temporary-file
cleanup failure produces a warning without replacing the installer's result.
The Windows executable manifests explicitly request `asInvoker`; Bun's existing
manifest settings are preserved before the files are hashed and signed.

If an existing **preview 33** installation requests elevation or opens a console
that immediately closes when running `marea`, its old launcher must be updated once.
Open PowerShell as administrator **using the same Windows account that installed
Marea** and run:

```powershell
marea update --version 0.1.0-preview.34
```

Accept the update, close that administrator terminal, and run `marea` from an
ordinary terminal. Do not reinstall over the existing root or delete its student
state. If Windows asks for credentials belonging to a different administrator
account, cancel rather than updating that account's installation.

The [student guide](STUDENTS.md) explains `marea logout`, the project root, several
approvals in one turn, the `/usage` line, what to do after an error and `marea report`.

### Problem reports

`marea report ["what happened"]` (or the `marea-report` launcher beside `marea` in `bin/`)
collects a problem report, saves it under `student-state/reports/` (the current folder when
that fails) and sends it to the selected server when the server announces
`marea.reports`. The installer handles it before the update check and without starting the
installed client, and it tolerates a missing or damaged `preview.json`, activation pointer or
manifest: those files go into the report as they are. Only the report modules are loaded,
never the conversation or the agent. The launcher itself still needs `programs/active.json`
(or `active.txt` on Windows) to find the installer; when that pointer is broken, reinstall.
`--lang` and `--server` work before or after `report`, and the server is chosen as for a normal
run: `--server`, then the saved server, then `MAREA_SERVER_URL` or `preview.json`.
`--no-message` sends without a message from a non-interactive terminal, and
`marea report --send <file>` sends a saved report again. Without the managed installation,
`marea report` is handled by the development client in the same way.

The installer writes `bin/marea-report` (`bin/marea-report.cmd` on Windows) on a new student
installation and adds it to an existing one on its next start. Uninstall removes it with the
rest of `bin/`.

Run `marea` from the project directory. The managed installation keeps student
session state under `~/.marea-preview/student/student-state`; it does not reuse
the old manual installation's `~/.marea` state. `MAREA_SERVER_URL` and
`MAREA_STATE_HOME` still allow explicit overrides.

## Updates and recovery

- `marea --version` / `marea-teacher --version`: installed preview version.
- `marea-teacher report [--day YYYY-MM-DD] ["message"]`: save a zip with the day's server
  logs, student problem reports, diagnostics and the conversations with incidents, to send
  to Marea's developers yourself. It works even when the server cannot start: the launcher
  runs it before any update check, it does not contact the server, and it opens the database
  read-only without creating any file next to it. It saves in the
  current folder, or in `reports/` of the installation if that folder is not writable;
  nothing is uploaded. See [Observability](OBSERVABILITY.md#teachers-daily-problem-bundle).
- `status` (or `--status`): managed installation details, with no credentials.
- `update` (or `--update`): check the latest **published** preview and ask to install
  it, without starting the application. Publishing alone does not notify everyone.
- `update --version 0.1.0-preview.31`: try a specific published preview.
- Ordinary startup offers only a **recommended** version for this component and
  wire protocol. Declining keeps the installed version. A noninteractive start
  never accepts updates; discovery failures leave the current installation usable.
- Client and server release numbers need not match. A common protocol and the
  required baseline capabilities determine compatibility; optional capabilities
  remain optional. Support is bounded to the advertised protocol generation,
  rather than an indefinite collection of historical adapters.
- If the school reports an incompatible protocol, the launcher offers its concrete
  release as a compatible client. Refusal or a failed verified download prevents
  that connection. It never installs unsigned code supplied by the school.
- Recommendations never automatically downgrade an installation. An explicit
  student version or a required protocol repair may select an older signed client.
  Server downgrades require backup recovery; they cannot open migrated data.

For a fresh pilot install before recommendation, append `--version 0.1.0-preview.31`
to the POSIX command, or `-Version 0.1.0-preview.31` on PowerShell. With no explicit
version and no recommendation, installation stops with a useful message.

From preview 57 each component ships a single executable, published under every program
name: `marea` and `marea-install` for students; `marea-teacher`, `marea-admin`,
`marea-operations` and `marea-install` for the server (with `.exe` on Windows). The copies
have identical bytes, and each one runs the program its file name selects. Do not rename
them: under any other name the program explains which names work and exits with status 2.
Every name is still an independent regular file, so earlier installers and launchers update
to it and start it as before. The update downloads the installed version's installer, so
updating to preview 57 from preview 55 or earlier still downloads each name separately and
saves nothing. From preview 56 the installer fetches each file content once, so the update
downloads one executable per component.

Stop the server before accepting an update. Its existing exclusive installation
lock prevents an update while a teacher host or another offline operation owns
the data. Before downloading, the managed updater offers the same abandoned-lock
recovery as server startup. Accepting an update is not consent to remove a lock:
recovery requires its own explicit confirmation in a terminal. Declining, losing
input, or detecting a changed lock stops the update before any release download.
Close a running host with Ctrl+C before retrying; do not remove its lock while it
owns the installation. Activation checks ownership again in case a process started
during the download. There is no need to start and stop the server to recover an
abandoned lock before updating.
A deletion-aware backup precedes activation, and the new server takes its own
backup before migrating the database at startup (one JSON line on stderr records the
detected schema, the final schema and the backup path). If that backup or the migration
fails, the database is left unchanged and the server does not start. The matching
dashboard and server version change together. Settings and credentials are preserved.

Before activation the server update writes
`installation/state/preview-update-pending.json`. It records the backup location,
the previous host configuration, the previous `active.json` pointer and the database
schema version at that moment. The journal is removed only when the new release is
fully selected.

The new server binary migrates the database itself at startup, so an update that
stops before the server has run cannot have changed any data. When the update fails
(for example a locked `active.json` on Windows, a failed example-skill copy or an
invalid configuration), or the process dies and the next launch finds the journal,
the launcher compares the current schema version with the recorded one. If they
match, it restores the previous `active.json` pointer and `teacher-host.json`,
removes the unpublished program directory and the journal, starts the previous
release, and prints why the update failed. Retry with `marea-teacher update`; the
failed attempt leaves nothing behind. The original error is always printed.

Manual restore is only needed when the schema version differs, meaning the new
binary already ran and may have migrated data, or when the journal is from an older
launcher that did not record the schema. In that case the launcher refuses to start
and keeps the journal and the backup: do not delete the journal or point an old
executable at a migrated database. Use the existing `marea-operations backup restore`
command with a private JSON input containing `bundlePath` and a **new**
`destinationRoot`. That operation enforces deletion authority. Inspect the restored
installation and explicitly select its matching program version before resuming.
Retained executables alone are not a database rollback.

A crash during SQLite initialization used to leave its lock file
(`.marea-init-<hash>.lock`, next to the database) behind. The lock now records its
process id and host. At the next start, if that process no longer exists on this
host, the lock is removed and one JSON line (`initialization-lock-removed`) is
written to stderr. A lock held by a live process, or by another host, is never
removed. A lock without a recorded owner, written by an older release, is removed
only when it is older than ten minutes, far longer than any initialization.

When the teacher host cannot start, it prints one operator-private JSON line to
stderr (`teacher-host-start-failed`) with the reason and the underlying error name,
code and, where it cannot quote input, message. Credentials, keys and student content
are never included.

If first-time browser setup is interrupted, run `marea-teacher` again. The
pending marker keeps setup separate from an active school; a failed attempt
leaves only private staging data. A complete school is promoted atomically, and
a stale marker after promotion is reconciled on restart. Uninstall also works
before setup is completed. Close the wizard process before uninstalling.

## Uninstall

Close other Marea sessions first. Run `marea uninstall` to remove the managed
student programs, launchers, saved credentials and session state, and the exact
PATH entries installed by Marea. Project directories outside the managed root
are preserved. An explicit external `MAREA_STATE_HOME` is not owned or deleted.

`marea-teacher uninstall` asks whether to also erase the center data, credentials
and backups, then requires typing `DESINSTALAR` to confirm the displayed scope.
Answer `s` to remove everything managed by Marea, or `n` (the default) to keep
the data under `~/.marea-preview/server/installation`. `--purge-data` selects
complete removal explicitly. `--yes` skips these confirmations and **preserves** center
data unless combined with `--purge-data`.
The server must be stopped; uninstall takes its exclusive installation lock before
removing files.

A forced shutdown can leave installation lock files even after reboot. Interactive
uninstall offers the same abandoned-lock recovery as server startup, before removing
any programs or data. Answer `y` only after checking that no Marea process is using
this installation; an existing recorded process is reported in the prompt. Declining,
interrupting, running without a terminal, or a lock changing while the prompt is open
leaves the installation in place. `--yes` does not authorize breaking a lock.

If only preserved server data remains, running the installer again explains the
previous uninstall and offers a fresh installation. Type `BORRAR` to permanently
erase the retained data and backups before creating a new center; any other answer
cancels without deleting anything. This is also supported for data left by earlier
previews. It does not recover the old center automatically. Keep or move the data
if you need to recover it. Unknown or partially installed directories are never
adopted or erased by this flow.

Windows runs uninstall through a temporary copy so it can remove its executable.
If an older launcher started uninstall from the installed program, Marea asks you
to type `marea uninstall` (or `marea-teacher uninstall`) once more.

On Windows the managed `bin` folder contains only `marea.cmd` (or
`marea-teacher.cmd`). It runs the active program directly with `cmd.exe`, without
PowerShell, so PowerShell's script execution policy never blocks `marea`. It reads
the active release from the plain-text pointer `programs/active.txt`, which every
install, update and rollback writes after `active.json` and which must hold exactly
one line. Each start rewrites an outdated `.cmd`, removes the previous `marea.ps1`
and repairs the pointer. An update also starts the release it has just installed,
before it finishes, so `marea` works straight away. Launchers edited by hand, even when their first line is unchanged, are kept: Marea
leaves them in place, warns on each start and prints the command that replaces them.
That command runs the installed program directly, so it works whatever the launchers
do. For the default student installation it looks like this (in `cmd.exe`):
`"%USERPROFILE%\.marea-preview\student\programs\student-<version>\marea-install.exe" preview run student --root "%USERPROFILE%\.marea-preview\student" -- repair-launcher`.
An installation on preview 49 or earlier performs its next update with its own,
older program, which cannot do this hand-over: it is converted the next time Marea
starts. Until then, students blocked by the policy can type `marea.cmd` (also
`marea.cmd update`). Unknown files in the managed root are preserved. Linked or
otherwise unsafe shell profiles are preserved and reported for manual PATH cleanup.

## Installer recovery

First installation now prepares the verified programs, activation pointer, launchers,
preview settings and first-run marker in a private sibling scratch directory. The
launchers and settings refer to the final location. A single directory rename makes
the complete installation available before configuring PATH or reporting success.
Caught download, verification or write failures remove their scratch tree; a killed
process can leave a hidden sibling scratch directory, but it does not occupy or
block the installation path. Repeating installation starts a separate attempt.
An installation created concurrently is never overwritten. A shell-profile or
Windows PATH failure leaves the complete installation usable at its printed path.

For older previews, an interrupted download can leave a root containing only
`.download-XXXXXX` directories, without a launcher or school data. This installer
recognizes this specific case and asks to remove the downloads before retrying.
Close other installers first. Declining, encountering a linked directory, or entries
changing while confirmation is open prevents cleanup. Roots containing programs,
school data, student state or unknown entries are not treated as disposable downloads.
Uninstall also removes recognized download scratch directories within its managed
root, so an old interrupted update does not leave an otherwise uninstalled root blocked.

On published preview 25, inspect the directory before manual cleanup. If the launcher
exists, run it by its full path to distinguish a PATH issue from missing programs.
If only download scratch directories remain, removing those directories and then
the empty root allows the same installation command to run again. Do not delete
`installation/` or `student-state/` as download residue.

## Publish a version

1. Review the change and pass `bun run release:audit` and `bun run quality`.
2. Commit the complete tested source, including the MIT license, dependency patch
   and workflows. Create and push an immutable tag such as `v0.1.0-preview.31`.
3. Run **Native preview releases** on that tag with the matching version. Leave
   `publish` false for a rehearsal; enable it for an actual prerelease.
   `native_only` avoids duplicating an already-running quality check during a
   rehearsal. Enabling publication always runs every quality gate.
4. The workflow runs quality and audit, builds and tests every supported native
   target, signs manifests using the exact workflow/tag identity, and tests
   installation, update and recovery. Publication requires the complete matrix.
5. All assets upload to a draft first. Only after every upload succeeds is it made
   available as a prerelease, never as GitHub's latest stable release. A failed upload
   leaves a draft for inspection; do not overwrite a published version.
6. After publication, a disposable public-download test installs the server,
   uninstalls while keeping data, cancels a reinstall, explicitly starts afresh,
   checks the new teacher credentials, and uninstalls completely. It must pass
   before the separate job updates the small static availability index.
   If this metadata job fails, rerun that job; it never replaces signed assets.
   If its tooling needs a fix, run the corrected `publish-preview-channel.mjs`
   with the repository and existing version from `main` after the public-download
   test has passed. This repairs the availability index without rebuilding binaries.
7. Replace the short text of the new GitHub release with its notes: what changed, how to
   update and what to try in class. Write them there, not in this repository:

   ```sh
   gh release edit v0.1.0-preview.31 --notes-file notes.md
   ```

8. Ask pilot users to run `update` (or install the explicit version). After classroom
   testing, recommend it separately; publication never recommends automatically. Then point
   the installation commands of this guide to the recommended version.

## Recommend a tested preview

Run the **Recommend preview** workflow on `main`, choosing the published version
and `student`, `server`, or `both`. From a maintainer terminal:

```sh
gh workflow run recommend-preview.yml --ref main -f version=0.1.0-preview.31 -f component=both
```

Promotion requires successful native publication for the exact source,
downloads and verifies the complete signed publication, checks its protocol metadata,
and updates `preview.json` on the dedicated `marea-preview-channel` branch. It
preserves assets, tags and release notes. Recommendations are forward only and
idempotent; older protocols keep their previous recommendations.

A completed run whose only failed step in the availability job was advertising
the metadata can be recovered after its publisher and public-install test succeeded.
Failed or skipped installation tests, other failed availability steps and incomplete
runs do not qualify. The independent signature and full-asset verification still runs
before every recommendation. GitHub JSON responses have a bounded 16 MiB command
buffer to accommodate releases with both raw and compressed assets.

The metadata-only branch is maintained by the workflows, with compare-and-swap
writes and readback to prevent lost promotions. Clients fetch its small JSON file
from GitHub's static content service, without listing release assets or sharing
the REST API quota among a classroom. Do not edit it manually. No auxiliary
software release or pull request is created for promotion.

Keep published versions available for installed clients and explicit protocol
repairs. For a bad recommendation, publish and recommend a corrected preview;
restore server backups when a database rollback is needed.

The optional **Managed installation smoke** workflow exercises Windows paths,
permissions, launchers and uninstall before allocating an immutable preview tag.
It does not publish anything or replace the full native release gates.

Native validation and prerelease creation can run while the repository is private,
using the organization's GitHub Actions allowance. The one-command installers
require public release downloads; make the repository public before distributing
them to colleagues. Build artifacts retained for review expire after seven days;
published release assets are the distribution source. Installer scripts pin the bootstrap executable and signature verifier by
SHA-256. Subsequent downloads require a Sigstore signature tied to this repository,
workflow and exact tag, plus a closed per-file hash inventory. The distribution
does not extract untrusted archives or obtain commands from the school server.

The workflow signature is not macOS notarization or Windows Authenticode signing.
Operating-system protection and school application-control policies may still
require administrators to approve these preview binaries. Do not disable those
protections globally.

On Windows, student checkpoints flush the temporary file, atomically replace the
checkpoint, and flush the resulting file. This supports recovery after the client
exits or crashes. Windows does not support POSIX directory synchronization, so
checkpoint directory-entry durability across a sudden power loss is not guaranteed.
File synchronization errors remain fatal; they are never silently ignored.

To verify an existing publication without rebuilding or modifying it, run
**Native preview releases** on `main`, set its version and enable only
`verify_published`. This downloads every release asset and checks all eight
Sigstore identities, the tagged source commit, the closed file inventory and
every checksum. It does not replace the native tests required for publication.

## Ending student sessions

The server closes sessions nobody is connected to (no activity for 4 hours, or past the
8-hour sign-in cap with no live sign-in) so automatic evaluation can start, and teachers can
end one session or all listed sessions of a class from the dashboard (**Sessions** and the
attention map). Students see why their session ended and start a new one by running `marea`
again. See [Security policy](SECURITY.md#ending-student-sessions).
