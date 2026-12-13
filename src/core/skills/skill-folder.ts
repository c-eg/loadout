import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SkillFile } from "../sources/source-adapter";
import { renameWithTransientLockRetry } from "../storage/atomic-rename";

const executableFileMode = 0o777;
const regularFileMode = 0o666;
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
    await renameWithTransientLockRetry(stagingFolder, skillFolder, {
      overwrite: "forbid",
    });
    return skillFolder;
  } catch (error) {
    await rm(stagingFolder, { recursive: true, force: true });
    throw error;
  }
}
