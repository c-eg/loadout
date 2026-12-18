import { mkdir, mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Creates `root` and lists the folders this call created, innermost first.
 * Folders that already existed, or that another process created first, are
 * left out.
 */
async function createRoot(root: string) {
  const created = await mkdir(root, { recursive: true });
  if (created === undefined) {
    return [];
  }
  // Windows reports the folder with a \\?\ long-path prefix.
  const first = resolve(
    created.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "")
  );
  const nested = relative(first, root);
  if (nested.startsWith("..") || isAbsolute(nested)) {
    return [];
  }
  const segments = nested.split(sep).filter(Boolean);
  return [
    first,
    ...segments.map((_, index) => join(first, ...segments.slice(0, index + 1))),
  ].toReversed();
}

/**
 * Creates a temporary folder named `prefix` plus random characters under
 * `tempRoot`, or the OS temp folder by default. A short root such as `C:\lt`
 * keeps sample paths readable in screenshots.
 *
 * `remove` deletes that folder, then any folders created for `tempRoot` while
 * they are empty, so an existing root and anything else in it stay.
 */
export async function createTempFolder(prefix: string, tempRoot?: string) {
  const root = tempRoot === undefined ? tmpdir() : resolve(tempRoot);
  const createdRoots = tempRoot === undefined ? [] : await createRoot(root);
  const path = await mkdtemp(join(root, prefix));
  return {
    path,
    async remove() {
      await rm(path, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
      for (const folder of createdRoots) {
        try {
          await rmdir(folder);
        } catch {
          // Something else now lives here, so it is no longer ours to remove.
          return;
        }
      }
    },
  };
}
