import {
  CURRENT_PROTOCOL_VERSION,
  ClassInvitationResponseSchema,
  type ClassInvitationRequest,
  type ClassInvitationResponse,
} from "@marea/protocol";

import type { AuthenticatedIdentity, Clock, SecretDigest } from "../identity/contracts.js";
import { TeacherDomainError } from "../identity/errors.js";
import { generateClassInvitationCode, type RandomBytes } from "./code.js";
import type { ClassInvitationRepository } from "./contracts.js";

/** Draws before giving up; a collision in a 59-bit space is already vanishingly rare. */
const MAX_CODE_DRAWS = 8;

export interface ClassInvitationServiceDependencies {
  readonly repository: ClassInvitationRepository;
  readonly clock: Clock;
  readonly digest: SecretDigest;
  readonly randomBytes: RandomBytes;
}

type ClassInvitationChange = Exclude<ClassInvitationRequest, { kind: "class-invitation-query" }>;

function conflict(): never {
  throw new TeacherDomainError("request.conflict");
}

/**
 * Lets a class teacher show, create, enlarge, replace and disable the one invitation code students
 * of the class use to create their own accounts. The authority is the same as for the class's
 * school account rules: an active teacher membership in the class. Only classes adopted by a
 * center may have a code, since enrolment makes the student a member of the center.
 */
export class ClassInvitationService {
  readonly #dependencies: ClassInvitationServiceDependencies;

  public constructor(dependencies: ClassInvitationServiceDependencies) {
    this.#dependencies = dependencies;
  }

  public execute(
    identity: AuthenticatedIdentity,
    request: ClassInvitationRequest,
  ): ClassInvitationResponse {
    if (identity.role !== "teacher") throw new TeacherDomainError("dashboard.forbidden");
    const { repository } = this.#dependencies;
    const available =
      repository.teacherClassAccess(identity.userId, request.classId) && repository.available();
    if (request.kind !== "class-invitation-query") {
      if (!available) conflict();
      this.change(identity.userId, request);
    }
    return ClassInvitationResponseSchema.parse({
      kind: "class-invitation",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      requestId: request.requestId,
      classId: request.classId,
      available,
      invitation: available ? (repository.read(request.classId) ?? null) : null,
    });
  }

  private change(teacherId: string, request: ClassInvitationChange): void {
    const { repository } = this.#dependencies;
    const change = { teacherId, classId: request.classId, now: this.#dependencies.clock.now() };
    const changed =
      request.kind === "class-invitation-disable"
        ? repository.disable(change)
        : request.kind === "class-invitation-capacity"
          ? repository.setCapacity({ ...change, capacity: request.capacity })
          : this.open({
              ...change,
              capacity: request.capacity,
              replace: request.kind === "class-invitation-rotate",
            });
    if (!changed) conflict();
  }

  /** A replaced code stops working at once; the new one starts with no enrolments. */
  private open(input: {
    readonly teacherId: string;
    readonly classId: string;
    readonly now: string;
    readonly capacity: number;
    readonly replace: boolean;
  }): boolean {
    for (let draw = 0; draw < MAX_CODE_DRAWS; draw += 1) {
      const code = generateClassInvitationCode(this.#dependencies.randomBytes);
      const outcome = this.#dependencies.repository.open({
        ...input,
        code,
        codeHash: this.#dependencies.digest.digest(code),
      });
      if (outcome !== "taken") return outcome === "opened";
    }
    throw new Error("No unused class invitation code could be drawn.");
  }
}
