import { ENROLLMENT_REFUSAL_HEADER } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { httpErrorFromResponse } from "./http-error.js";

describe("enrolment refusal hints", () => {
  it.each([
    ["request.invalid", "code-invalid", "code-invalid"],
    ["request.invalid", "code-exhausted", "code-exhausted"],
    ["request.invalid", "login-taken", "login-taken"],
    ["request.invalid", "unknown-reason", undefined],
    ["request.invalid", null, undefined],
    ["run.unavailable", "login-taken", undefined],
  ])("reads %s with the hint %s", (code, hint, expected) => {
    const headers = new Headers(hint === null ? {} : { [ENROLLMENT_REFUSAL_HEADER]: hint });
    const error = httpErrorFromResponse(409, { code, retryable: false }, headers);
    expect(error.enrollmentRefusal).toBe(expected);
    expect(error).toMatchObject({ status: 409, code, retryable: false });
  });
});
