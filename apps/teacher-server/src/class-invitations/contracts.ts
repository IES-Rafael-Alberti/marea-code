/** A class's shared invitation code as the teacher sees it. */
export interface StoredClassInvitation {
  readonly code: string;
  readonly capacity: number;
  readonly used: number;
  readonly updatedAt: string;
}

interface ClassInvitationChange {
  readonly teacherId: string;
  readonly classId: string;
  readonly now: string;
}

export interface ClassInvitationOpening extends ClassInvitationChange {
  readonly code: string;
  /** The digest single-use invitations are stored by, so a new code never equals one of them. */
  readonly codeHash: string;
  readonly capacity: number;
  /** Replaces the active code; otherwise the class must have none. */
  readonly replace: boolean;
}

export interface ClassInvitationRepository {
  /** Whether this teacher's class is adopted by a center; refuses anyone who does not teach it. */
  teacherClassAccess(teacherId: string, classId: string): boolean;
  /** Schema 21 stores class invitation codes. */
  available(): boolean;
  read(classId: string): StoredClassInvitation | undefined;
  /** "taken" when the code is already used by any invitation; the caller draws another. */
  open(input: ClassInvitationOpening): "opened" | "conflict" | "taken";
  /** False without an active code or below the enrolments already made. */
  setCapacity(input: ClassInvitationChange & { readonly capacity: number }): boolean;
  /** False without an active code. */
  disable(input: ClassInvitationChange): boolean;
}
