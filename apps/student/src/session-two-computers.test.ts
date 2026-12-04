import { expect, it } from "vitest";

import type { AgentEvent } from "./contracts.js";
import { StudentHttpError } from "./http-error.js";
import { recordedHistory } from "./recorded-history.fixture.js";
import { captureRejection } from "./session-test.boundary.js";
import { FixtureAgent, FixtureServer, createFixtureController } from "./student.fixture.js";
import { classifyTurnFailure } from "./turn-failure.boundary.js";

class AnsweringAgent extends FixtureAgent {
  override async *streamMessage(
    ...[turn]: Parameters<FixtureAgent["streamMessage"]>
  ): AsyncIterable<AgentEvent> {
    await Promise.resolve();
    yield { type: "assistant-text-delta", text: `Answer to ${turn.text}` };
    yield { type: "turn-completed" };
  }
}

/** One server seen from two computers; only the last one that took the session over owns it. */
function classroom() {
  const server = new FixtureServer();
  let owner = "";
  const history = recordedHistory(server);
  const computer = (name: string) => {
    const owned = <T>(operation: () => Promise<T>): Promise<T> =>
      owner === name
        ? operation()
        : Promise.reject(
            new StudentHttpError(409, "run.unavailable", false, false, undefined, true),
          );
    const seen = Object.assign(Object.create(server) as FixtureServer, {
      appendRunEvents: (...parameters: Parameters<FixtureServer["appendRunEvents"]>) =>
        owned(() => server.appendRunEvents(...parameters)),
      closeRunAuthenticated: (...parameters: Parameters<FixtureServer["closeRunAuthenticated"]>) =>
        owned(() => server.closeRunAuthenticated(...parameters)),
      openRun: (
        token: Parameters<FixtureServer["openRun"]>[0],
        request: Parameters<FixtureServer["openRun"]>[1],
        takeOver?: boolean,
      ) => {
        if (takeOver === true) owner = name;
        return owned(() => server.openRun(token, request));
      },
    });
    let starts = 0;
    const first = createFixtureController({ agent: new AnsweringAgent(), server: seen, history });
    return {
      /** Starts Marea again with what this computer kept. */
      start: async () => {
        const f = createFixtureController({
          agent: new AnsweringAgent(),
          credentials: first.credentials,
          state: first.state,
          server: seen,
          history,
        });
        // Real identifiers never repeat between computers or starts.
        starts += 1;
        f.ids.count = (name === "school" ? 1 : 2) * 10_000 + starts * 1_000;
        await f.controller.start("Project One");
        return {
          controller: f.controller,
          localSession: f.localSession,
          ask: (id: string, text: string) =>
            f.controller.sendMessage(id, text, new AbortController().signal),
        };
      },
    };
  };
  return { server, school: computer("school"), home: computer("home") };
}

const said = (...texts: readonly string[]) =>
  texts.flatMap((text) => [
    { author: "student", text },
    { author: "marea", text: `Answer to ${text}` },
  ]);

it("follows a student from one computer to another and back", async () => {
  const { server, school, home } = classroom();
  const atSchool = await school.start();
  await atSchool.ask("message:1", "one");

  const atHome = await home.start();
  expect(atHome.controller.conversation()).toEqual(said("one"));
  await atHome.ask("message:2", "two");

  const refusal = await captureRejection(atSchool.ask("message:lost", "lost"));
  expect(classifyTurnFailure(refusal)).toMatchObject({ kind: "session-continued-elsewhere" });

  await atHome.ask("message:3", "three");
  const backAtSchool = await school.start();
  expect(backAtSchool.controller.conversation()).toEqual(said("one", "two", "three"));
  expect(await backAtSchool.controller.pendingTurn()).toBeNull();
  await backAtSchool.ask("message:4", "four");
  expect(
    [...server.events.values()].flatMap((event) =>
      event.eventType === "student-message" ? [event.content] : [],
    ),
  ).toEqual(["one", "two", "three", "four"]);
});

it.each([false, true])(
  "leaves the session open at the other computer when the first one exits (unsent events: %s)",
  async (unsent) => {
    const { server, school, home } = classroom();
    const atSchool = await school.start();
    await atSchool.ask("message:1", "one");
    const atHome = await home.start();
    if (unsent) await captureRejection(atSchool.ask("message:lost", "lost"));
    await expect(atSchool.controller.close()).resolves.toBeUndefined();
    expect(server.active).toBe(true);
    expect(server.closeCalls).toBe(0);
    expect((await atSchool.localSession.load()).run).toBeNull();
    await atHome.ask("message:2", "two");

    const again = await school.start();
    expect(again.controller.conversation()).toEqual(said("one", "two"));
  },
);
