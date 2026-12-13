import { randomUUID } from "node:crypto";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { SkillFile } from "../sources/source-adapter";

const executableFileMode = 0o777;
const regularFileMode = 0o666;
const transientLockErrorCodes = new Set(["EPERM", "EACCES", "EBUSY"]);
const renameRetryDelaysMs = [10, 25, 50, 100, 200, 400, 800, 1000, 1000];
const windowsDrivePrefix = /^[a-zA-Z]:/;

export function isSafeSkillFilePath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes("\0")) {
    return false;
  }
  const segments = path.split("/");
  return (
    !windowsDrivePrefix.test(segments[0] ?? "") &&
    segments.every(
      (segment) => segment !== "" && segment !== "." && segment !== ".."
    )
  );
}

export function unsafeSkillFilePathMessage(path: string): string {
  return `This Skill contains an unsafe file path: ${path}`;
}

export function assertSafeSkillFilePath(path: string): void {
  if (!isSafeSkillFilePath(path)) {
    throw new Error(unsafeSkillFilePathMessage(path));
  }
}

export function findUnsafeSkillFilePath(
  paths: Iterable<string>
): string | undefined {
  for (const path of paths) {
    if (!isSafeSkillFilePath(path)) {
      return path;
    }
  }
  return undefined;
}

function isTransientLockError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    transientLockErrorCodes.has(error.code)
  );
}

async function destinationExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function renameOutOfTransientLocks(from: string, to: string) {
  for (const retryDelayMs of renameRetryDelaysMs) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (!isTransientLockError(error) || (await destinationExists(to))) {
        throw error;
      }
      await delay(retryDelayMs);
    }
  }
  await rename(from, to);
}

async function writeFilesInto(folder: string, files: SkillFile[]) {
  for (const file of files) {
    assertSafeSkillFilePath(file.path);
    const path = join(folder, ...file.path.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content, {
      mode: file.executable ? executableFileMode : regularFileMode,
    });
  }
}

export async function writeSkillFolderAtomically(
  parentFolder: string,
  skillName: string,
  files: SkillFile[]
): Promise<string> {
  await mkdir(parentFolder, { recursive: true });
  const skillFolder = join(parentFolder, skillName);
  const stagingFolder = join(
    parentFolder,
    `.${skillName}.${randomUUID()}.loadout-staging`
  );
  try {
    await writeFilesInto(stagingFolder, files);
    await renameOutOfTransientLocks(stagingFolder, skillFolder);
    return skillFolder;
  } catch (error) {
    await rm(stagingFolder, { recursive: true, force: true });
    throw error;
  }
}
