import { ModelStreamError, type MareaModelGateway } from "@marea/deepagents-adapter";
import { LARGE_MESSAGES_CAPABILITY, LEGACY_MESSAGE_CHARACTERS } from "@marea/protocol";

export interface CapabilityAwareGateway extends MareaModelGateway {
  /** Called once the server says which capabilities it supports. */
  readonly reportCapabilities: (all: readonly string[]) => void;
}

/**
 * Model messages have no fixed size, but servers older than `LARGE_MESSAGES_CAPABILITY` reject
 * one over 65,536 characters. With them the request keeps failing as it always did, before
 * anything is sent; servers announcing the capability receive it whole.
 */
export function legacyMessageLimit(gateway: MareaModelGateway): CapabilityAwareGateway {
  let large = false;
  return {
    reportCapabilities: (all) => {
      large = all.includes(LARGE_MESSAGES_CAPABILITY);
    },
    stream(request, signal) {
      if (
        !large &&
        request.messages.some((message) => message.content.length > LEGACY_MESSAGE_CHARACTERS)
      ) {
        throw new ModelStreamError({
          code: "context-exceeded",
          message:
            "The full prompt exceeds the message size this server accepts. Update the server or ask your teacher to reduce the materials.",
          retryable: false,
        });
      }
      return gateway.stream(request, signal);
    },
  };
}

/** One capability report delivered to every listener, in order. */
export function reportingTo(
  ...listeners: readonly ((all: readonly string[]) => void)[]
): (all: readonly string[]) => void {
  return (all) => {
    for (const listener of listeners) listener(all);
  };
}
