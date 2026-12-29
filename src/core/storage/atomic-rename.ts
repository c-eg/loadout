import {
  link,
  lstat,
  readlink,
  rename,
  symlink,
  unlink,
} from "node:fs/promises";
import {
  retryOnTransientLock,
  type TransientLockRetryOptions,
} from "./transient-lock-retry";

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

// Gives a file or link a second name, which fails if that name is taken.
async function nameAgain(from: string, to: string): Promise<boolean> {
  const entry = await lstat(from);

  if (entry.isFile()) {
    return link(from, to).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "EEXIST" || error.code === "ENOENT") {
          throw error;
        }

        // Not every filesystem has hard links. A plain rename moves the same
        // file, so it can stand in for one that is only locked too.
        return false;
      }
    );
  }

  if (!entry.isSymbolicLink() || process.platform === "win32") {
    return false;
  }

  await symlink(await readlink(from), to);

  return true;
}

// A plain rename can replace whatever has turned up at the new name.
async function renameWithoutReplacing(
  from: string,
  to: string,
  options: TransientLockRetryOptions
): Promise<void> {
  if (await nameAgain(from, to)) {
    return retryOnTransientLock(() => unlink(from), options);
  }

  // Nothing here refuses by itself, so look at the last moment.
  if (await defaultPathExists(to)) {
    throw Object.assign(new Error(`EEXIST: ${to} already exists.`), {
      code: "EEXIST",
    });
  }

  return rename(from, to);
}

export async function renameWithTransientLockRetry(
  from: string,
  to: string,
  options: AtomicRenameOptions
): Promise<void> {
  const { retryDelaysMs, delayFn } = options;
  const renameFn =
    options.renameFn ??
    (options.overwrite === "forbid"
      ? (a: string, b: string) =>
          renameWithoutReplacing(a, b, { retryDelaysMs, delayFn })
      : rename);
  const pathExistsFn = options.pathExistsFn ?? defaultPathExists;

  await retryOnTransientLock(() => renameFn(from, to), {
    retryDelaysMs,
    delayFn,
    shouldRetry: async () =>
      options.overwrite !== "forbid" || !(await pathExistsFn(to)),
  });
}

// Moves whatever is at a path to a name nothing else uses. In one step, so it
// can't take a file that was saved there since.
export function moveAside(from: string, to: string): Promise<void> {
  return renameWithTransientLockRetry(from, to, { overwrite: "replace" });
}

// Moves something to where the user may have saved a file meanwhile.
export function moveBack(from: string, to: string): Promise<void> {
  return renameWithTransientLockRetry(from, to, { overwrite: "forbid" });
}
