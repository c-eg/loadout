import { constants } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  readlink,
  rename,
  symlink,
  unlink,
} from "node:fs/promises";
import { retryOnTransientLock } from "./transient-lock-retry";

export type RenameOverwriteMode = "replace" | "forbid";

export interface AtomicRenameOptions {
  overwrite: RenameOverwriteMode;
  retryDelaysMs?: readonly number[];
  renameFn?: (from: string, to: string) => Promise<void>;
  pathExistsFn?: (path: string) => Promise<boolean>;
  delayFn?: (ms: number) => Promise<void>;
}

async function defaultPathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

// A plain rename can replace a file that has turned up at the new name, or a
// link outside Windows. A folder can't replace one outside Windows either.
async function renameWithoutReplacing(from: string, to: string): Promise<void> {
  const entry = await lstat(from);
  if (entry.isFile()) {
    await link(from, to).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST" || error.code === "ENOENT") throw error;
      // Not every filesystem has hard links.
      return copyFile(from, to, constants.COPYFILE_EXCL);
    });
    return unlink(from);
  }
  if (process.platform === "win32") {
    // Nothing here refuses by itself, so look at the last moment.
    if (await defaultPathExists(to))
      throw Object.assign(new Error(`EEXIST: ${to} already exists.`), {
        code: "EEXIST",
      });
    return rename(from, to);
  }
  if (!entry.isSymbolicLink()) return rename(from, to);
  await symlink(await readlink(from), to);
  return unlink(from);
}

export async function renameWithTransientLockRetry(
  from: string,
  to: string,
  options: AtomicRenameOptions
): Promise<void> {
  const renameFn =
    options.renameFn ??
    (options.overwrite === "forbid" ? renameWithoutReplacing : rename);
  const pathExistsFn = options.pathExistsFn ?? defaultPathExists;

  await retryOnTransientLock(() => renameFn(from, to), {
    retryDelaysMs: options.retryDelaysMs,
    delayFn: options.delayFn,
    shouldRetry: async () =>
      options.overwrite !== "forbid" || !(await pathExistsFn(to)),
  });
}
