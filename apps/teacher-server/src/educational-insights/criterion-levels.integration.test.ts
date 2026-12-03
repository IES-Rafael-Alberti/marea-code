import { describe, expect, it } from "vitest";
import { NOW, teacher } from "../../test-support/evaluation-fixture.js";
import { fixture } from "./insights.fixture.js";
import { approve, capture, enabled, targetOf } from "./progress.fixture.js";

type Fixture = ReturnType<typeof fixture>;
const levels = (count: number) => Array.from({ length: count }, (_, i) => `L${String(i + 1)}`);
const open = (f: Fixture, list: readonly string[] | null, statement = "Validate boundaries") =>
  capture(f, "", [{ code: "C1", statement, levels: list }]);
const setup = () => {
  const f = fixture();
  enabled(f);
  return f;
};
const adjust = (f: Fixture, key: string, level: number) => {
  const { revision } = f.progress.read("class:one", "s1");
  f.progress.adjust("class:one", "s1", [key], level, "Reviewed", revision, teacher.userId, NOW);
};
/** The stored form of a captured criterion. */
const definition = (
  { key, skillId, code, statement, levels: list }: ReturnType<typeof targetOf>,
  change = {},
) => JSON.stringify({ key, skillId, code, statement, levels: list, ...change });
const history = (f: Fixture) =>
  f.database
    .readAll(
      "SELECT criterion_key, previous_level, level, reason, actor, run_id, created_at FROM marea_learning_history ORDER BY id",
    )
    .map((row) => ({
      ...row,
      previous_level: Number(row.previous_level),
      level: Number(row.level),
    }));

describe("criteria with their own number of levels", () => {
  it.each([1, 3, 6, 256])("works towards and consolidates %i levels", (count) => {
    const f = setup();
    const first = open(f, levels(count));
    expect(targetOf(first)).toMatchObject({ achieved: 0, target: 1, levels: levels(count) });
    expect(first.snapshot.prompt.content).toContain("/C1: L1\n");
    adjust(f, targetOf(first).key, count - 1);
    const last = open(f, levels(count));
    expect(targetOf(last)).toMatchObject({ achieved: count - 1, target: count });
    expect(last.snapshot.prompt.content).toContain(`/C1: L${String(count)}\n`);
    approve(f, last);
    const done = open(f, levels(count));
    expect(targetOf(done)).toMatchObject({ achieved: count, target: count });
    expect(done.snapshot.prompt.content).not.toContain("/C1: L");
  });

  it("rejects a manual level above the criterion's maximum", () => {
    const f = setup();
    const { key } = targetOf(open(f, levels(3)));
    expect(() => {
      adjust(f, key, 4);
    }).toThrow("request.conflict");
    expect(history(f)).toEqual([]);
    adjust(f, key, 3);
    expect(targetOf(open(f, levels(3))).achieved).toBe(3);
  });
});

describe("a skill that changes its levels", () => {
  it("lowers a level above the new maximum, keeps notes and history, and records the change", () => {
    const f = setup();
    const old = open(f, levels(6));
    approve(f, old);
    adjust(f, targetOf(old).key, 5);
    const next = open(f, levels(4));
    const { key } = targetOf(next);
    expect(key).not.toBe(targetOf(old).key);
    expect(targetOf(next)).toMatchObject({ achieved: 4, target: 4, epoch: 1, levels: levels(4) });
    expect(next.snapshot.prompt.content).toContain("Practice an empty collection next.");
    expect(f.progress.read("class:one", "s1").entries).toMatchObject([
      { key, level: 4, levels: levels(4) },
    ]);
    expect(history(f)).toMatchObject([
      { criterion_key: key, previous_level: 0, level: 1, run_id: "run:b" },
      { criterion_key: key, previous_level: 1, level: 5, reason: "Reviewed" },
      {
        criterion_key: key,
        previous_level: 5,
        level: 4,
        reason: "levels-reduced",
        actor: "marea",
        run_id: null,
        created_at: NOW,
      },
    ]);
    // Opening again with the same definition changes nothing.
    const { revision } = f.progress.read("class:one", "s1");
    open(f, levels(4));
    expect(f.progress.read("class:one", "s1").revision).toBe(revision);
    expect(history(f)).toHaveLength(3);
  });

  it.each([
    ["adds levels", 4, 6, 4, 5],
    ["removes levels the student had not reached", 6, 4, 2, 3],
    ["removes exactly the levels above the student's", 6, 4, 4, 4],
  ])("keeps the level when it %s", (_, before, after, achieved, target) => {
    const f = setup();
    adjust(f, targetOf(open(f, levels(before))).key, achieved);
    const { revision } = f.progress.read("class:one", "s1");
    expect(targetOf(open(f, levels(after)))).toMatchObject({ achieved, target });
    expect(f.progress.read("class:one", "s1").revision).not.toBe(revision);
    expect(history(f)).toHaveLength(1);
  });

  it("keeps the level when only the text of a level changes, from the standard levels too", () => {
    const f = setup();
    adjust(f, targetOf(open(f, null)).key, 2);
    expect(targetOf(open(f, levels(4))).achieved).toBe(2);
    expect(targetOf(open(f, ["L1", "L2", "L3 corrected", "L4"])).achieved).toBe(2);
    expect(f.database.readAll("SELECT * FROM marea_learning_progress")).toHaveLength(1);
  });

  it("moves only that student's progress in that criterion", () => {
    const f = setup();
    const criteria = (count: number) =>
      (["C1", "C2"] as const).map((code) => ({
        code,
        statement: "Same statement",
        levels: levels(code === "C1" ? count : 6),
      }));
    const [first, second] = capture(f, "", criteria(6)).teaching?.adaptive?.targets ?? [];
    if (first === undefined || second === undefined) throw new Error("targets");
    // The same criterion of another student, and another skill with the same code and statement.
    f.database.execute(
      "INSERT INTO marea_users SELECT 's-other', 's-other', password_hash, role, display_name, class_id FROM marea_users WHERE id = 's1'",
    );
    for (const [student, key, stored] of [
      ["s-other", first.key, definition(first)],
      ["s1", "other-skill", definition(first, { skillId: "marea/other" })],
    ] as const)
      f.database.execute(
        "INSERT INTO marea_learning_progress (class_id, student_id, criterion_key, definition_json, level, epoch, revision) VALUES ('class:one', ?1, ?2, ?3, 6, 0, 'r')",
        [student, key, stored],
      );
    f.database.execute(
      "INSERT INTO marea_learning_history (class_id, student_id, criterion_key, previous_level, level, reason, actor, created_at) VALUES ('class:one', 's-other', ?1, 0, 6, 'Reviewed', 't1', 'now')",
      [first.key],
    );
    for (const key of [first.key, second.key]) adjust(f, key, 6);
    const targets = capture(f, "", criteria(4)).teaching?.adaptive?.targets ?? [];
    expect(targets).toMatchObject([
      { code: "C1", achieved: 4 },
      { code: "C2", achieved: 6, key: second.key },
    ]);
    const rows = f.database
      .readAll(
        "SELECT student_id, criterion_key, level FROM marea_learning_progress ORDER BY student_id, rowid",
      )
      .map((row) => [row.student_id, row.criterion_key, Number(row.level)]);
    expect(rows).toEqual([
      ["s-other", first.key, 6],
      ["s1", targets[0]?.key, 4],
      ["s1", second.key, 6],
      ["s1", "other-skill", 6],
    ]);
    expect(
      f.database.readAll(
        "SELECT criterion_key FROM marea_learning_history WHERE student_id = 's-other'",
      ),
    ).toEqual([{ criterion_key: first.key }]);
  });

  it("uses the exact definition, then the latest, when earlier versions left several", () => {
    const f = setup();
    const target = targetOf(open(f, levels(2)));
    const insert = (key: string, count: number, level: number) => {
      f.database.execute(
        "INSERT INTO marea_learning_progress (class_id, student_id, criterion_key, definition_json, level, epoch, revision) VALUES ('class:one', 's1', ?1, ?2, ?3, 0, 'r')",
        [key, definition(target, { levels: levels(count) }), level],
      );
    };
    insert("z-older", 5, 1);
    insert("a-latest", 5, 3);
    expect(targetOf(open(f, levels(2))).achieved).toBe(0);
    expect(targetOf(open(f, levels(7))).achieved).toBe(3);
  });
});

describe("a session opened before the skill changed its levels", () => {
  it("still applies its approval to the same criterion, once", () => {
    const f = setup();
    const old = open(f, levels(6));
    const { key } = targetOf(open(f, levels(4)));
    approve(f, old);
    approve(f, old);
    expect(targetOf(open(f, levels(4))).achieved).toBe(1);
    expect(history(f)).toMatchObject([{ criterion_key: key, previous_level: 0, level: 1 }]);
  });

  it("never raises the level above the new maximum", () => {
    const f = setup();
    adjust(f, targetOf(open(f, levels(6))).key, 4);
    const old = open(f, levels(6));
    expect(targetOf(old).target).toBe(5);
    open(f, levels(4));
    approve(f, old);
    expect(targetOf(open(f, levels(4)))).toMatchObject({ achieved: 4, target: 4 });
    expect(open(f, levels(4)).snapshot.prompt.content).toContain(
      "Practice an empty collection next.",
    );
  });
});
