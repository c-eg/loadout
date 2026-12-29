import { mkdir, mkdtemp, rm, rmdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/**
 * Returns false when the folder already exists, such as from another process.
 * Drive and share roots refuse mkdir with EPERM rather than EEXIST, so any
 * failure on an existing folder counts.
 */
async function makeFolder(folder: string) {
  try {
    await mkdir(folder);

    return true;
  } catch (error) {
    const existing = await stat(folder).then(
      (stats) => stats.isDirectory(),
      () => false
    );

    if (existing) {
      return false;
    }

    throw error;
  }
}

/**
 * Creates `root` one folder at a time and lists the folders this call
 * created, innermost first. Parents are created only when missing, so walking
 * up never goes past an existing folder such as a share root. A filesystem
 * root is never created here; mkdtemp reports one that is missing.
 */
async function createRoot(root: string): Promise<string[]> {
  const parent = dirname(root);

  if (parent === root) {
    return [];
  }

  try {
    return (await makeFolder(root)) ? [root] : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }

    const created = await createRoot(parent);

    return (await makeFolder(root)) ? [root, ...created] : created;
  }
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
