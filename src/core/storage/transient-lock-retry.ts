import { setTimeout as delay } from "node:timers/promises";

const baseTransientLockErrorCodes = new Set(["EPERM", "EACCES", "EBUSY"]);

export const defaultTransientLockRetryDelaysMs = [
  10, 25, 50, 100, 200, 400, 800, 1000, 1000,
] as const;

export interface TransientLockRetryOptions {
  retryDelaysMs?: readonly number[];
  delayFn?: (ms: number) => Promise<void>;
  extraRetryableCodes?: ReadonlySet<string>;
  shouldRetry?: (error: unknown) => Promise<boolean> | boolean;
}

export function isTransientLockError(
  error: unknown,
  extraCodes?: ReadonlySet<string>
): boolean {
  if (!(error instanceof Error) || !("code" in error)) {
    return false;
  }

  const { code } = error;

  return (
    typeof code === "string" &&
    (baseTransientLockErrorCodes.has(code) || (extraCodes?.has(code) ?? false))
  );
}

export async function retryOnTransientLock(
  operation: () => Promise<void>,
  options: TransientLockRetryOptions = {}
): Promise<void> {
  const retryDelaysMs =
    options.retryDelaysMs ?? defaultTransientLockRetryDelaysMs;
  const delayFn = options.delayFn ?? delay;

  for (const retryDelayMs of retryDelaysMs) {
    try {
      await operation();

      return;
    } catch (error) {
      const retryable =
        isTransientLockError(error, options.extraRetryableCodes) &&
        (options.shouldRetry ? await options.shouldRetry(error) : true);

      if (!retryable) {
        throw error;
      }

      await delayFn(retryDelayMs);
    }
  }

  await operation();
}
