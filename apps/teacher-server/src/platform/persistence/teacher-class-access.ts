import type { SqliteApplicationDatabase } from "@marea/sqlite-storage";

import { TeacherDomainError } from "../../identity/errors.js";
import { activeGovernanceMembership } from "./governance-access-sql.js";

/**
 * Who may decide how students get into a class: a teacher with an active membership in it.
 * Answers whether the class is adopted by a center, and refuses anyone who does not teach it.
 * School account rules and the class invitation code share this authority.
 */
export function teacherClassAccess(
  database: Pick<SqliteApplicationDatabase, "readOne">,
  teacherId: string,
  classId: string,
): boolean {
  const row = database.readOne(
    `SELECT EXISTS (SELECT 1 FROM marea_governance_classes governed
        WHERE governed.class_id = membership.class_id) AS governed
      FROM marea_users users
      JOIN marea_teacher_classes membership ON membership.teacher_id = users.id
      WHERE users.id = ?1 AND membership.class_id = ?2 AND users.role = 'teacher'
        AND ${activeGovernanceMembership("users.id", "membership.class_id", "'teacher'")}`,
    [teacherId, classId],
  );
  if (row === undefined) throw new TeacherDomainError("dashboard.forbidden");
  return Number(row.governed) === 1;
}
