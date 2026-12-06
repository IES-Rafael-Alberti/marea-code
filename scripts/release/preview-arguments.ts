import { previewVersion } from "./preview-channel.js";

/** The launcher request: `preview <action> <component> [flags] -- <forwarded>`. */
export interface PreviewRequest {
  action: string;
  readonly flags: Map<string, string>;
  readonly forwarded: readonly string[];
}

/** `status` and `update [--version X]` given after the launcher name become the action. */
export function applyForwardedAction(request: PreviewRequest): void {
  if (["status", "--status"].includes(String(request.forwarded[0]))) request.action = "status";
  if (!["update", "--update"].includes(String(request.forwarded[0]))) return;
  request.action = "update";
  const options = request.forwarded.slice(1);
  if (options.length === 0) return;
  if (options.length !== 2 || options[0] !== "--version")
    throw new Error("Use update [--version X.Y.Z-preview.N]");
  request.flags.set("--version", previewVersion.parse(options[1]));
}

/** Writes the launcher's help when the forwarded arguments ask for it. */
export function printedHelp(
  forwarded: readonly string[],
  write: (text: string) => unknown,
): boolean {
  if (!forwarded.includes("--help") && !forwarded.includes("-h")) return false;
  write(
    "Marea preview: --version, status, update [--version X.Y.Z-preview.N], uninstall [--yes] [--purge-data], report [message] (student), report [--day YYYY-MM-DD] [message] (server). Start with --server <http(s)://host:port> (student) or --allow-http (server).\n",
  );
  return true;
}
