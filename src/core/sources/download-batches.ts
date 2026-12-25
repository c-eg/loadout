import { GitHubRateLimitError } from "../library/github-allowance-file";
import { SourceUnavailableError } from "./source-adapter";

const maxConcurrentDownloads = 6;

// A missing file must not hide a later limit or interruption from another
// request already in flight.
async function findInterruption(pending: Promise<unknown>[]) {
  const failures = (await Promise.allSettled(pending)).filter(
    (item) => item.status === "rejected"
  );
  return (
    failures.find(({ reason }) => reason instanceof GitHubRateLimitError) ??
    failures.find(({ reason }) => !(reason instanceof SourceUnavailableError))
  );
}

export async function downloadInBatches<T, R>(
  queue: T[],
  download: (item: T) => Promise<R>,
  mode: "check" | "manual" = "manual"
): Promise<R[]> {
  const results: R[] = [];
  // Discovery may enqueue more folders while the current batch is running.
  for (let start = 0; start < queue.length;) {
    const batch = queue.slice(start, start + maxConcurrentDownloads);
    start += batch.length;
    const pending = batch.map(download);
    try {
      results.push(...(await Promise.all(pending)));
    } catch (error) {
      const interruption =
        mode === "check" ? await findInterruption(pending) : undefined;
      throw interruption ? interruption.reason : error;
    }
  }
  return results;
}
