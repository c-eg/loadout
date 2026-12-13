import { lstat, rename } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const transientLockErrorCodes = new Set(["EPERM", "EACCES", "EBUSY"]);
const defaultRetryDelaysMs = [10, 25, 50, 100, 200, 400, 800, 1000, 1000];

export type RenameOverwriteMode = "replace" | "forbid";

export interface AtomicRenameOptions {
  overwrite: RenameOverwriteMode;
  retryDelaysMs?: readonly number[];
  renameFn?: (from: string, to: string) => Promise<void>;
  pathExistsFn?: (path: string) => Promise<boolean>;
  delayFn?: (ms: number) => Promise<void>;
}

function isTransientLockError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    transientLockErrorCodes.has(error.code)
  );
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
  const retryDelaysMs = options.retryDelaysMs ?? defaultRetryDelaysMs;
  const renameFn = options.renameFn ?? rename;
  const pathExistsFn = options.pathExistsFn ?? defaultPathExists;
  const delayFn = options.delayFn ?? delay;

  for (const retryDelayMs of retryDelaysMs) {
    try {
      await renameFn(from, to);
      return;
    } catch (error) {
      const blockedByExistingDestination =
        options.overwrite === "forbid" && (await pathExistsFn(to));
      if (!isTransientLockError(error) || blockedByExistingDestination) {
        throw error;
      }
      await delayFn(retryDelayMs);
    }
  }
  await renameFn(from, to);
}
