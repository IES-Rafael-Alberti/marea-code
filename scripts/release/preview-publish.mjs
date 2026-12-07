import {
  findCandidates,
  includeSignatureTool,
  preparePreviewPublication,
} from "./preview-publish.ts";
import { githubReleasePorts, uploadPreviewRelease } from "./release-upload.ts";
import process from "node:process";
import { setTimeout } from "node:timers/promises";

const [action, ...args] = process.argv.slice(2);
if (action === "include-tool" && args.length === 3) includeSignatureTool(...args);
else if (action === "prepare" && args.length === 4)
  preparePreviewPublication(findCandidates(args[0]), ...args.slice(1));
else if (action === "upload" && args.length === 4) {
  const [publication, repository, version, notes] = args;
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error("GH_TOKEN is required to upload a release");
  const sleep = (milliseconds) => setTimeout(milliseconds);
  const log = (line) => process.stdout.write(`${line}\n`);
  await uploadPreviewRelease(
    { ...githubReleasePorts(repository, token, globalThis.fetch, sleep, log), sleep, log },
    publication,
    version,
    notes,
  );
} else
  throw new Error(
    "Use include-tool <candidate> <cosign> <license>, prepare <candidates> <output> <repository> <version> or upload <publication> <repository> <version> <notes>",
  );
