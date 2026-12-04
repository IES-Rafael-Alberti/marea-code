import { RunIdSchema } from "@marea/protocol";
import { SqliteEvaluationRepository } from "../platform/persistence/sqlite-evaluation-repository.js";
import { reviewRequest } from "../../test-support/evaluation-fixture.js";
import { describe, expect, it, vi } from "vitest";
import {
  createEducationalMigrationCatalog,
  createProfileMigrationCatalog,
} from "@marea/sqlite-storage/catalogs";
import { EvaluationDraftSchema, StudentRunSnapshotSchema } from "@marea/protocol";
import { EVALUATION_DRAFT, NOW, teacher } from "../../test-support/evaluation-fixture.js";
import { student } from "../../test-support/teaching-integration.fixture.js";
import { renderReport } from "./service.js";
import { validateFindings } from "./report-findings.js";
import { captureEvaluationInput } from "../platform/persistence/sqlite-evaluation-input.js";

import { fixture } from "./insights.fixture.js";
import {
  adaptiveInput,
  approve,
  capture,
  enabled,
  passedAssessment,
  targetOf,
} from "./progress.fixture.js";
describe("educational persistence and authorization", () => {
  it("preserves the schema-10 migration and appends a single migration", () => {
    expect(createEducationalMigrationCatalog().slice(0, 10)).toEqual(
      createProfileMigrationCatalog(),
    );
    expect(createEducationalMigrationCatalog().at(-1)?.version).toBe(11);
  });
  it("defaults off, checks teacher membership and detects stale settings", () => {
    const f = fixture();
    expect(f.progress.settings("class:one").settings).toEqual({ map: false, adaptive: false });
    expect(() => f.service.read(student, f.query({ kind: "settings" }))).toThrow();
    expect(() =>
      f.service.read({ ...teacher, userId: "t2" }, f.query({ kind: "settings" })),
    ).toThrow();
    expect(
      f.service.read(
        teacher,
        f.query({
          kind: "configure",
          settings: { map: true, adaptive: true },
          expectedRevision: "initial",
        }),
      ),
    ).toMatchObject({ data: { settings: { map: true } } });
    expect(() =>
      f.progress.configure("class:one", { map: false, adaptive: false }, "initial"),
    ).toThrow();
  });
  it("freezes next targets, advances only once and uses reviewed memory", () => {
    const f = fixture();
    enabled(f);
    const first = capture(f);
    expect(targetOf(first)).toMatchObject({ achieved: 0, target: 1 });
    approve(f, first);
    approve(f, first);
    const next = capture(f);
    expect(targetOf(next)).toMatchObject({ achieved: 1, target: 2 });
    expect(next.snapshot.prompt.content).toContain("Practice an empty collection next.");
    expect(targetOf(first).target).toBe(1);
  });
  it("starts a new definition after criterion edits but keeps old history", () => {
    const f = fixture();
    enabled(f);
    const old = capture(f);
    approve(f, old);
    const next = capture(f, "A genuinely different criterion");
    expect(targetOf(next).key).not.toBe(targetOf(old).key);
    expect(targetOf(next).achieved).toBe(0);
    expect(f.database.readAll("SELECT * FROM marea_learning_progress")).toHaveLength(2);
  });
  it("keeps a manual level over the session it interrupted, with both reasons in the history", () => {
    const f = fixture();
    enabled(f);
    const old = capture(f);
    const state = f.progress.read("class:one", "s1");
    f.progress.adjust(
      "class:one",
      "s1",
      [targetOf(old).key],
      2,
      "Reviewed practical work",
      state.revision,
      teacher.userId,
      NOW,
    );
    approve(f, old);
    expect(targetOf(capture(f))).toMatchObject({ achieved: 2, target: 3, epoch: 1 });
    expect(
      f.database.readAll(
        "SELECT previous_level, level, reason FROM marea_learning_history ORDER BY id",
      ),
    ).toEqual([
      { previous_level: 0n, level: 2n, reason: "Reviewed practical work" },
      { previous_level: 2n, level: 2n, reason: "Observed boundary test" },
    ]);
    expect(() => {
      f.progress.adjust(
        "class:one",
        "s1",
        [targetOf(old).key],
        0,
        "Reset",
        state.revision,
        teacher.userId,
        NOW,
      );
    }).toThrow();
  });
  it("does not backfill or adapt free mode or paused classes", () => {
    const f = fixture();
    expect(capture(f).teaching?.adaptive).toBeUndefined();
    enabled(f);
    const captured = capture(f);
    const free = {
      ...captured,
      snapshot: StudentRunSnapshotSchema.parse({ ...captured.snapshot, agentMode: "free" }),
    };
    expect(f.progress.capture(free, student)).toBe(free);
    const { revision } = f.progress.settings("class:one");
    f.progress.configure("class:one", { map: false, adaptive: false }, revision);
    expect(capture(f).teaching?.adaptive).toBeUndefined();
  });
});

describe("class report lifecycle", () => {
  it("queues a frozen report and rejects other classes", () => {
    const f = fixture();
    const report = f.service.reports.generate(
      teacher,
      f.query({
        kind: "generate",
        from: "2026-01-01T00:00:00.000Z",
        to: NOW,
        locale: "es",
      }) as Extract<ReturnType<typeof f.query>, { kind: "generate" }>,
    );
    expect(report.state).toBe("queued");
    expect(report.total).toBeGreaterThan(0);
    expect(() =>
      f.service.read(
        { ...teacher, userId: "t2" },
        f.query({ kind: "report", reportId: report.id }),
      ),
    ).toThrow();
  });
  it("marks provisional evidence, calculates findings only from valid aliases and persists results", async () => {
    const f = fixture();
    vi.spyOn(f.service.inference, "generate").mockImplementation(
      (_route, _account, system, _material, schema) =>
        Promise.resolve(
          schema.parse(
            system.startsWith("Draft")
              ? EVALUATION_DRAFT
              : {
                  summary: "One group needs practice",
                  findings: [],
                  recommendation: "Practice boundaries",
                },
          ),
        ),
    );
    const q = f.query({
      kind: "generate",
      from: "2026-01-01T00:00:00.000Z",
      to: NOW,
      locale: "es",
    });
    if (q.kind !== "generate") throw new Error("query");
    const report = f.service.reports.generate(teacher, q);
    await f.service.reports.tick();
    const result = f.service.reports.read(report.id, "class:one");
    expect(result.state).toBe("complete");
    expect(result.result?.evidence[0]?.status).toBe("provisional");
    expect(f.database.readAll("SELECT * FROM marea_evaluations")).toHaveLength(0);
    expect(renderReport(result)).toContain("Provisional");
  });
  it("cancels queued work and marks outstanding jobs interrupted after restart", () => {
    const f = fixture();
    const q = f.query({
      kind: "generate",
      from: "2026-01-01T00:00:00.000Z",
      to: NOW,
      locale: "en",
    });
    if (q.kind !== "generate") throw new Error("query");
    const report = f.service.reports.generate(teacher, q);
    f.service.reports.cancel(report.id, "class:one");
    expect(f.service.reports.read(report.id, "class:one").state).toBe("cancelled");
    const retry = f.service.reports.retry(teacher, report.id, "class:one");
    f.service.recover();
    expect(f.service.reports.read(retry.id, "class:one").state).toBe("interrupted");
  });
  it("drops findings citing invented aliases and cross-mode evidence", () => {
    expect(
      validateFindings(
        {
          summary: "",
          recommendation: "",
          findings: [
            {
              title: "x",
              mode: "tutoring",
              skillIds: [],
              evaluable: ["invented"],
              affected: ["invented"],
              evidence: ["run:b"],
              explanation: "",
              recommendation: "",
            },
          ],
        },
        [
          {
            runId: "run:b",
            alias: "A001",
            mode: "free",
            skills: [],
            status: "provisional",
            evaluation: EVALUATION_DRAFT,
          },
        ],
      ),
    ).toMatchObject({ adjusted: 1, synthesis: { findings: [] } });
  });
  it("invalidates report payloads when their source is removed", () => {
    const f = fixture();
    const q = f.query({
      kind: "generate",
      from: "2026-01-01T00:00:00.000Z",
      to: NOW,
      locale: "es",
    });
    if (q.kind !== "generate") throw new Error("query");
    const r = f.service.reports.generate(teacher, q);
    f.database.execute("DELETE FROM marea_class_report_sources WHERE report_id = ?1", [r.id]);
    expect(f.service.reports.read(r.id, "class:one")).toMatchObject({
      state: "invalidated",
      result: null,
    });
    expect(
      f.database.readOne("SELECT input_json FROM marea_class_reports WHERE id = ?1", [r.id])
        ?.input_json,
    ).toBe("{}");
  });
});

it("commits reviewed progress atomically with approval and never advances on a draft", () => {
  const f = fixture();
  enabled(f);
  const captured = capture(f),
    target = targetOf(captured);
  f.database.execute("UPDATE marea_run_teaching_snapshots SET teaching_json = ?1", [
    JSON.stringify(captured.teaching),
  ]);
  f.queue();
  let fail = true;
  const repository = new SqliteEvaluationRepository(f.database, {
    manualLevels: (input) => f.progress.manualLevels(input),
    apply: (input, draft, actor, now) => {
      f.progress.apply(input, draft, actor, now);
      if (fail) throw new Error("atomic failure");
    },
  });
  const claim = repository.claim("worker:adaptive", NOW);
  if (claim === null) throw new Error("claim");
  const draft = EvaluationDraftSchema.parse({
    ...EVALUATION_DRAFT,
    criteria: [
      {
        skillId: target.skillId,
        code: target.code,
        result: "passed",
        confidence: "high",
        evidence: "Explained boundary",
        levelAttempted: target.target,
        learningNote: "Practice independently",
      },
    ],
  });
  expect(() => {
    repository.finish(
      claim,
      { ...draft, criteria: draft.criteria.map((c) => ({ ...c, levelAttempted: 4 })) },
      NOW,
    );
  }).toThrow();
  repository.finish(claim, draft, NOW);
  expect(targetOf(capture(f)).achieved).toBe(0);
  expect(repository.latest(teacher, "run:b")).not.toHaveProperty("manualLevels");
  const request = {
    identity: teacher,
    request: { ...reviewRequest(), draft },
    noticeId: "notice:adaptive",
    now: NOW,
  };
  expect(() => repository.approve(request)).toThrow("atomic failure");
  expect(targetOf(capture(f)).achieved).toBe(0);
  expect(f.database.readAll("SELECT * FROM marea_learning_history")).toHaveLength(0);
  expect(f.database.readAll("SELECT * FROM marea_teacher_notices")).toHaveLength(0);
  fail = false;
  repository.approve(request);
  repository.approve(request);
  expect(targetOf(capture(f)).achieved).toBe(1);
  expect(f.database.readAll("SELECT * FROM marea_teacher_notices")).toHaveLength(1);
});
it("tells the teacher which manual levels a draft will keep, and nothing once it is approved", () => {
  const f = fixture();
  enabled(f);
  const captured = capture(f);
  const target = targetOf(captured);
  f.database.execute("UPDATE marea_run_teaching_snapshots SET teaching_json = ?1", [
    JSON.stringify(captured.teaching),
  ]);
  f.queue();
  const repository = new SqliteEvaluationRepository(f.database, f.progress);
  const { revision } = f.progress.read("class:one", "s1");
  f.progress.adjust("class:one", "s1", [target.key], 2, "Seen", revision, teacher.userId, NOW);
  const manualLevels = [
    { skillId: target.skillId, code: target.code, statement: target.statement, level: 2 },
  ];
  expect(repository.latest(teacher, "run:b")).not.toHaveProperty("manualLevels");
  const claim = repository.claim("worker:manual", NOW);
  if (claim === null) throw new Error("claim");
  const draft = EvaluationDraftSchema.parse({
    ...EVALUATION_DRAFT,
    criteria: [passedAssessment(target)],
  });
  repository.finish(claim, draft, NOW);
  expect(repository.latest(teacher, "run:b")).toMatchObject({ state: "draft", manualLevels });
  // Without adaptive learning the server has no levels to compare.
  expect(new SqliteEvaluationRepository(f.database).latest(teacher, "run:b")).not.toHaveProperty(
    "manualLevels",
  );
  repository.approve({
    identity: teacher,
    request: { ...reviewRequest(), draft },
    noticeId: "notice:manual",
    now: NOW,
  });
  expect(repository.latest(teacher, "run:b")).not.toHaveProperty("manualLevels");
  // A new draft of the same session records nothing again, so there is nothing to tell.
  expect(f.progress.manualLevels(adaptiveInput(f, captured))).toEqual([]);
});
it("dispatches audited adjustments and returns their typed history", () => {
  const f = fixture();
  enabled(f);
  const target = targetOf(capture(f));
  const revision = f.progress.read("class:one", "s1").revision;
  const result = f.service.read(
    teacher,
    f.query({
      kind: "adjust",
      studentId: "s1",
      keys: [target.key],
      level: 4,
      reason: "Observed independently",
      expectedRevision: revision,
    }),
  );
  expect(result.data).toMatchObject({ entries: [expect.objectContaining({ level: 4 })] });
  expect(targetOf(capture(f))).toMatchObject({ achieved: 4, target: 4 });
  expect(
    f.service.read(
      teacher,
      f.query({ kind: "history", studentId: "s1", key: target.key, after: 0 }),
    ).data,
  ).toMatchObject({
    entries: [expect.objectContaining({ previousLevel: 0, level: 4, actor: teacher.userId })],
  });
  expect(() => {
    f.progress.adjust(
      "class:one",
      "s1",
      ["missing"],
      0,
      "Reset",
      f.progress.read("class:one", "s1").revision,
      teacher.userId,
      NOW,
    );
  }).toThrow("request.conflict");
});
it("skips missing teaching, nonclass identities and nonadaptive evaluation inputs", () => {
  const f = fixture();
  enabled(f);
  const captured = capture(f);
  expect(f.progress.capture(captured, teacher)).toBe(captured);
  const withoutTeaching = { snapshot: captured.snapshot, providerRoute: captured.providerRoute };
  expect(f.progress.capture(withoutTeaching, student)).toBe(withoutTeaching);
  const input = captureEvaluationInput(f.database, "run:b");
  f.progress.apply({ ...input, mode: "free" }, EVALUATION_DRAFT, teacher.userId, NOW);
  f.progress.apply({ ...input, content: null }, EVALUATION_DRAFT, teacher.userId, NOW);
  f.progress.apply(input, EVALUATION_DRAFT, teacher.userId, NOW);
  expect(f.database.readAll("SELECT * FROM marea_learning_history")).toEqual([]);
});
it("does not advance failed criteria or removed progress and rejects missing runs", () => {
  const f = fixture();
  enabled(f);
  const captured = capture(f);
  approve(f, captured, false);
  expect(targetOf(capture(f)).achieved).toBe(0);
  f.database.execute("DELETE FROM marea_learning_history");
  f.database.execute("DELETE FROM marea_learning_progress");
  approve(f, captured);
  expect(f.database.readAll("SELECT * FROM marea_learning_history")).toEqual([]);
  const input = captureEvaluationInput(f.database, "run:b");
  if (input.content === null || captured.teaching === undefined) throw new Error("input");
  const teaching = captured.teaching;
  const content = input.content;
  expect(() => {
    f.progress.apply(
      {
        ...input,
        runId: RunIdSchema.parse("missing"),
        mode: "tutoring",
        content: { ...content, teaching },
      },
      EVALUATION_DRAFT,
      teacher.userId,
      NOW,
    );
  }).toThrow("run.unavailable");
});
it("rejects missing adaptive assessments and retains a level already achieved", () => {
  const f = fixture();
  enabled(f);
  const captured = capture(f),
    target = targetOf(captured);
  const adaptive = adaptiveInput(f, captured);
  expect(() => {
    f.progress.apply(adaptive, EVALUATION_DRAFT, teacher.userId, NOW);
  }).toThrow("request.conflict");
  f.database.execute("UPDATE marea_learning_progress SET level = 1");
  const assessment = passedAssessment(target);
  f.progress.apply(
    adaptive,
    { ...EVALUATION_DRAFT, criteria: [{ ...assessment, code: "other" }, assessment] },
    teacher.userId,
    NOW,
  );
  expect(f.database.readOne("SELECT level,memory FROM marea_learning_progress")).toMatchObject({
    level: 1n,
    memory: "",
  });
});
it("defaults missing progress after concurrent deletion without retaining stale memory", () => {
  const f = fixture();
  enabled(f);
  const read = f.database.readOne.bind(f.database);
  const spy = vi
    .spyOn(f.database, "readOne")
    .mockImplementation((sql, values) =>
      sql.startsWith("SELECT level, epoch FROM") ? undefined : read(sql, values),
    );
  expect(targetOf(capture(f))).toMatchObject({ achieved: 0, epoch: 0, target: 1 });
  spy.mockRestore();
});
