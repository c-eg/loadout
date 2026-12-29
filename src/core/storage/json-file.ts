import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { z } from "zod";
import {
  renameWithTransientLockRetry,
  type AtomicRenameOptions,
} from "./atomic-rename";
import {
  removeWithTransientLockRetry,
  type RemoveWithRetryOptions,
} from "./remove-with-retry";

export type JsonFileWriteOptions = Omit<AtomicRenameOptions, "overwrite"> &
  Pick<RemoveWithRetryOptions, "rmFn">;

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export class DamagedFileError extends Error {
  constructor(path: string, cause: unknown) {
    super(
      `${basename(path)} is damaged. Loadout left it unchanged in ${dirname(path)}.`,
      { cause }
    );
  }
}

export async function readJsonFile<T>(
  path: string,
  schema: z.ZodType<T>,
  fallback: NoInfer<T>
): Promise<T> {
  let bytes: Buffer;

  try {
    bytes = await readFile(path);
  } catch (error) {
    if (isMissingFileError(error)) {
      return fallback;
    }

    throw error;
  }

  try {
    // Replacing invalid UTF-8 here would corrupt the next save.
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);

    return schema.parse(JSON.parse(text));
  } catch (error) {
    throw new DamagedFileError(path, error);
  }
}

/**
 * Returns the fallback for missing or damaged files. Other read errors
 * propagate. The damaged file stays on disk until the next save.
 */
export async function readJsonFileIfIntact<T>(
  path: string,
  schema: z.ZodType<T>,
  fallback: NoInfer<T>
): Promise<T> {
  try {
    return await readJsonFile(path, schema, fallback);
  } catch (error) {
    if (error instanceof DamagedFileError) {
      return fallback;
    }

    throw error;
  }
}

export async function writeJsonFileAtomically(
  path: string,
  data: unknown,
  options: JsonFileWriteOptions = {}
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const stagingPath = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(stagingPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await renameWithTransientLockRetry(stagingPath, path, {
      ...options,
      overwrite: "replace",
    });
  } catch (error) {
    await removeWithTransientLockRetry(stagingPath, {
      force: true,
      retryDelaysMs: options.retryDelaysMs,
      delayFn: options.delayFn,
      rmFn: options.rmFn,
    });
    throw error;
  }
}
