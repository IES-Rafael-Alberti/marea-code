import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createProductionStudentApplication } from "./composition.js";
import * as bridge from "./deepagents-runtime.boundary.js";
import { ProjectCommands } from "./project-commands.js";
import { StartupFixtureAgent } from "./startup.fixture.js";
import { FixtureInterface } from "./student.fixture.js";

it("shares the session's commands with the tutor and the screen, and ends them with Marea", async () => {
  const root = await mkdtemp(join(tmpdir(), "marea-command-composition-"));
  const projectRoot = join(root, "project");
  await mkdir(projectRoot);
  let tools: bridge.DeepAgentsStudentRuntimeOptions["commandTools"];
  const factory = vi
    .spyOn(bridge, "createDeepAgentsStudentRuntime")
    .mockImplementation((options) => {
      tools = options.commandTools;
      const agent = new StartupFixtureAgent();
      return Object.assign(agent, { resumeQuestions: agent.streamStartup.bind(agent) });
    });
  const read = vi.spyOn(ProjectCommands.prototype, "read");
  const kill = vi.spyOn(ProjectCommands.prototype, "kill");
  const before = process.listeners("exit");
  const studentInterface = Object.assign(new FixtureInterface(), { showPrograms: vi.fn() });
  try {
    const application = await createProductionStudentApplication({
      clientVersion: "1.0.0",
      projectRoot,
      serverUrl: "https://teacher.example",
      stateDirectory: join(root, "state"),
      studentInterface,
    });
    expect(tools?.map((tool) => tool.name)).toEqual(["marea_read_command", "marea_stop_command"]);
    expect(await tools?.[0]?.execute({ program: "program-0" })).toContain("No program");
    const commands = read.mock.contexts[0];
    if (!(commands instanceof ProjectCommands)) throw new Error("The tools use no commands.");
    const started = await commands.run(
      { command: "touch here; sleep 60 & true", background: false },
      new AbortController().signal,
    );
    expect(started).toContain('"running":true');
    await access(join(projectRoot, "here"));
    expect(studentInterface.showPrograms).toHaveBeenLastCalledWith(1);
    application.dispose();
    await vi.waitFor(() => {
      expect(studentInterface.showPrograms).toHaveBeenLastCalledWith(0);
      expect(process.listeners("exit")).toEqual(before);
    });

    const abrupt = await createProductionStudentApplication({
      clientVersion: "1.0.0",
      projectRoot,
      serverUrl: "https://teacher.example",
      stateDirectory: join(root, "abrupt-state"),
      studentInterface: new FixtureInterface(),
    });
    expect(kill).not.toHaveBeenCalled();
    process.listeners("exit").find((listener) => !before.includes(listener))?.(0);
    expect(kill).toHaveBeenCalledOnce();
    abrupt.dispose();
  } finally {
    for (const spy of [factory, read, kill]) spy.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
