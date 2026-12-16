import type { EnrollmentRefusal, PrincipalRole } from "@marea/protocol";
import type { SqliteApplicationDatabase, SqliteRow } from "@marea/sqlite-storage";

import type {
  AuthenticatedIdentity,
  EnrollmentResult,
  IdentityRepository,
  PreparedIdentityBootstrap,
  StoredCredential,
  StudentClassChoice,
} from "../../identity/contracts.js";
import { rowNullableText, rowText } from "./row-parser.boundary.js";
import { activeGovernanceAccount, activeStudentClass } from "./governance-access-sql.js";
import { TeacherDomainError } from "../../identity/errors.js";
import { projectNewGovernedIdentity } from "./governance-identity-projection.js";
import { hasClassScopedSessions, readStudentClasses } from "./student-classes.js";
import { hasClassInvitationCodes } from "./sqlite-class-invitation-repository.js";

const READ_CREDENTIAL = `SELECT id, password_hash, role, display_name, class_id
  FROM marea_users WHERE login = ?1 AND ${activeGovernanceAccount("marea_users.id")}`;
const LIVE_SESSION = `FROM marea_auth_sessions sessions
  JOIN marea_users users ON users.id = sessions.user_id
  WHERE sessions.token_hash = ?1 AND sessions.revoked_at IS NULL AND sessions.expires_at > ?2
    AND ${activeGovernanceAccount("users.id")}`;
/** Absolute session limit from issue time, in the same ISO-8601 UTC form as stored timestamps. */
const SESSION_LIFETIME_LIMIT = "strftime('%Y-%m-%dT%H:%M:%fZ', issued_at, ?6)";
const READ_SESSION = `SELECT users.id, users.role, users.display_name, users.class_id ${LIVE_SESSION}`;
/** A student session acts only for its own class, and only while the student may act for it. */
const READ_CLASS_SCOPED_SESSION = `SELECT users.id, users.role, users.display_name,
    CASE WHEN users.role = 'student' THEN sessions.class_id ELSE users.class_id END AS class_id
  ${LIVE_SESSION}
    AND (sessions.class_id IS NULL OR ${activeStudentClass("users.id", "sessions.class_id")})`;

type EnrollmentInput = Parameters<IdentityRepository["consumeInvitation"]>[0];

function refused(reason: EnrollmentRefusal): EnrollmentResult {
  return { enrolled: false, reason };
}

function role(row: SqliteRow): PrincipalRole {
  const value = rowText(row, "role");
  if (value !== "student" && value !== "teacher") {
    throw new Error("Stored teacher data is invalid.");
  }
  return value;
}

function identity(row: SqliteRow): AuthenticatedIdentity {
  return {
    classId: rowNullableText(row, "class_id"),
    displayName: rowText(row, "display_name"),
    role: role(row),
    userId: rowText(row, "id"),
  };
}

export class SqliteIdentityRepository implements IdentityRepository {
  readonly #database: SqliteApplicationDatabase;
  #classScoped: boolean | undefined;
  #classCodes: boolean | undefined;

  public constructor(database: SqliteApplicationDatabase) {
    this.#database = database;
  }

  /** Before schema 12 a student has one class, which its account row names. */
  private classScoped(): boolean {
    this.#classScoped ??= hasClassScopedSessions(this.#database);
    return this.#classScoped;
  }

  public applyBootstrap(seed: PreparedIdentityBootstrap, createdAt: string): boolean {
    return this.#database.transaction(() => {
      if (
        this.#database.readOne("SELECT seed_id FROM marea_bootstrap_markers WHERE seed_id = ?1", [
          seed.seedId,
        ]) !== undefined
      ) {
        return false;
      }
      for (const classroom of seed.classes) {
        this.#database.execute(
          "INSERT INTO marea_classes (id, seed_key, display_name) VALUES (?1, ?2, ?3)",
          [classroom.classId, classroom.key, classroom.displayName],
        );
      }
      for (const account of seed.accounts) {
        const classId = this.classId(account.classKey);
        this.#database.execute(
          `INSERT INTO marea_users
            (id, login, password_hash, role, display_name, class_id)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
          [
            account.userId,
            account.login,
            account.passwordHash,
            account.role,
            account.displayName,
            classId,
          ],
        );
        if (account.role === "teacher" && classId !== null) {
          this.#database.execute(
            "INSERT INTO marea_teacher_classes (teacher_id, class_id) VALUES (?1, ?2)",
            [account.userId, classId],
          );
        }
        projectNewGovernedIdentity(this.#database, account.userId, createdAt);
      }
      for (const invitation of seed.invitations) {
        this.#database.execute(
          "INSERT INTO marea_invitations (code_hash, class_id) VALUES (?1, ?2)",
          [invitation.codeHash, this.requiredClassId(invitation.classKey)],
        );
      }
      this.#database.execute(
        "INSERT INTO marea_bootstrap_markers (seed_id, created_at) VALUES (?1, ?2)",
        [seed.seedId, createdAt],
      );
      return true;
    });
  }

  /**
   * A single-use invitation is looked up first, by the digest of the code as typed; otherwise the
   * code, in capitals, names a class's shared code. New class codes never equal a stored
   * single-use one. The login is only reported taken once the code is known to be usable, so it
   * cannot be probed without a working code.
   */
  public consumeInvitation(input: EnrollmentInput): EnrollmentResult {
    return this.#database.transaction(() => {
      const invitation = this.#database.readOne(
        "SELECT class_id, consumed_at FROM marea_invitations WHERE code_hash = ?1",
        [input.codeHash],
      );
      if (invitation === undefined) return this.enrollWithClassCode(input);
      if (rowNullableText(invitation, "consumed_at") !== null) return refused("code-invalid");
      if (this.loginTaken(input.login)) return refused("login-taken");
      const classId = rowText(invitation, "class_id");
      this.insertStudent(input, classId);
      this.#database.execute(
        `UPDATE marea_invitations SET consumed_at = ?2, consumed_by = ?3
          WHERE code_hash = ?1`,
        [input.codeHash, input.enrolledAt, input.userId],
      );
      return this.projectStudent(input, classId);
    });
  }

  /**
   * Runs inside the enrolment transaction, which serializes writers, so `used` can never pass
   * `capacity`; the table's CHECK constraint refuses it besides. Only a governed class enrols,
   * so the new account is an active member of it.
   */
  private enrollWithClassCode(input: EnrollmentInput): EnrollmentResult {
    this.#classCodes ??= hasClassInvitationCodes(this.#database);
    const code = this.#classCodes
      ? this.#database.readOne(
          `SELECT codes.class_id, codes.used < codes.capacity AS open
            FROM marea_class_invitation_codes codes
            JOIN marea_governance_classes governed ON governed.class_id = codes.class_id
            WHERE codes.code = ?1 AND codes.active = 1`,
          [input.classCode],
        )
      : undefined;
    if (code === undefined) return refused("code-invalid");
    if (Number(code.open) !== 1) return refused("code-exhausted");
    if (this.loginTaken(input.login)) return refused("login-taken");
    const classId = rowText(code, "class_id");
    this.insertStudent(input, classId);
    this.#database.execute(
      "UPDATE marea_class_invitation_codes SET used = used + 1 WHERE code = ?1",
      [input.classCode],
    );
    return this.projectStudent(input, classId);
  }

  private loginTaken(login: string): boolean {
    return (
      this.#database.readOne("SELECT id FROM marea_users WHERE login = ?1", [login]) !== undefined
    );
  }

  private insertStudent(input: EnrollmentInput, classId: string): void {
    this.#database.execute(
      `INSERT INTO marea_users
        (id, login, password_hash, role, display_name, class_id)
        VALUES (?1, ?2, ?3, 'student', ?4, ?5)`,
      [input.userId, input.login, input.passwordHash, input.displayName, classId],
    );
  }

  /** The new student becomes an active member of a governed class. */
  private projectStudent(input: EnrollmentInput, classId: string): EnrollmentResult {
    projectNewGovernedIdentity(this.#database, input.userId, input.enrolledAt);
    return {
      enrolled: true,
      identity: {
        classId,
        displayName: input.displayName,
        role: "student",
        userId: input.userId,
      },
    };
  }

  public createSession(input: {
    readonly classId?: string | null;
    readonly expectedPasswordHash?: string;
    readonly expiresAt: string;
    readonly issuedAt: string;
    readonly sessionId: string;
    readonly tokenHash: string;
    readonly userId: string;
  }): void {
    this.#database.transaction(() => {
      const denied = this.#database.readOne(
        `SELECT user_id FROM marea_governance_accounts WHERE user_id = ?1 AND state <> 'active'
          UNION ALL SELECT id FROM marea_users WHERE id = ?1 AND ?2 IS NOT NULL AND password_hash <> ?2`,
        [input.userId, input.expectedPasswordHash ?? null],
      );
      if (denied !== undefined) throw new TeacherDomainError("auth.invalid");
      const values = [
        input.sessionId,
        input.userId,
        input.tokenHash,
        input.issuedAt,
        input.expiresAt,
      ];
      if (this.classScoped())
        this.#database.execute(
          `INSERT INTO marea_auth_sessions
          (id, user_id, token_hash, issued_at, expires_at, class_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
          [...values, input.classId ?? null],
        );
      else
        this.#database.execute(
          `INSERT INTO marea_auth_sessions
          (id, user_id, token_hash, issued_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)`,
          values,
        );
    });
  }

  public findCredential(login: string): StoredCredential | undefined {
    const row = this.#database.readOne(READ_CREDENTIAL, [login]);
    return row === undefined
      ? undefined
      : { ...identity(row), passwordHash: rowText(row, "password_hash") };
  }

  public resolveSession(tokenHash: string, now: string): AuthenticatedIdentity | undefined {
    // Dashboard HTTP activity and live checks share this authentication boundary.
    // A single guarded update cannot revive an expired or revoked teacher session.
    this.#database.execute(
      `UPDATE marea_auth_sessions
        SET expires_at = min(strftime('%Y-%m-%dT%H:%M:%fZ', ?2, '+30 minutes'),
          strftime('%Y-%m-%dT%H:%M:%fZ', issued_at, '+8 hours'))
        WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2
          AND expires_at < min(strftime('%Y-%m-%dT%H:%M:%fZ', ?2, '+30 minutes'),
            strftime('%Y-%m-%dT%H:%M:%fZ', issued_at, '+8 hours'))
          AND EXISTS (SELECT 1 FROM marea_users users
            WHERE users.id = marea_auth_sessions.user_id AND users.role = 'teacher'
              AND ${activeGovernanceAccount("users.id")})`,
      [tokenHash, now],
    );
    const row = this.#database.readOne(
      this.classScoped() ? READ_CLASS_SCOPED_SESSION : READ_SESSION,
      [tokenHash, now],
    );
    return row === undefined ? undefined : identity(row);
  }

  public selectSessionClass(
    tokenHash: string,
    classId: string,
    now: string,
  ): AuthenticatedIdentity | undefined {
    if (!this.classScoped()) return undefined;
    return this.#database.transaction(() => {
      const bound = this.#database.readAll(
        `UPDATE marea_auth_sessions SET class_id = ?3
          WHERE token_hash = ?1 AND class_id IS NULL AND revoked_at IS NULL AND expires_at > ?2
            AND EXISTS (SELECT 1 FROM marea_users users
              WHERE users.id = marea_auth_sessions.user_id AND users.role = 'student'
                AND ${activeStudentClass("users.id", "?3")})
          RETURNING id`,
        [tokenHash, now, classId],
      );
      return bound.length === 0 ? undefined : this.resolveSession(tokenHash, now);
    });
  }

  public studentClasses(userId: string): readonly StudentClassChoice[] {
    return readStudentClasses(this.#database, userId);
  }

  public extendSessionForRunActivity(input: {
    readonly activitySince: string;
    readonly expiresAt: string;
    readonly maxLifetimeSeconds: number;
    readonly now: string;
    readonly runId: string;
    readonly tokenHash: string;
  }): string | undefined {
    const parameters = [
      input.tokenHash,
      input.now,
      input.runId,
      input.activitySince,
      input.expiresAt,
      `+${String(input.maxLifetimeSeconds)} seconds`,
    ];
    // Presence carries a run lease rather than an account bearer token. Only a
    // current lease of this active run may advance its server activity clock.
    this.#database.execute(
      `UPDATE marea_active_runs SET last_activity_at = max(last_activity_at, ?2)
        WHERE run_id = ?3 AND EXISTS (
          SELECT 1 FROM marea_run_leases leases JOIN marea_runs runs ON runs.id = leases.run_id
          WHERE leases.token_hash = ?1 AND leases.run_id = ?3
            AND leases.revoked_at IS NULL AND leases.expires_at > ?2
            AND runs.state = 'active'
            AND ${activeStudentClass("runs.student_id", "runs.class_id")})`,
      [input.tokenHash, input.now, input.runId],
    );
    // One statement: a concurrent revocation or expiry can never be overwritten.
    const extended = this.#database.readAll(
      `UPDATE marea_auth_sessions
          SET expires_at = min(?5, ${SESSION_LIFETIME_LIMIT})
        WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2
          AND min(?5, ${SESSION_LIFETIME_LIMIT}) > expires_at
          AND EXISTS (SELECT 1 FROM marea_users users
            WHERE users.id = marea_auth_sessions.user_id AND users.role = 'student'
              AND ${activeGovernanceAccount("users.id")})
          AND EXISTS (SELECT 1 FROM marea_active_runs active
            JOIN marea_runs runs ON runs.id = active.run_id
            WHERE active.run_id = ?3 AND runs.state = 'active'
              AND runs.student_id = marea_auth_sessions.user_id
              AND active.last_activity_at >= ?4)
        RETURNING expires_at`,
      parameters,
    );
    const [row = this.extendOwnerSessionForPresence(parameters)] = extended;
    return row === undefined ? undefined : rowText(row, "expires_at");
  }

  /**
   * Presence carries the run lease, so it slides the session the run owner most recently signed
   * in with for the run's class, while that session is still live. Older sessions of the same
   * student, for example on another classroom computer, are left to lapse, also after the newest
   * one is revoked or has expired.
   */
  private extendOwnerSessionForPresence(parameters: readonly string[]): SqliteRow | undefined {
    const sameClass = this.classScoped() ? "AND sessions.class_id = runs.class_id" : "";
    // One statement: a concurrent revocation or expiry can never be overwritten.
    const [row] = this.#database.readAll(
      `UPDATE marea_auth_sessions
          SET expires_at = min(?5, ${SESSION_LIFETIME_LIMIT})
        WHERE revoked_at IS NULL AND expires_at > ?2
          AND min(?5, ${SESSION_LIFETIME_LIMIT}) > expires_at
          AND id = (SELECT sessions.id FROM marea_run_leases leases
            JOIN marea_runs runs ON runs.id = leases.run_id
            JOIN marea_users users ON users.id = runs.student_id AND users.role = 'student'
            JOIN marea_auth_sessions sessions ON sessions.user_id = runs.student_id
            WHERE leases.token_hash = ?1 AND leases.run_id = ?3
              AND leases.revoked_at IS NULL AND leases.expires_at > ?2
              AND runs.state = 'active' ${sameClass}
              AND ${activeStudentClass("runs.student_id", "runs.class_id")}
            ORDER BY sessions.issued_at DESC, sessions.id DESC LIMIT 1)
        RETURNING expires_at`,
      parameters,
    );
    return row;
  }

  public revokeSession(tokenHash: string, revokedAt: string): boolean {
    return this.#database.transaction(() => {
      const active = this.#database.readOne(
        "SELECT id FROM marea_auth_sessions WHERE token_hash = ?1 AND revoked_at IS NULL",
        [tokenHash],
      );
      if (active === undefined) {
        return false;
      }
      this.#database.execute(
        "UPDATE marea_auth_sessions SET revoked_at = ?2 WHERE token_hash = ?1",
        [tokenHash, revokedAt],
      );
      return true;
    });
  }

  private classId(classKey: string | null): string | null {
    return classKey === null ? null : this.requiredClassId(classKey);
  }

  private requiredClassId(classKey: string): string {
    const row = this.#database.readOne("SELECT id FROM marea_classes WHERE seed_key = ?1", [
      classKey,
    ]);
    if (row === undefined) {
      throw new Error("Bootstrap class reference is invalid.");
    }
    return rowText(row, "id");
  }
}
