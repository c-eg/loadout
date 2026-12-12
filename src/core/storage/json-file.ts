import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if (isMissingFileError(error)) {
      return fallback;
    }
    throw error;
  }
}

export async function writeJsonFileAtomically(
  path: string,
  data: unknown
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const stagingPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(stagingPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  await rename(stagingPath, path);
}
