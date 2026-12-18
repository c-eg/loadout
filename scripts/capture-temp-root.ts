import { mkdir, mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/**
 * Creates `root` one folder at a time and lists the folders this call
 * created, innermost first. Folders that already existed, or that another
 * process created first, are left out.
 */
async function createRoot(root: string) {
  const folders = [];
  for (
    let folder = root;
    dirname(folder) !== folder;
    folder = dirname(folder)
  ) {
    folders.unshift(folder);
  }
  const created = [];
  for (const folder of folders) {
    try {
      await mkdir(folder);
      created.unshift(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
  }
  return created;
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
