import { rm } from "node:fs/promises";
import { retryOnTransientLock } from "./transient-lock-retry";

const recursiveTransientLockCodes = new Set(["ENOTEMPTY"]);

export interface RemoveWithRetryOptions {
  recursive?: boolean;
  force?: boolean;
  retryDelaysMs?: readonly number[];
  rmFn?: (
    path: string,
    options: { recursive: boolean; force: boolean }
  ) => Promise<void>;
  delayFn?: (ms: number) => Promise<void>;
}

export async function removeWithTransientLockRetry(
  path: string,
  options: RemoveWithRetryOptions = {}
): Promise<void> {
  const recursive = options.recursive ?? false;
  const force = options.force ?? false;
  const rmFn = options.rmFn ?? rm;

  await retryOnTransientLock(() => rmFn(path, { recursive, force }), {
    retryDelaysMs: options.retryDelaysMs,
    delayFn: options.delayFn,
    extraRetryableCodes: recursive ? recursiveTransientLockCodes : undefined,
  });
}
