import type { SqliteApplicationDatabase } from "@marea/sqlite-storage";

import type {
  ClassInvitationOpening,
  ClassInvitationRepository,
  StoredClassInvitation,
} from "../../class-invitations/contracts.js";
import { rowInteger, rowText } from "./row-parser.boundary.js";
import { teacherClassAccess } from "./teacher-class-access.js";

/** Schema 21 stores the shared invitation code of each class. */
export function hasClassInvitationCodes(
  database: Pick<SqliteApplicationDatabase, "readOne">,
): boolean {
  return (
    database.readOne(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'marea_class_invitation_codes'",
    ) !== undefined
  );
}

/**
 * Codes stay readable so the teacher can always see the current one. Replaced and disabled codes
 * stay as inactive rows, so the same code is never handed out twice. Authorship follows the
 * school account rules: who created the code and who changed it last, without an audit trail.
 */
export class SqliteClassInvitationRepository implements ClassInvitationRepository {
  readonly #database: SqliteApplicationDatabase;

  public constructor(database: SqliteApplicationDatabase) {
    this.#database = database;
  }

  public teacherClassAccess(teacherId: string, classId: string): boolean {
    return teacherClassAccess(this.#database, teacherId, classId);
  }

  public available(): boolean {
    return hasClassInvitationCodes(this.#database);
  }

  public read(classId: string): StoredClassInvitation | undefined {
    const row = this.#database.readOne(
      `SELECT code, capacity, used, updated_at FROM marea_class_invitation_codes
        WHERE class_id = ?1 AND active = 1`,
      [classId],
    );
    return row === undefined
      ? undefined
      : {
          code: rowText(row, "code"),
          capacity: rowInteger(row, "capacity"),
          used: rowInteger(row, "used"),
          updatedAt: rowText(row, "updated_at"),
        };
  }

  public open(input: ClassInvitationOpening): "opened" | "conflict" | "taken" {
    return this.#database.transaction(() => {
      if ((this.read(input.classId) !== undefined) !== input.replace) return "conflict";
      if (
        this.#database.readOne(
          `SELECT 1 FROM marea_class_invitation_codes WHERE code = ?1
            UNION ALL SELECT 1 FROM marea_invitations WHERE code_hash = ?2`,
          [input.code, input.codeHash],
        ) !== undefined
      )
        return "taken";
      this.deactivate(input);
      this.#database.execute(
        `INSERT INTO marea_class_invitation_codes
          (code, class_id, capacity, used, active, created_by, created_at, updated_by, updated_at)
          VALUES (?1, ?2, ?3, 0, 1, ?4, ?5, ?4, ?5)`,
        [input.code, input.classId, input.capacity, input.teacherId, input.now],
      );
      return "opened";
    });
  }

  public setCapacity(input: {
    readonly teacherId: string;
    readonly classId: string;
    readonly now: string;
    readonly capacity: number;
  }): boolean {
    return (
      this.#database.readAll(
        `UPDATE marea_class_invitation_codes SET capacity = ?2, updated_by = ?3, updated_at = ?4
          WHERE class_id = ?1 AND active = 1 AND used <= ?2 RETURNING code`,
        [input.classId, input.capacity, input.teacherId, input.now],
      ).length === 1
    );
  }

  public disable(input: {
    readonly teacherId: string;
    readonly classId: string;
    readonly now: string;
  }): boolean {
    return this.deactivate(input);
  }

  private deactivate(input: {
    readonly teacherId: string;
    readonly classId: string;
    readonly now: string;
  }): boolean {
    return (
      this.#database.readAll(
        `UPDATE marea_class_invitation_codes SET active = 0, updated_by = ?2, updated_at = ?3
          WHERE class_id = ?1 AND active = 1 RETURNING code`,
        [input.classId, input.teacherId, input.now],
      ).length === 1
    );
  }
}
