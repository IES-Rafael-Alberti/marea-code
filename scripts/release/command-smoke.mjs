import assert from "node:assert/strict";
import process from "node:process";
import console from "node:console";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setInterval } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ProjectCommands } from "../../apps/student/src/project-commands.ts";

const windows = process.platform === "win32";
const never = () => new globalThis.AbortController().signal;
const script = fileURLToPath(import.meta.url);
// Each program rewrites its file while it runs, so a file that stops changing proves it ended.
const beat = `"${process.execPath}" "${script}"`;

async function until(condition, problem, milliseconds = 10_000) {
  const deadline = Date.now() + milliseconds;
  while (!(await condition())) {
    assert.ok(Date.now() < deadline, problem);
    await delay(50);
  }
}
function beats(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}
async function assertBeating(path, expected) {
  if (expected) await until(() => beats(path) !== "", `${path} never started`);
  const before = beats(path);
  await delay(1_000);
  assert.equal(beats(path) !== before, expected, `${path} running: expected ${expected}`);
}

if (process.argv[2] === "beat") {
  const path = process.argv[3];
  console.log("listening");
  setInterval(() => writeFileSync(path, String(Date.now())), 50);
} else if (process.argv[2] === "host") {
  // Stands for Marea: starts a background program and waits to be killed without any cleanup.
  const commands = new ProjectCommands(process.cwd());
  await commands.run({ command: `${beat} beat orphan`, background: true }, never());
  writeFileSync("host-ready", "");
  setInterval(() => undefined, 1_000);
} else {
  const root = mkdtempSync(join(tmpdir(), "marea-native-command-"));
  const commands = new ProjectCommands(root);
  const run = async (command, background = false, signal = never()) =>
    JSON.parse(await commands.run({ command, background }, signal));
  try {
    const result = await run(
      windows ? "echo native-command & exit /b 7" : "printf native-command; exit 7",
    );
    assert.equal(result.exitCode, 7);
    assert.equal(result.output.trim(), "native-command");
    assert.equal(result.stopped, false);

    const cancel = async (command, path) => {
      const abort = new globalThis.AbortController();
      const running = run(command, false, abort.signal);
      await assertBeating(join(root, path), true);
      const cancelledAt = Date.now();
      abort.abort();
      assert.equal((await running).stopped, true);
      assert.ok(Date.now() - cancelledAt < 4_000, `${path} did not free the turn promptly`);
      await assertBeating(join(root, path), false);
    };
    await cancel(`${beat} beat cancelled`, "cancelled");
    // The detached program outlives its own parent and keeps the output open.
    await cancel(
      windows
        ? `start /b "" ${beat} beat detached & ping -n 31 127.0.0.1 >nul`
        : `${beat} beat detached & sleep 30`,
      "detached",
    );

    const server = await run(`${beat} beat server`, true);
    assert.equal(server.running, true);
    assert.match(server.output, /listening/);
    await assertBeating(join(root, "server"), true);
    assert.equal(JSON.parse(await commands.stop(server.program)).stopped, true);
    await assertBeating(join(root, "server"), false);

    // Launched the way a model may insist on: the turn must go on by itself.
    const detachedAt = Date.now();
    const launched = await run(
      windows ? `start /b "" ${beat} beat launched` : `${beat} beat launched &`,
    );
    assert.ok(Date.now() - detachedAt < 10_000, "A detached server held the turn");
    assert.equal(launched.running, true);
    await assertBeating(join(root, "launched"), true);
    await commands.close();
    await assertBeating(join(root, "launched"), false);

    if (windows) {
      // Even when Marea is killed, Windows ends what it left in the background.
      const host = spawn(process.execPath, [script, "host"], { cwd: root, stdio: "inherit" });
      await until(() => existsSync(join(root, "host-ready")), "The host did not start", 20_000);
      await assertBeating(join(root, "orphan"), true);
      host.kill("SIGKILL");
      await delay(500);
      await assertBeating(join(root, "orphan"), false);
    }
  } finally {
    await commands.close();
    await delay(200);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  console.log("Native commands, background programs and process-tree cancellation passed.");
}
