import { localHttpHosts, httpConnectionUrls } from "./http-access.boundary.js";
import { join } from "node:path";
import { z } from "zod";

import {
  offerAbandonedLockRemoval,
  type LockRecoveryDependencies,
} from "../installation/abandoned-lock-recovery.js";
import { processLockRecovery } from "../installation/lock-recovery-terminal.boundary.js";
import { bunArgon2idPasswordHasher } from "../../identity/password-hasher.boundary.js";
import type { StartResult } from "../operations/contracts.js";
import {
  persistWrites,
  SERVER_LOG_DIRECTORY,
  ServerLog,
} from "../problem-bundle/server-log.boundary.js";
import { bunServe } from "./bun-serve.boundary.js";
import { startTeacherHost, type ServePort } from "./teacher-host.js";

interface SignalSource {
  on(signal: "SIGINT" | "SIGTERM", listener: () => void): unknown;
  removeListener(signal: "SIGINT" | "SIGTERM", listener: () => void): unknown;
}

export interface TeacherHostMainDependencies {
  readonly serve: ServePort;
  readonly signals: SignalSource;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly passwords: Parameters<typeof startTeacherHost>[0]["passwords"];
  readonly lockRecovery: LockRecoveryDependencies;
}

/** Exit classes of the host executable: 2 usage, 3 ownership, 5 prerequisites, 6 uncertain stop. */
const START_EXIT: Record<Extract<StartResult, { state: "failed" }>["reason"], 3 | 5> = {
  lock: 3,
  config: 5,
  release: 5,
  storage: 5,
  recovery: 5,
  index: 5,
  assets: 5,
  listen: 5,
};

export function parseHostArguments(
  argv: readonly string[],
): { readonly root: string; readonly releaseId: string; readonly allowHttp: boolean } | undefined {
  const parsed = z
    .tuple([
      z.literal("--installation"),
      z.string(),
      z.literal("--release"),
      z.string(),
      z.literal("--allow-http").optional(),
    ])
    .safeParse(argv);
  return parsed.success
    ? { root: parsed.data[1], releaseId: parsed.data[3], allowHttp: parsed.data[4] !== undefined }
    : undefined;
}

/** Starts the host, serves until SIGINT or SIGTERM, then drains and stops it. */
export async function runTeacherHost(
  argv: readonly string[],
  dependencies: TeacherHostMainDependencies,
): Promise<0 | 2 | 3 | 5 | 6> {
  const parsed = parseHostArguments(argv);
  if (parsed === undefined) {
    dependencies.stderr(
      "Usage: marea-teacher --installation <root> --release <id> [--allow-http]\n",
    );
    return 2;
  }
  const httpHosts = parsed.allowHttp ? localHttpHosts() : undefined;
  if (httpHosts !== undefined)
    dependencies.stderr(
      "HTTP LAN mode: listening on all IPv4 interfaces without transport encryption.\n",
    );
  const startup = new AbortController();
  const start = () =>
    startTeacherHost({
      startupSignal: startup.signal,
      httpHosts,
      installationRoot: parsed.root,
      releaseId: parsed.releaseId,
      serve: dependencies.serve,
      passwords: dependencies.passwords,
      onInferenceDiagnostic: (event) => {
        dependencies.stderr(JSON.stringify(event) + "\n");
      },
      onStartupDiagnostic: (diagnostic) => {
        dependencies.stderr(JSON.stringify(diagnostic) + "\n");
      },
      onSchemaMigration: (event) => {
        dependencies.stderr(JSON.stringify(event) + "\n");
      },
      onEvaluationError: () => {
        dependencies.stderr("Teacher host evaluation work failed; it will retry.\n");
      },
      onEvaluationDiagnostic: (event) => {
        dependencies.stderr(JSON.stringify({ component: "evaluation", ...event }) + "\n");
      },
    });
  // The status file reads ready before start returns, so a supervisor may signal at once: listen
  // first and drain after start instead of letting the default handler kill the process.
  const stopRequested = Promise.withResolvers<undefined>();
  const onSignal = () => {
    startup.abort();
    stopRequested.resolve(undefined);
  };
  const signals = ["SIGINT", "SIGTERM"] as const;
  for (const signal of signals) dependencies.signals.on(signal, onSignal);
  const stopListening = () => {
    for (const signal of signals) dependencies.signals.removeListener(signal, onSignal);
  };
  let host = await start();
  if (
    host.state === "failed" &&
    host.reason === "lock" &&
    (await offerAbandonedLockRemoval(parsed.root, dependencies.lockRecovery))
  )
    host = await start();
  if (host.state === "failed") {
    stopListening();
    if (host.detail !== undefined)
      dependencies.stderr(
        JSON.stringify({
          event: "teacher-host-start-failed",
          reason: host.reason,
          detail: host.detail,
        }) + "\n",
      );
    dependencies.stderr(`Teacher host did not start: ${host.reason}.\n`);
    return START_EXIT[host.reason];
  }
  const connectionUrls =
    httpHosts === undefined ? [host.url] : httpConnectionUrls(httpHosts, host.url);
  for (const [index, url] of connectionUrls.entries()) {
    if (index === 0) dependencies.stdout(`Teacher host ready at ${url}\n`);
    dependencies.stdout(`Teacher dashboard: ${url}/dashboard/\n`);
    dependencies.stdout(`Student connection: marea --server ${url}\n`);
  }
  await stopRequested.promise;
  // A terminal and its managed launcher can both deliver the same interruption.
  // Keep handling signals until draining completes, so a duplicate cannot kill cleanup.
  const stopped = await host.stop().finally(stopListening);
  if (stopped.state === "stopped") {
    dependencies.stdout("Teacher host stopped.\n");
    return 0;
  }
  dependencies.stderr(`Teacher host stop is uncertain: ${stopped.reasonCode}.\n`);
  return 6;
}

/**
 * Production wiring for the compiled `marea-teacher` executable. Everything the host writes to
 * standard error is also kept in the installation's rotated private log, which
 * `marea-teacher report` collects.
 */
export async function runTeacherHostMain(
  argv: readonly string[] = process.argv.slice(2),
  crashes: CrashSource = process,
) {
  const root = parseHostArguments(argv)?.root;
  if (root === undefined) return runWithProcessPorts(argv);
  const log = new ServerLog(join(root, SERVER_LOG_DIRECTORY));
  const stopPersisting = persistWrites(process.stderr, log);
  // Bun reports an uncaught failure natively, past `process.stderr.write`: write it here as one
  // record so the log keeps it, after any unfinished line, then exit with Bun's own code for an
  // uncaught failure.
  const report = (event: CrashEvent, error: unknown) => {
    log.flush();
    process.stderr.write(`${JSON.stringify(crashRecord(event, error))}\n`);
  };
  const crashed = {
    uncaughtException: (error: unknown) => {
      report("uncaught-error", error);
      crashes.exit(1);
    },
    unhandledRejection: (error: unknown) => {
      report("unhandled-rejection", error);
      crashes.exit(1);
    },
  };
  for (const event of CRASHES) crashes.on(event, crashed[event]);
  try {
    return await runWithProcessPorts(argv);
  } catch (error) {
    // The host failed to start or to stop: keep why while the log still listens, then fail as before.
    report("startup-failed", error);
    throw error;
  } finally {
    for (const event of CRASHES) crashes.removeListener(event, crashed[event]);
    stopPersisting();
  }
}

const CRASHES = ["uncaughtException", "unhandledRejection"] as const;

interface CrashSource {
  on(event: (typeof CRASHES)[number], listener: (error: unknown) => void): unknown;
  removeListener(event: (typeof CRASHES)[number], listener: (error: unknown) => void): unknown;
  exit(code: number): void;
}

type CrashEvent = "uncaught-error" | "unhandled-rejection" | "startup-failed";

/** One log record of a failure the host did not handle; a thrown value that is no error has no name. */
function crashRecord(event: CrashEvent, error: unknown) {
  return error instanceof Error
    ? { event, name: error.name, message: error.message, stack: error.stack ?? null }
    : { event, name: null, message: String(error), stack: null };
}

function runWithProcessPorts(argv: readonly string[]) {
  return runTeacherHost(argv, {
    serve: bunServe,
    signals: process,
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    passwords: bunArgon2idPasswordHasher,
    lockRecovery: processLockRecovery(),
  });
}
