import { EventIdSchema } from "@marea/protocol";

export type MareaCommandKind = "help" | "invalid" | "version" | "feedback" | "logout" | "report";

/** Which command the arguments ask for; null opens a conversation. */
export function commandKind(arguments_: readonly string[]): MareaCommandKind | null {
  if (arguments_.length === 0 || (arguments_.length === 1 && arguments_[0] === "--no-mouse"))
    return null;
  if (arguments_[0] === "report") return "report";
  if (
    arguments_[0] === "feedback" &&
    (arguments_.length === 1 ||
      (arguments_.length === 3 &&
        arguments_[1] === "--ack" &&
        EventIdSchema.safeParse(arguments_[2]).success))
  )
    return "feedback";
  if (arguments_.length === 1 && arguments_[0] === "logout") return "logout";
  if (arguments_.length === 1 && (arguments_[0] === "--help" || arguments_[0] === "-h")) {
    return "help";
  }
  if (arguments_.length === 1 && (arguments_[0] === "--version" || arguments_[0] === "-v")) {
    return "version";
  }
  return "invalid";
}
