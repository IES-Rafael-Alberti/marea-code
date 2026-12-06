/** Quote literals without allowing command substitution, even for unusual home directory names. */
export const shellLiteral = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;
export const powershellLiteral = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/** The plain-text activation pointer the Windows launcher reads: the active program directory. */
export const ACTIVE_POINTER = "active.txt";

export const launcherName = (selected: string): string =>
  selected === "student" ? "marea" : "marea-teacher";

export function posixLauncher(root: string, selected: string): string {
  return `#!/bin/sh
set -eu
root=${shellLiteral(root)}
active=$(sed -n 's/.*"current":"\\([^"]*\\)".*/\\1/p' "$root/programs/active.json")
case "$active" in ${selected}-*) ;; *) exit 1 ;; esac
case "$active" in *[!a-zA-Z0-9.-]*) exit 1 ;; esac
exec "$root/programs/$active/marea-install" preview run ${selected} --root "$root" -- "$@"
`;
}

/**
 * Every `<name>.ps1` Marea wrote up to preview 49, oldest first: plain, with isolated modules,
 * with portable uninstall, then with the UTF-8 byte order mark. Anything else was edited by hand.
 */
export function legacyPowershellLaunchers(root: string, selected: string): readonly string[] {
  const head = `$ErrorActionPreference = 'Stop'\n`;
  const modules = `$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')\n`;
  const activation = `$root = ${powershellLiteral(root)}
$active = (Get-Content -LiteralPath (Join-Path $root 'programs/active.json') -Raw | ConvertFrom-Json).current
if ($active -cnotmatch '^${selected}-[a-zA-Z0-9.-]+$') { throw 'Invalid activation' }
`;
  const uninstall = `if ($args.Count -gt 0 -and $args[0] -ceq 'uninstall') {
  $temp = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
  New-Item -ItemType Directory -Path $temp | Out-Null
  try {
    $copy = Join-Path $temp 'marea-install.exe'
    Copy-Item -LiteralPath (Join-Path $root "programs/$active/marea-install.exe") -Destination $copy
    & $copy preview run ${selected} --root $root -- @args
    $code = $LASTEXITCODE
  } finally { Remove-Item -LiteralPath $temp -Recurse -Force }
  exit $code
}
`;
  const run = `& (Join-Path $root "programs/$active/marea-install.exe") preview run ${selected} --root $root -- @args
exit $LASTEXITCODE
`;
  return [
    head + activation + run,
    head + modules + activation + run,
    head + modules + activation + uninstall + run,
    `\uFEFF${head}${modules}${activation}${uninstall}${run}`,
  ];
}

/** The `.cmd` written up to preview 49: it started the PowerShell launcher next to it. */
export const legacyWindowsCommand = (selected: string): string =>
  `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0${launcherName(selected)}.ps1" %*\r\n`;

/**
 * Runs the active release with cmd.exe only, so PowerShell's script policy never applies. The file
 * is ASCII and finds the installation from its own folder, so non-ASCII homes need no code page.
 * cmd.exe rereads a running batch file at its last offset: when an update replaces the legacy
 * `.cmd` while it waits for Marea, that offset lands exactly on a line that exits with its code.
 * Each program line ends the script itself, so nothing is read after uninstall removes this file.
 */
export function windowsLauncher(selected: string): string {
  const jump = "@goto marea_run\r\n";
  const header = "@rem Marea launcher";
  const padding = legacyWindowsCommand(selected).length - header.length - jump.length - 2;
  const program = `preview run ${selected} --root "%MAREA_ROOT%" -- %*`;
  const findstr = '"%SystemRoot%\\System32\\findstr.exe"';
  const pattern = `${selected}-[0-9a-zA-Z.-]*`;
  return [
    `${header}${" ".repeat(padding)}`,
    jump.trimEnd(),
    "@exit /b %ERRORLEVEL%",
    ":marea_run",
    "@echo off",
    "setlocal DisableDelayedExpansion",
    'for %%I in ("%~dp0..") do set "MAREA_ROOT=%%~fI"',
    `set "MAREA_POINTER=%MAREA_ROOT%\\programs\\${ACTIVE_POINTER}"`,
    'set "MAREA_ACTIVE="',
    'if exist "%MAREA_POINTER%" set /p MAREA_ACTIVE=<"%MAREA_POINTER%"',
    "if not defined MAREA_ACTIVE goto marea_invalid",
    // findstr cannot open non-ASCII paths itself, so cmd.exe opens the pointer for it. The pointer
    // holds exactly one line: a numbered second line, even a blank one, is rejected, and that
    // single line must be a release of this component.
    `${findstr} /n "^" <"%MAREA_POINTER%" | ${findstr} /b /c:"2:" >nul && goto marea_invalid`,
    `${findstr} /r /x /c:"${pattern}" <"%MAREA_POINTER%" >nul || goto marea_invalid`,
    'set "MAREA_PROGRAM=%MAREA_ROOT%\\programs\\%MAREA_ACTIVE%\\marea-install.exe"',
    'if not exist "%MAREA_PROGRAM%" goto marea_invalid',
    'if "%~1"=="uninstall" goto marea_uninstall',
    // A plain `exit /b` would end cmd /c with 0; `call` reads the program's exit code afterwards.
    `"%MAREA_PROGRAM%" ${program} & call exit /b %%ERRORLEVEL%%`,
    ":marea_uninstall",
    "rem Windows cannot remove a running program, so uninstall runs from a temporary copy.",
    'set "MAREA_COPY=%TEMP%\\marea-%RANDOM%%RANDOM%%RANDOM%"',
    'md "%MAREA_COPY%" || exit /b 1',
    'copy /b /y "%MAREA_PROGRAM%" "%MAREA_COPY%\\marea-install.exe" >nul || (rd /s /q "%MAREA_COPY%" & exit /b 1)',
    // Uninstall removes this file. A batch file that disappears fails on its next read, so
    // `(goto)` first leaves it; the rest of the line still runs. `call` saves uninstall's exit
    // code as soon as it returns, before the best-effort removal of the copy, and reports it.
    // Leaving the file also ends `setlocal`, so a calling cmd.exe session keeps that variable.
    `"%MAREA_COPY%\\marea-install.exe" ${program} & (goto) 2>nul & call set "MAREA_UNINSTALL_CODE=%%ERRORLEVEL%%" & rd /s /q "%MAREA_COPY%" 2>nul & call "%SystemRoot%\\System32\\cmd.exe" /d /c exit %%MAREA_UNINSTALL_CODE%%`,
    ":marea_invalid",
    "echo Marea no encuentra su programa activo. Vuelve a ejecutar el instalador. 1>&2",
    "exit /b 1",
    "",
  ].join("\r\n");
}

/** `marea-report "what happened"` is `marea report "what happened"`, beside the `marea` launcher. */
export const REPORT_LAUNCHER = "marea-report";

export const posixReportLauncher = (): string =>
  `#!/bin/sh\nexec "$(dirname "$0")/marea" report "$@"\n`;

/** Without `call`, cmd.exe hands over to `marea.cmd`, which ends with Marea's exit code. */
export const windowsReportLauncher = (): string => `@echo off\r\n"%~dp0marea.cmd" report %*\r\n`;
