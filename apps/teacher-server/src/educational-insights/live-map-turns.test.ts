import { describe, it, expect, vi } from "vitest";
import * as z from "zod";
import { fixture } from "./insights.fixture.js";
import { teacher, NOW } from "../../test-support/evaluation-fixture.js";

describe("attention map turns", () => {
  const GREEN = { state: "green", reason: "Progress", confidence: "high" };
  /** Connects synthetic runs and records which one each analysis is about. */
  function classroom(...initial: string[]) {
    const f = fixture();
    const map = f.service.map;
    const connected = new Set<string>();
    const order: string[] = [];
    let elapsed = 0;
    f.progress.configure("class:one", { map: true, adaptive: false }, "initial");
    const join = (runId: string) => {
      f.database.execute(
        "INSERT OR IGNORE INTO marea_runs (id,student_id,class_id,snapshot_id,client_session_id,project_display_name,state,opened_at) SELECT ?1,student_id,class_id,snapshot_id,'client:' || ?1,'Project','active',opened_at FROM marea_runs WHERE id = 'run:a'",
        [runId],
      );
      f.database.execute(
        "INSERT INTO marea_active_runs VALUES (?1,'s1','class:one','Project',?2,?2,2,0)",
        [runId, NOW],
      );
      f.database.execute("DELETE FROM marea_run_events WHERE run_id = ?1", [runId]);
      f.database.execute(
        "INSERT INTO marea_run_events VALUES ('event:' || ?1,?1,1,?2,'student-message',?3)",
        [runId, NOW, JSON.stringify(runId)],
      );
      connected.add(runId);
    };
    for (const runId of initial) join(runId);
    const generate = vi
      .spyOn(f.service.inference, "generate")
      .mockImplementation((_r, _a, _s, material, schema) => {
        order.push(z.object({ events: z.string() }).parse(material).events.replaceAll('"', ""));
        return outcome().then((value) => schema.parse(value));
      });
    let outcome = (): Promise<object> => Promise.resolve(GREEN);
    const show = (visible: boolean) => map.read(teacher, "class:one", "viewer", visible);
    const wait = (milliseconds: number) => {
      elapsed += milliseconds;
      f.now(new Date(Date.parse(NOW) + elapsed).toISOString());
      for (const runId of connected) map.heartbeat(runId);
    };
    const turn = async (result = () => Promise.resolve<object>(GREEN)) => {
      outcome = result;
      wait(30000);
      show(true);
      await map.tick();
    };
    return { map, connected, order, generate, join, show, wait, turn };
  }

  it.each(["late result", "rejection"])(
    "keeps the turn of an analysis cancelled by hiding the map (%s)",
    async (ending) => {
      const c = classroom("run:a", "run:b", "run:c");
      await c.turn();
      const pending = Promise.withResolvers<object>();
      const cancelled = c.turn(() => pending.promise);
      c.show(false);
      expect(c.generate.mock.lastCall?.[5]?.aborted).toBe(true);
      if (ending === "rejection") pending.reject(new Error("aborted"));
      else pending.resolve(GREEN);
      await cancelled;
      expect([...c.map.diagnoses.keys()]).toEqual(["run:a"]);
      c.wait(29999);
      c.show(true);
      await c.map.tick();
      expect(c.order).toEqual(["run:a", "run:b"]);
      await c.turn();
      await c.turn();
      expect(c.order).toEqual(["run:a", "run:b", "run:b", "run:c"]);
    },
  );

  it("keeps the turn of a cancelled repeat analysis", async () => {
    const c = classroom("run:a", "run:b");
    await c.turn();
    await c.turn();
    const pending = Promise.withResolvers<object>();
    const cancelled = c.turn(() => pending.promise);
    c.show(false);
    pending.reject(new Error("aborted"));
    await cancelled;
    await c.turn();
    await c.turn();
    expect(c.order).toEqual(["run:a", "run:b", "run:a", "run:a", "run:b"]);
  });

  it("analyzes a student who joins behind the current turn before anyone repeats", async () => {
    const c = classroom("run:a", "run:c", "run:d");
    await c.turn();
    await c.turn();
    c.join("run:b");
    for (let index = 0; index < 3; index++) await c.turn();
    expect(c.order).toEqual(["run:a", "run:c", "run:b", "run:d", "run:a"]);
  });

  it("analyzes a student who reconnects after losing their diagnosis before anyone repeats", async () => {
    const c = classroom("run:a", "run:b", "run:c");
    await c.turn();
    c.connected.delete("run:a");
    for (let index = 0; index < 10; index++) await c.turn();
    expect(c.map.diagnoses.has("run:a")).toBe(false);
    c.connected.add("run:a");
    await c.turn();
    expect(c.order.slice(-2)).toEqual(["run:b", "run:a"]);
  });

  it("analyzes the others before repeating a failed analysis", async () => {
    const c = classroom("run:a", "run:b", "run:c");
    await c.turn(() => Promise.reject(new Error("offline")));
    expect(c.map.diagnoses.get("run:a")?.error).toBe(true);
    for (let index = 0; index < 3; index++) await c.turn();
    expect(c.order).toEqual(["run:a", "run:b", "run:c", "run:a"]);
  });

  it("leaves nobody out over several laps when students join in the middle of one", async () => {
    const c = classroom("run:b", "run:d", "run:e");
    for (let index = 0; index < 4; index++) await c.turn();
    c.join("run:a");
    c.join("run:f");
    for (let index = 0; index < 10; index++) await c.turn();
    const lap = ["run:a", "run:f", "run:d", "run:e", "run:b"];
    expect(c.order).toEqual(["run:b", "run:d", "run:e", "run:b", ...lap, ...lap]);
  });
});
