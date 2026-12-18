import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Lists the folders mkdir would create for `folder`, innermost first. */
function missingFolders(folder: string) {
  const missing = [];
  for (let current = folder; !existsSync(current); current = dirname(current)) {
    missing.push(current);
  }
  return missing;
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
  const createdRoots = missingFolders(root);
  await mkdir(root, { recursive: true });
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
