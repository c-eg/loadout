import type { CoreEngine } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

// A restart should not repeat a revision alert or reset a run of failures.
export function openScheduledAlertsFile(
  path: string,
  save: (write: () => Promise<void>) => Promise<void>
): CoreEngine["recordCheckAlerts"] {
  const announced = new Set<string>();
  let failures = 0;
  let loaded: Promise<void> | undefined;
  async function load() {
    const saved = await readJsonFile<
      { failures: number; announced: string[] } | undefined
    >(path, undefined);
    if (!saved) return;
    if (Number.isSafeInteger(saved.failures) && saved.failures >= 0)
      failures = saved.failures;
    if (Array.isArray(saved.announced))
      for (const key of saved.announced)
        if (typeof key === "string") announced.add(key);
  }

  return async (outcome, pending) => {
    await (loaded ??= load().catch(() => {}));
    const previous = failures;
    if (outcome === "failure") failures = Math.min(3, failures + 1);
    if (outcome === "success") failures = 0;
    const before = announced.size;
    for (const { name, source, availableCommitSha } of pending) {
      if (availableCommitSha)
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
