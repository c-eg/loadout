import { lstat, rename } from "node:fs/promises";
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

export async function renameWithTransientLockRetry(
  from: string,
  to: string,
  options: AtomicRenameOptions
): Promise<void> {
  const renameFn = options.renameFn ?? rename;
  const pathExistsFn = options.pathExistsFn ?? defaultPathExists;

  await retryOnTransientLock(() => renameFn(from, to), {
    retryDelaysMs: options.retryDelaysMs,
    delayFn: options.delayFn,
    shouldRetry: async () =>
      options.overwrite !== "forbid" || !(await pathExistsFn(to)),
  });
}
