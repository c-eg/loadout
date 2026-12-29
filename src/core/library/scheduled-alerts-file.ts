import { z } from "zod";
import type { CheckReport, CompletedUpdateCheck, CoreEngine } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import { reachedAny } from "./update-progress";

const scheduledAlertsSchema = z.object({
  failures: z.int().nonnegative().catch(0),
  announced: z.array(z.unknown()).catch([]),
});

function skillsFoundBy(
  result: CheckReport["result"]
): CompletedUpdateCheck["skills"] {
  if (result.kind === "completed") {
    return result.skills;
  }

  return result.state?.interruption?.skills ?? [];
}

/** Saves announced revisions and consecutive failures across restarts. */
export function openScheduledAlertsFile(
  path: string,
  save: (write: () => Promise<void>) => Promise<void>
): CoreEngine["recordCheckAlerts"] {
  const announced = new Set<string>();
  let failures = 0;
  let loaded: Promise<void> | undefined;

  async function load() {
    const saved = await readJsonFile(path, scheduledAlertsSchema, {
      failures: 0,
      announced: [],
    });
    failures = saved.failures;

    for (const key of saved.announced) {
      if (typeof key === "string") {
        announced.add(key);
      }
    }
  }

  return async ({ trigger, result, shown }) => {
    await (loaded ??= load().catch(() => {}));
    const previous = failures;
    // Only scheduled checks count. A failure someone joined by hand is theirs.
    const succeeded = result.kind === "completed" && reachedAny(result);

    if (succeeded && trigger !== "manual") {
      failures = 0;
    }

    if (!succeeded && trigger === "scheduled") {
      failures = Math.min(3, failures + 1);
    }

    const before = announced.size;
    const found = shown ? skillsFoundBy(result) : [];

    for (const { name, source, availableCommitSha } of found) {
      if (availableCommitSha) {
        announced.add(
          JSON.stringify([
            name,
            source.repository,
            source.branch,
            source.path,
            availableCommitSha,
          ])
        );
      }
    }

    const newlyAvailable = announced.size - before;

    if (previous !== failures || newlyAvailable) {
      // Retain session suppression if the cache cannot be written.
      await save(() =>
        writeJsonFileAtomically(path, { failures, announced: [...announced] })
      ).catch(() => {});
    }

    return { thirdFailure: previous === 2 && failures === 3, newlyAvailable };
  };
}
