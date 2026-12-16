import {
  CLASS_CONFIGURATION_REQUIRED_HEADER,
  ENROLLMENT_REFUSAL_HEADER,
  EnrollmentRefusalSchema,
  RUN_CLOSED_REASON_HEADER,
  RUN_CONTINUED_ELSEWHERE_HEADER,
  ServerCloseReasonSchema,
  type EnrollmentRefusal,
  type ServerCloseReason,
} from "@marea/protocol";

export class StudentHttpError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;
  constructor(
    status: number,
    code: string,
    retryable: boolean,
    readonly classConfigurationRequired = false,
    /** Why the server closed the run, when it said so; older servers never do. */
    readonly runClosedReason?: ServerCloseReason | undefined,
    /** The student went on with the run at another computer, which owns it now. */
    readonly continuedElsewhere = false,
    /** Why the server refused to create the account; older servers never say. */
    readonly enrollmentRefusal?: EnrollmentRefusal | undefined,
  ) {
    super("The Marea teacher server rejected the request.");
    this.name = "StudentHttpError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/** Reads the optional run.unavailable and enrolment hints; older servers send none. */
export function httpErrorFromResponse(
  status: number,
  error: { readonly code: string; readonly retryable: boolean },
  headers: Headers,
): StudentHttpError {
  const unavailable = error.code === "run.unavailable";
  return new StudentHttpError(
    status,
    error.code,
    error.retryable,
    unavailable && headers.get(CLASS_CONFIGURATION_REQUIRED_HEADER) === "true",
    unavailable
      ? ServerCloseReasonSchema.safeParse(headers.get(RUN_CLOSED_REASON_HEADER)).data
      : undefined,
    unavailable && headers.get(RUN_CONTINUED_ELSEWHERE_HEADER) === "true",
    error.code === "request.invalid"
      ? EnrollmentRefusalSchema.safeParse(headers.get(ENROLLMENT_REFUSAL_HEADER)).data
      : undefined,
  );
}
