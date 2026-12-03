import { randomUUID } from "node:crypto";
import { LEVELS_REDUCED_REASON, type LearningTarget } from "@marea/protocol";
import type { SqliteApplicationDatabase } from "@marea/sqlite-storage";

import { rowText } from "../platform/persistence/row-parser.boundary.js";
import type { TeachingSnapshotContent } from "../teaching/configuration/configuration-schema.js";
import { digest } from "./digest.js";

export type CriterionDefinition = Pick<
  LearningTarget,
  "key" | "skillId" | "code" | "statement" | "levels"
>;

const DEFAULT_LEVELS = [
  "Completar la tarea con guía paso a paso",
  "Completar la tarea con ayuda parcial",
  "Resolver de forma autónoma y justificar las decisiones",
  "Transferir el aprendizaje a una situación nueva",
];

/** Every criterion of the session's didactic skills, keyed by its frozen definition. */
export function definitions(teaching: TeachingSnapshotContent): CriterionDefinition[] {
  return teaching.didacticSkills.flatMap((skill) =>
    skill.criteria.map((criterion) => {
      const levels = [...(criterion.levels ?? DEFAULT_LEVELS)];
      return {
        key: digest(JSON.stringify([skill.id, criterion.code, criterion.statement, levels])),
        skillId: skill.id,
        code: criterion.code,
        statement: criterion.statement,
        levels,
      };
    }),
  );
}

/**
 * The student's progress in a criterion, with its number of levels as `maximum`. A criterion whose
 * levels were edited is still the same one, so its latest progress is found under either definition.
 */
export function storedProgress(
  database: SqliteApplicationDatabase,
  classId: string,
  studentId: string,
  definition: CriterionDefinition,
) {
  return database.readOne(
    `SELECT *, json_array_length(definition_json, '$.levels') AS maximum
      FROM marea_learning_progress
      WHERE class_id = ?1 AND student_id = ?2 AND (criterion_key = ?3 OR (
        json_extract(definition_json, '$.skillId') = ?4 AND
        json_extract(definition_json, '$.code') = ?5 AND
        json_extract(definition_json, '$.statement') = ?6))
      ORDER BY criterion_key = ?3 DESC, rowid DESC LIMIT 1`,
    [classId, studentId, definition.key, definition.skillId, definition.code, definition.statement],
  );
}

/**
 * Starts a new criterion at level 0. When only the levels of the skill changed, the student keeps
 * their progress, notes and history, and a level above the new maximum becomes that maximum.
 */
export function adoptDefinition(
  database: SqliteApplicationDatabase,
  classId: string,
  studentId: string,
  definition: CriterionDefinition,
  now: string,
): void {
  const row = storedProgress(database, classId, studentId, definition);
  if (row === undefined) {
    database.execute(
      "INSERT INTO marea_learning_progress (class_id,student_id,criterion_key,definition_json,level,epoch,revision) VALUES (?1, ?2, ?3, ?4, 0, 0, ?5)",
      [classId, studentId, definition.key, JSON.stringify(definition), randomUUID()],
    );
    return;
  }
  const previousKey = rowText(row, "criterion_key");
  if (previousKey === definition.key) return;
  const previous = Number(row.level);
  const level = Math.min(previous, definition.levels.length);
  database.execute(
    "UPDATE marea_learning_progress SET criterion_key = ?4, definition_json = ?5, level = ?6, revision = ?7 WHERE class_id = ?1 AND student_id = ?2 AND criterion_key = ?3",
    [
      classId,
      studentId,
      previousKey,
      definition.key,
      JSON.stringify(definition),
      level,
      randomUUID(),
    ],
  );
  database.execute(
    "UPDATE marea_learning_history SET criterion_key = ?4 WHERE class_id = ?1 AND student_id = ?2 AND criterion_key = ?3",
    [classId, studentId, previousKey, definition.key],
  );
  if (level === previous) return;
  database.execute(
    "INSERT INTO marea_learning_history (class_id, student_id, criterion_key, previous_level, level, reason, actor, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'marea', ?7)",
    [classId, studentId, definition.key, previous, level, LEVELS_REDUCED_REASON, now],
  );
}
