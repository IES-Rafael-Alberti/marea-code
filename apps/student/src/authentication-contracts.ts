import type { ExternalAuthProvider, IdentityProviderId, InvitationCode } from "@marea/protocol";

export type AuthenticationInput =
  | {
      readonly kind: "enroll";
      readonly invitationCode: InvitationCode;
      readonly displayName: string;
      readonly login: string;
      readonly password: string;
    }
  | {
      readonly kind: "login";
      readonly login: string;
      readonly password: string;
    }
  | {
      readonly kind: "external";
      readonly providerId: IdentityProviderId;
    };

export type AuthenticationReason = "missing" | "rejected";

/** Sign-in methods the teacher server offers besides its own accounts. */
export interface AuthenticationOptions {
  readonly providers: readonly ExternalAuthProvider[];
}

export interface SelectableClass {
  readonly classId: string;
  readonly displayName: string;
}

/** The authorization response a provider sends back to the student's own machine. */
export interface ExternalAuthorizationCallback {
  readonly code: string;
  readonly state: string;
}

/**
 * Receives a provider's authorization response on a loopback address of this machine.
 * `start` receives the loopback redirect and returns the provider page the student opens.
 */
export interface ExternalAuthorization {
  authorize(
    start: (
      redirectUri: string,
    ) => Promise<string | { readonly authorizationUrl: string; readonly expiresAt: string }>,
  ): Promise<ExternalAuthorizationCallback>;
}
